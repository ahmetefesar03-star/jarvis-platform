import { deriveLink, Opener, seal, validPublicKey, type Identity, type LinkKeys } from './e2e.js';
import type { ConfirmRequest } from './agent.js';

/*
 * Telefondan bilgisayara komut: iki cihaz sunucudaki röleye WebSocket ile bağlanır.
 * Röle yalnızca şifreli zarfları taşır (bkz. e2e.ts). Bu dosya hem bağlantıyı hem iki ucun mantığını içerir.
 */

export type RelayRole = 'pc' | 'telefon';

/** Bağlı cihaz (karşı uç). id: sunucunun verdiği cihaz kimliği. */
export interface PeerLink { id: string; name: string; publicKey: string; created: string }

/* ---------- Bağlantı ---------- */

export interface WsLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type WsFactory = (url: string, protocols: string[]) => WsLike;

export interface RelayMessage { t: string; [k: string]: unknown }

export function relayUrl(proxyUrl: string, role: RelayRole): string {
  return proxyUrl.replace(/\/+$/, '').replace(/^http/, 'ws') + `/v1/relay?role=${role}`;
}

/**
 * Röleye kalıcı bağlantı: kopunca artan aralıklarla yeniden bağlanır, 25 sn'de bir yoklar.
 * Jeton URL'de değil WebSocket alt protokolünde gider (sunucu günlüklerine düşmesin).
 */
export class RelaySocket {
  id: string | null = null;
  onMessage: (m: RelayMessage) => void = () => {};
  onState: (connected: boolean) => void = () => {};
  private ws: WsLike | null = null;
  private running = false;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;
  private lastSeen = 0;

  constructor(private readonly o: {
    role: RelayRole;
    proxyUrl: () => string | null | Promise<string | null>;
    token: () => string | null | Promise<string | null>;
    ws: WsFactory;
  }) {}

  get connected(): boolean { return this.id !== null; }

  start() {
    if (this.running) return;
    this.running = true;
    void this.open();
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.drop();
  }

  send(m: RelayMessage): boolean {
    if (!this.ws || this.ws.readyState !== 1 || !this.id) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  private async open() {
    if (!this.running || this.ws) return;
    const [url, tok] = await Promise.all([this.o.proxyUrl(), this.o.token()]);
    if (!this.running) return;
    if (!url || !tok) { this.later(); return; }
    let ws: WsLike;
    try { ws = this.o.ws(relayUrl(url, this.o.role), ['jarvis.v1', `tok.${tok}`]); } catch { this.later(); return; }
    this.ws = ws;
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastSeen = Date.now();
      let m: RelayMessage;
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (!m || typeof m.t !== 'string') return;
      if (m.t === 'pong') return;
      if (m.t === 'merhaba' && typeof m.id === 'string') {
        this.id = m.id;
        this.retry = 0;
        this.onState(true);
        return;
      }
      this.onMessage(m);
    };
    ws.onclose = () => { if (this.ws === ws) { this.drop(); this.later(); } };
    ws.onerror = () => { /* onclose ardından gelir */ };
    ws.onopen = () => { this.lastSeen = Date.now(); };
    this.ping = setInterval(() => {
      if (this.ws !== ws) return;
      if (Date.now() - this.lastSeen > 70_000) { try { ws.close(); } catch { /* */ } this.drop(); this.later(); return; }
      if (ws.readyState === 1) ws.send('{"t":"ping"}');
    }, 25_000);
    (this.ping as { unref?(): void }).unref?.();
  }

  private drop() {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onmessage = ws.onclose = ws.onerror = ws.onopen = null; try { ws.close(1000); } catch { /* */ } }
    if (this.id !== null) { this.id = null; this.onState(false); }
  }

  private later() {
    if (!this.running || this.timer) return;
    const ms = Math.min(30_000, 1000 * 2 ** this.retry++);
    this.timer = setTimeout(() => { this.timer = null; void this.open(); }, ms);
    (this.timer as { unref?(): void }).unref?.();
  }
}

/* ---------- Şifreli uygulama mesajları ---------- */

type AppMsg =
  | { tip: 'komut'; id: string; metin: string }
  | { tip: 'sonuc'; id: string; ok: boolean; metin?: string; hata?: string }
  | { tip: 'onay'; id: string; cid: string; baslik: string; ayrinti?: string }
  | { tip: 'onay-cevap'; cid: string; evet: boolean }
  | { tip: 'dur'; id?: string }
  | { tip: 'esles-tamam' }
  | { tip: 'esles-red' };

