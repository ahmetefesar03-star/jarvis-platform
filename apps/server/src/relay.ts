/*
 * Röle: telefon ile bilgisayar arasında şifreli zarfları taşır (Cloudflare Durable Object, ücretsiz katman).
 * İçeriği göremez: telefon ve bilgisayar kendi aralarında uçtan uca şifreler (packages/core/src/e2e.ts).
 * Röle yalnızca şunları bilir: hangi cihaz bağlı, kim kime zarf gönderdi, eşleşme kodları.
 */

export interface HubMeta { id: string; role: 'pc' | 'telefon'; name: string }
export interface HubSocket { meta: HubMeta; send(s: string): void; close(code?: number, reason?: string): void; raw?: unknown }
const same = (a: HubSocket, b: HubSocket) => a === b || (a.raw !== undefined && a.raw === b.raw);
export interface HubStore {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
}

const MAX_BODY = 256_000;
const CODE_TTL = 5 * 60_000;
const PENDING_TTL = 10 * 60_000;
const MAX_FAILS = 5;
const PER_MINUTE = 240;

interface CodeRec { pc: string; exp: number }
interface FailRec { n: number; until: number }

export class RelayHub {
  private rate = new Map<string, { n: number; reset: number }>();

  constructor(
    private readonly sockets: () => HubSocket[],
    private readonly store: HubStore,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Yeni bağlantı: aynı cihazın eski bağlantılarını kapatır, cihaza kimliğini bildirir. */
  open(s: HubSocket) {
    for (const o of this.sockets()) if (!same(o, s) && o.meta.id === s.meta.id) { try { o.close(4000, 'yeni bağlantı'); } catch { /* */ } }
    s.send(JSON.stringify({ t: 'merhaba', id: s.meta.id, role: s.meta.role }));
  }

  /** Cihaz eşleşmesi kaldırılınca açık bağlantıları kapatılır. */
  revoke(id: string) {
    for (const o of this.sockets()) if (o.meta.id === id) { try { o.close(4001, 'cihaz kaldırıldı'); } catch { /* */ } }
  }

  async message(s: HubSocket, raw: string) {
    if (raw.length > MAX_BODY + 2000) return this.err(s, 'Mesaj çok büyük.');
    if (!this.allow(s.meta.id)) return this.err(s, 'Çok fazla mesaj; biraz bekleyin.');
    let m: Record<string, unknown>;
    try { m = JSON.parse(raw); } catch { return this.err(s, 'Geçersiz mesaj.'); }
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'ping': s.send('{"t":"pong"}'); return;
      case 'gonder': return this.forward(s, m);
      case 'durum': {
        const id = typeof m.id === 'string' ? m.id : '';
        s.send(JSON.stringify({ t: 'durum', id, cevrimici: this.online(id) }));
        return;
      }
      case 'esles-ac': return this.pairOpen(s);
      case 'esles-katil': return this.pairJoin(s, m);
      case 'esles-yanit': return this.pairAnswer(s, m);
      default: return this.err(s, 'Bilinmeyen mesaj.');
    }
  }

  private forward(s: HubSocket, m: Record<string, unknown>) {
    const to = typeof m.to === 'string' ? m.to : '';
    const body = typeof m.body === 'string' ? m.body : '';
    if (!to || !body || body.length > MAX_BODY || to === s.meta.id) return this.err(s, 'Geçersiz gönderim.');
    const targets = this.sockets().filter((o) => o.meta.id === to);
    if (!targets.length) { s.send(JSON.stringify({ t: 'ulasilamadi', to })); return; }
    const out = JSON.stringify({ t: 'gelen', from: s.meta.id, body });
    for (const o of targets) { try { o.send(out); } catch { /* kapanıyor */ } }
  }

  private async pairOpen(s: HubSocket) {
    if (s.meta.role !== 'pc') return this.err(s, 'Eşleşme kodunu yalnızca bilgisayar açabilir.');
    const old = await this.store.get<string>(`pckod:${s.meta.id}`);
    if (old) await this.store.delete(`kod:${old}`);
    let code = '';
    for (let i = 0; i < 5; i++) {
      code = randomDigits(6);
      if (!(await this.store.get(`kod:${code}`))) break;
    }
    const exp = this.now() + CODE_TTL;
    await this.store.put(`kod:${code}`, { pc: s.meta.id, exp } satisfies CodeRec);
    await this.store.put(`pckod:${s.meta.id}`, code);
    s.send(JSON.stringify({ t: 'esles-kod', code, exp }));
  }