const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const clip = (s: unknown, n: number) => String(s ?? '').slice(0, n);

interface Transport { send(m: RelayMessage): boolean; readonly id: string | null }

abstract class Endpoint {
  protected readonly opener = new Opener();
  private keys = new Map<string, LinkKeys>();
  constructor(protected readonly net: Transport, protected readonly identity: Identity) {}

  protected keysFor(link: PeerLink): LinkKeys {
    let k = this.keys.get(link.id + link.publicKey);
    if (!k) { k = deriveLink(this.identity, link.publicKey); this.keys.set(link.id + link.publicKey, k); }
    return k;
  }
  protected sendTo(link: PeerLink, keys: LinkKeys, msg: AppMsg): boolean {
    const me = this.net.id;
    if (!me) return false;
    return this.net.send({ t: 'gonder', to: link.id, body: seal(keys.key, me, link.id, msg) });
  }
  protected openFrom(keys: LinkKeys, from: string, body: unknown): AppMsg | null {
    const me = this.net.id;
    if (!me || typeof body !== 'string' || body.length > 300_000) return null;
    try { return this.opener.open<AppMsg>(keys.key, from, me, body); } catch { return null; }
  }
}

/* ---------- Bilgisayar ucu ---------- */

export interface PairRequest { name: string; sas: string; accept(): void; reject(): void }
export interface RemoteContext { from: PeerLink; signal: AbortSignal; confirm(req: ConfirmRequest): Promise<boolean> }

export class PcEndpoint extends Endpoint {
  private pending = new Map<string, { link: PeerLink; keys: LinkKeys }>();
  private running = new Map<string, AbortController>();
  private confirms = new Map<string, (ok: boolean) => void>();
  onPairCode: (code: string, expiresAt: number) => void = () => {};
  onPairRequest: (r: PairRequest) => void = () => {};
  onError: (msg: string) => void = () => {};

  constructor(net: Transport, identity: Identity, private readonly o: {
    links(): PeerLink[];
    saveLink(l: PeerLink): void | Promise<void>;
    run(text: string, ctx: RemoteContext): Promise<string>;
    /** Telefondan "dur" gelince bilgisayardaki her şeyi durdurur. */
    stopAll(): void;
    confirmTimeoutMs?: number;
  }) { super(net, identity); }

  /** Ekranda gösterilecek eşleşme kodunu ister (5 dk geçerli). */
  startPairing(): boolean { return this.net.send({ t: 'esles-ac' }); }

  get busy(): boolean { return this.running.size > 0; }

  handle(m: RelayMessage) {
    if (m.t === 'esles-kod' && typeof m.code === 'string') { this.onPairCode(m.code, Number(m.exp) || Date.now() + 300_000); return; }
    if (m.t === 'hata') { this.onError(clip(m.error, 200)); return; }
    if (m.t === 'esles-istek') { this.pairRequest(m); return; }
    if (m.t === 'gelen' && typeof m.from === 'string') {
      const link = this.o.links().find((l) => l.id === m.from);
      if (!link) return; // tanınmayan cihaz: sessizce yok say
      const keys = this.keysFor(link);
      const msg = this.openFrom(keys, link.id, m.body);
      if (msg) void this.onApp(link, keys, msg);
    }
  }

  private pairRequest(m: RelayMessage) {
    const from = typeof m.from === 'string' ? m.from : '';
    if (!from || !validPublicKey(m.pub)) return;
    const link: PeerLink = { id: from, name: clip(m.fromName, 40) || 'Telefon', publicKey: m.pub, created: new Date().toISOString() };
    let keys: LinkKeys;
    try { keys = deriveLink(this.identity, link.publicKey); } catch { return; }
    this.pending.set(from, { link, keys });
    this.net.send({ t: 'esles-yanit', to: from, pub: this.identity.publicKey });
    let done = false;
    this.onPairRequest({
      name: link.name,
      sas: keys.sas,
      accept: () => {
        if (done) return; done = true;
        this.pending.delete(from);
        void Promise.resolve(this.o.saveLink(link)).then(() => this.sendTo(link, keys, { tip: 'esles-tamam' }));
      },
      reject: () => {
        if (done) return; done = true;
        this.pending.delete(from);
        this.sendTo(link, keys, { tip: 'esles-red' });
      },
    });
  }