  private async pairJoin(s: HubSocket, m: Record<string, unknown>) {
    if (s.meta.role !== 'telefon') return this.err(s, 'Yalnızca telefon katılabilir.');
    const failKey = `hata:${s.meta.id}`;
    const fails = await this.store.get<FailRec>(failKey);
    if (fails && fails.n >= MAX_FAILS && fails.until > this.now()) return this.err(s, 'Çok fazla yanlış kod. 10 dakika sonra tekrar deneyin.');
    const code = typeof m.code === 'string' ? m.code : '';
    const pub = typeof m.pub === 'string' ? m.pub : '';
    if (!/^[A-Za-z0-9+/=]{40,64}$/.test(pub)) return this.err(s, 'Geçersiz anahtar.');
    const rec = /^\d{6}$/.test(code) ? await this.store.get<CodeRec>(`kod:${code}`) : undefined;
    if (!rec || rec.exp < this.now()) {
      const n = fails && fails.until > this.now() ? fails.n + 1 : 1;
      await this.store.put(failKey, { n, until: this.now() + 10 * 60_000 } satisfies FailRec);
      return this.err(s, 'Kod yanlış ya da süresi dolmuş. Bilgisayardaki kodu kontrol edin.');
    }
    // Kod tek kullanımlık
    await this.store.delete(`kod:${code}`);
    await this.store.delete(`pckod:${rec.pc}`);
    const pcs = this.sockets().filter((o) => o.meta.id === rec.pc);
    if (!pcs.length) return this.err(s, 'Bilgisayar şu an bağlı değil. JARVIS açık mı?');
    await this.store.put(`bekleyen:${s.meta.id}`, { pc: rec.pc, exp: this.now() + PENDING_TTL });
    const out = JSON.stringify({ t: 'esles-istek', from: s.meta.id, fromName: clean(typeof m.name === 'string' ? m.name : s.meta.name), pub });
    for (const o of pcs) o.send(out);
  }

  private async pairAnswer(s: HubSocket, m: Record<string, unknown>) {
    const to = typeof m.to === 'string' ? m.to : '';
    const pub = typeof m.pub === 'string' ? m.pub : '';
    const p = await this.store.get<{ pc: string; exp: number }>(`bekleyen:${to}`);
    if (s.meta.role !== 'pc' || !p || p.pc !== s.meta.id || p.exp < this.now() || !/^[A-Za-z0-9+/=]{40,64}$/.test(pub)) return this.err(s, 'Bekleyen eşleşme yok.');
    await this.store.delete(`bekleyen:${to}`);
    const out = JSON.stringify({ t: 'esles-yanit', from: s.meta.id, fromName: s.meta.name, pub });
    for (const o of this.sockets()) if (o.meta.id === to) o.send(out);
  }

  private online(id: string) { return this.sockets().some((o) => o.meta.id === id); }

  private allow(id: string): boolean {
    const now = this.now();
    const b = this.rate.get(id);
    if (!b || now >= b.reset) { this.rate.set(id, { n: 1, reset: now + 60_000 }); return true; }
    return ++b.n <= PER_MINUTE;
  }

  private err(s: HubSocket, error: string) { s.send(JSON.stringify({ t: 'hata', error })); }
}

function randomDigits(n: number): string {
  const b = crypto.getRandomValues(new Uint32Array(n));
  return [...b].map((x) => String(x % 10)).join('');
}
const clean = (s: string) => s.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'cihaz';

/* ---------- Cloudflare Durable Object ---------- */

interface CfWebSocket {
  send(s: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(v: unknown): void;
  deserializeAttachment(): unknown;
}
export interface DurableObjectStateLike {
  storage: HubStore;
  acceptWebSocket(ws: CfWebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): CfWebSocket[];
  setWebSocketAutoResponse(pair: unknown): void;
}
declare const WebSocketPair: { new (): { 0: CfWebSocket; 1: CfWebSocket } };
declare const WebSocketRequestResponsePair: { new (req: string, res: string): unknown };

const wrap = (ws: CfWebSocket): HubSocket => ({
  meta: ws.deserializeAttachment() as HubMeta,
  raw: ws,
  send: (s) => ws.send(s),
  close: (c, r) => ws.close(c, r),
});

/** Tek kullanıcı → tek röle örneği. Uyku (hibernation) destekli: boşta ücret/kota harcamaz. */
export class Relay {
  private readonly hub: RelayHub;
  constructor(private readonly ctx: DurableObjectStateLike) {
    this.hub = new RelayHub(() => ctx.getWebSockets().map(wrap), ctx.storage);
    // Yoklamalara uyandırmadan cevap ver
    try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}')); } catch { /* yerel test */ }
  }

  async fetch(req: Request): Promise<Response> {
    const id = req.headers.get('x-jarvis-device') || '';
    if (new URL(req.url).pathname === '/kapat') { this.hub.revoke(id); return new Response('ok'); }
    if (req.headers.get('Upgrade') !== 'websocket' || !id) return new Response('WebSocket bekleniyor', { status: 426 });
    const role = req.headers.get('x-jarvis-role') === 'pc' ? 'pc' : 'telefon';
    const meta: HubMeta = { id, role, name: clean(safeDecode(req.headers.get('x-jarvis-name') || '')) };
    const pair = new WebSocketPair();
    const client = pair[0], server = pair[1];
    this.ctx.acceptWebSocket(server, [id]);
    server.serializeAttachment(meta);
    this.hub.open(wrap(server));
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'jarvis.v1' } } as ResponseInit);
  }

  async webSocketMessage(ws: CfWebSocket, msg: string | ArrayBuffer) {
    await this.hub.message(wrap(ws), typeof msg === 'string' ? msg : '');
  }

  async webSocketClose(ws: CfWebSocket, code: number) {
    void code;
    try { ws.close(1000); } catch { /* zaten kapalı */ }
  }

  async webSocketError() { /* bağlantı düşer; istemci yeniden bağlanır */ }
}

function safeDecode(s: string): string { try { return decodeURIComponent(s); } catch { return ''; } }