  private async onApp(link: PeerLink, keys: LinkKeys, msg: AppMsg) {
    if (msg.tip === 'onay-cevap') { this.confirms.get(clip(msg.cid, 40))?.(msg.evet === true); return; }
    if (msg.tip === 'dur') {
      for (const ac of this.running.values()) ac.abort();
      for (const r of this.confirms.values()) r(false);
      this.o.stopAll();
      return;
    }
    if (msg.tip !== 'komut') return;
    const id = clip(msg.id, 40);
    const text = clip(msg.metin, 2000).trim();
    if (!text) return;
    if (this.busy) { this.sendTo(link, keys, { tip: 'sonuc', id, ok: false, hata: 'Bilgisayar şu an başka bir işle meşgul.' }); return; }
    const ac = new AbortController();
    this.running.set(id, ac);
    const confirm = (req: ConfirmRequest) => new Promise<boolean>((resolve) => {
      const cid = rid();
      const finish = (ok: boolean) => { clearTimeout(t); this.confirms.delete(cid); ac.signal.removeEventListener('abort', no); resolve(ok); };
      const no = () => finish(false);
      const t = setTimeout(no, this.o.confirmTimeoutMs ?? 90_000);
      this.confirms.set(cid, finish);
      ac.signal.addEventListener('abort', no, { once: true });
      if (!this.sendTo(link, keys, { tip: 'onay', id, cid, baslik: clip(req.title, 300), ayrinti: clip(req.detail, 500) })) finish(false);
    });
    try {
      const out = await this.o.run(text, { from: link, signal: ac.signal, confirm });
      this.sendTo(link, keys, { tip: 'sonuc', id, ok: true, metin: clip(out, 4000) });
    } catch (e) {
      const stopped = ac.signal.aborted || (e as Error)?.name === 'AbortError';
      this.sendTo(link, keys, { tip: 'sonuc', id, ok: false, hata: stopped ? 'Durduruldu.' : clip((e as Error)?.message ?? e, 300) });
    } finally {
      this.running.delete(id);
    }
  }
}

/* ---------- Telefon ucu ---------- */

export interface PairSas { pcName: string; sas: string; confirm(): void; cancel(): void }
export interface AskOptions { signal: AbortSignal; confirm(req: ConfirmRequest): Promise<boolean>; timeoutMs?: number }

export class PhoneEndpoint extends Endpoint {
  private pairing: { link?: PeerLink; keys?: LinkKeys; userOk: boolean; pcOk: boolean; done(err: string | null, link?: PeerLink): void } | null = null;
  private calls = new Map<string, { onMsg(m: AppMsg): void; onGone(): void }>();
  onPairSas: (s: PairSas) => void = () => {};

  constructor(net: Transport, identity: Identity, private readonly o: {
    link(): PeerLink | null;
    saveLink(l: PeerLink): void | Promise<void>;
    deviceName?: string;
  }) { super(net, identity); }

  /** Bilgisayarda görünen kodla eşleşir. Kullanıcı iki ekrandaki doğrulama kodunun aynı olduğunu onaylamalıdır. */
  pair(code: string): Promise<PeerLink> {
    this.pairing?.done('Yeni eşleşme başlatıldı.');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.pairing?.done('Eşleşme zaman aşımına uğradı.'), 180_000);
      this.pairing = {
        userOk: false, pcOk: false,
        done: (err, link) => { clearTimeout(timer); this.pairing = null; if (err || !link) reject(new Error(err ?? 'Eşleşme olmadı.')); else resolve(link); },
      };
      const sent = this.net.send({ t: 'esles-katil', code: code.replace(/\D/g, '').slice(0, 12), pub: this.identity.publicKey, name: this.o.deviceName ?? 'Telefon' });
      if (!sent) this.pairing.done('Sunucuya bağlanılamadı.');
    });
  }

  cancelPairing() { this.pairing?.done('Eşleşme iptal edildi.'); }

  /** Bilgisayara bir istek gönderir; bilgisayardaki JARVIS'in cevabını döndürür. Onaylar telefona sorulur. */
  ask(text: string, opts: AskOptions): Promise<string> {
    const link = this.o.link();
    if (!link) return Promise.reject(new Error('Bilgisayar bağlı değil. Ayarlar → Bilgisayar bölümünden bağlayın.'));
    const keys = this.keysFor(link);
    const id = rid();
    return new Promise<string>((resolve, reject) => {
      let idle: ReturnType<typeof setTimeout>;
      const arm = () => { clearTimeout(idle); idle = setTimeout(() => end(new Error('Bilgisayardan cevap gelmedi.')), opts.timeoutMs ?? 120_000); };
      const end = (err: Error | null, val?: string) => {
        clearTimeout(idle);
        this.calls.delete(id);
        opts.signal.removeEventListener('abort', onAbort);
        if (err) reject(err); else resolve(val ?? '');
      };
      const onAbort = () => { this.sendTo(link, keys, { tip: 'dur', id }); const e = new Error('Durduruldu'); e.name = 'AbortError'; end(e); };
      if (opts.signal.aborted) return onAbort();
      opts.signal.addEventListener('abort', onAbort, { once: true });
      this.calls.set(id, {
        onGone: () => end(new Error('Bilgisayar kapalı ya da JARVIS açık değil.')),
        onMsg: (m) => {
          arm();
          if (m.tip === 'sonuc') { if (m.ok) end(null, m.metin ?? ''); else end(new Error(m.hata || 'Bilgisayarda işlem yapılamadı.')); return; }
          if (m.tip === 'onay') {
            clearTimeout(idle); // kullanıcı düşünürken süre işlemesin
            void opts.confirm({ title: m.baslik, detail: m.ayrinti ?? '', skill: 'bilgisayar', tool: 'uzak' })
              .catch(() => false)
              .then((evet) => { arm(); this.sendTo(link, keys, { tip: 'onay-cevap', cid: m.cid, evet }); });
          }
        },
      });
      arm();
      if (!this.sendTo(link, keys, { tip: 'komut', id, metin: text })) end(new Error('Sunucuya bağlanılamadı.'));
    });
  }

  /** Bilgisayarda çalışan her şeyi durdurur. */
  stopPc(): boolean {
    const link = this.o.link();
    return link ? this.sendTo(link, this.keysFor(link), { tip: 'dur' }) : false;
  }

  handle(m: RelayMessage) {
    if (m.t === 'hata') { this.pairing?.done(clip(m.error, 200) || 'Eşleşme olmadı.'); return; }
    if (m.t === 'ulasilamadi') {
      const link = this.o.link();
      if (link && m.to === link.id) for (const c of [...this.calls.values()]) c.onGone();
      if (this.pairing?.link && m.to === this.pairing.link.id) this.pairing.done('Bilgisayar bağlantısı koptu.');
      return;
    }
    if (m.t === 'esles-yanit' && this.pairing && !this.pairing.link && typeof m.from === 'string' && validPublicKey(m.pub)) {
      const p = this.pairing;
      const link: PeerLink = { id: m.from, name: clip(m.fromName, 40) || 'Bilgisayar', publicKey: m.pub, created: new Date().toISOString() };
      try { p.keys = deriveLink(this.identity, link.publicKey); } catch { p.done('Geçersiz anahtar.'); return; }
      p.link = link;
      this.onPairSas({
        pcName: link.name,
        sas: p.keys.sas,
        confirm: () => { if (this.pairing !== p) return; p.userOk = true; void this.maybeFinish(p); },
        cancel: () => { if (this.pairing === p) p.done('Eşleşme iptal edildi.'); },
      });
      return;
    }
    if (m.t !== 'gelen' || typeof m.from !== 'string') return;
    // Eşleşme sırasında bilgisayarın onayı
    const p = this.pairing;
    if (p?.link && p.keys && m.from === p.link.id) {
      const msg = this.openFrom(p.keys, m.from, m.body);
      if (msg?.tip === 'esles-tamam') { p.pcOk = true; void this.maybeFinish(p); }
      else if (msg?.tip === 'esles-red') p.done('Bilgisayarda reddedildi.');
      return;
    }
    const link = this.o.link();
    if (!link || m.from !== link.id) return;
    const msg = this.openFrom(this.keysFor(link), link.id, m.body);
    if (!msg || !('id' in msg) || typeof msg.id !== 'string') return;
    this.calls.get(msg.id)?.onMsg(msg);
  }

  private async maybeFinish(p: NonNullable<PhoneEndpoint['pairing']>) {
    if (!p.userOk || !p.pcOk || !p.link || this.pairing !== p) return;
    await this.o.saveLink(p.link);
    p.done(null, p.link);
  }
}


