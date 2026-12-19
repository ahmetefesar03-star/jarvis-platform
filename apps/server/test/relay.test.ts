import { describe, expect, it } from 'vitest';
import { RelayHub, type HubSocket, type HubStore } from '../src/relay.js';
import {
  createIdentity, deriveLink, Opener, PcEndpoint, PhoneEndpoint, seal,
  type PairRequest, type PairSas, type PeerLink, type RelayMessage,
} from '../../../packages/core/src/index.js';

const tick = () => new Promise((r) => setTimeout(r, 5));
const memStore = (): HubStore & { m: Map<string, unknown> } => {
  const m = new Map<string, unknown>();
  return { m, get: async <T>(k: string) => m.get(k) as T | undefined, put: async (k, v) => { m.set(k, v); }, delete: async (k) => m.delete(k) };
};

function world() {
  const sockets: HubSocket[] = [];
  const hub = new RelayHub(() => sockets, memStore());
  const wire: RelayMessage[] = []; // sunucunun gördüğü her şey
  function client(id: string, role: 'pc' | 'telefon', name: string) {
    let handler: (m: RelayMessage) => void = () => {};
    const sock: HubSocket = {
      meta: { id, role, name },
      send: (s) => { const m = JSON.parse(s) as RelayMessage; if (m.t !== 'merhaba') handler(m); },
      close: () => { const i = sockets.indexOf(sock); if (i >= 0) sockets.splice(i, 1); },
    };
    sockets.push(sock);
    hub.open(sock);
    const net = { id, send: (m: RelayMessage) => { wire.push(m); void hub.message(sock, JSON.stringify(m)); return true; } };
    return { net, sock, on: (h: (m: RelayMessage) => void) => { handler = h; } };
  }
  return { hub, sockets, wire, client };
}

async function pairUp(opts: { run?: PcEndpoint extends never ? never : (t: string, c: any) => Promise<string>; sasPc?: (s: string) => string } = {}) {
  const w = world();
  const pcC = w.client('pc-1', 'pc', 'Efe PC');
  const phC = w.client('tel-1', 'telefon', 'Telefon');
  let pcLinks: PeerLink[] = [];
  let phLink: PeerLink | null = null;
  const stopped: string[] = [];
  const pc = new PcEndpoint(pcC.net, createIdentity(), {
    links: () => pcLinks, saveLink: (l) => { pcLinks = [...pcLinks, l]; },
    run: opts.run ?? (async (t) => `PC: ${t}`), stopAll: () => stopped.push('dur'), confirmTimeoutMs: 500,
  });
  const ph = new PhoneEndpoint(phC.net, createIdentity(), { link: () => phLink, saveLink: (l) => { phLink = l; } });
  pcC.on((m) => pc.handle(m));
  phC.on((m) => ph.handle(m));

  let code = '';
  pc.onPairCode = (c) => { code = c; };
  let req: PairRequest | null = null;
  pc.onPairRequest = (r) => { req = r; };
  let sas: PairSas | null = null;
  ph.onPairSas = (s) => { sas = s; };

  pc.startPairing();
  await tick();
  expect(code).toMatch(/^\d{6}$/);
  const paired = ph.pair(code);
  await tick();
  return { w, pc, ph, paired, req: () => req!, sas: () => sas!, stopped, links: () => ({ pcLinks, phLink }) };
}

describe('uçtan uca şifreleme', () => {
  it('iki uç aynı anahtarı ve doğrulama kodunu bulur', () => {
    const a = createIdentity(), b = createIdentity(), c = createIdentity();
    const ab = deriveLink(a, b.publicKey), ba = deriveLink(b, a.publicKey), ac = deriveLink(a, c.publicKey);
    expect(ab.sas).toBe(ba.sas);
    expect(ab.sas).toMatch(/^\d{6}$/);
    expect(Buffer.from(ab.key).equals(Buffer.from(ba.key))).toBe(true);
    expect(Buffer.from(ab.key).equals(Buffer.from(ac.key))).toBe(false);
  });

  it('değiştirilmiş, ters yönlü, tekrarlanan ya da eski mesajı reddeder', () => {
    const a = createIdentity(), b = createIdentity();
    const k = deriveLink(a, b.publicKey).key;
    const op = new Opener();
    const s = seal(k, 'A', 'B', { tip: 'komut', metin: 'merhaba' });
    expect(op.open(k, 'A', 'B', s)).toMatchObject({ tip: 'komut', metin: 'merhaba' });
    expect(() => op.open(k, 'A', 'B', s)).toThrow(/Tekrarlanan/);
    const s2 = seal(k, 'A', 'B', { x: 1 });
    expect(() => new Opener().open(k, 'B', 'A', s2)).toThrow(/doğrulanamadı/);
    const bad = Buffer.from(s2, 'base64'); bad[30] = bad[30]! ^ 1;
    expect(() => new Opener().open(k, 'A', 'B', bad.toString('base64'))).toThrow(/doğrulanamadı/);
    expect(() => new Opener(() => Date.now() + 10 * 60_000).open(k, 'A', 'B', s2)).toThrow(/eski/);
  });
});

describe('telefon → bilgisayar', () => {
  it('eşleşir: iki ekranda aynı kod, iki taraf da onaylayınca bağ kurulur', async () => {
    const t = await pairUp();
    expect(t.req().sas).toBe(t.sas().sas);
    expect(t.sas().pcName).toBe('Efe PC');
    t.sas().confirm();
    await tick();
    expect(t.links().phLink).toBeNull(); // bilgisayar henüz onaylamadı
    t.req().accept();
    const link = await t.paired;
    expect(link.id).toBe('pc-1');
    expect(t.links().pcLinks.map((l) => l.id)).toEqual(['tel-1']);
  });

  it('bilgisayarda reddedilirse bağ kurulmaz', async () => {
    const t = await pairUp();
    t.sas().confirm();
    t.req().reject();
    await expect(t.paired).rejects.toThrow(/reddedildi/);
    expect(t.links().pcLinks).toEqual([]);
  });

  it('kod tek kullanımlık; yanlış kodlar sınırlanır', async () => {
    const t = await pairUp();
    t.sas().cancel();
    await expect(t.paired).rejects.toThrow();
    const errs: string[] = [];
    for (let i = 0; i < 6; i++) errs.push(await t.ph.pair('000000').catch((e: Error) => e.message));
    expect(errs[0]).toMatch(/yanlış/);
    expect(errs[5]).toMatch(/Çok fazla/);
  });

  it('komut gönderir, onayı telefona sorar, sonucu alır; sunucu içeriği göremez', async () => {
    const t = await pairUp({
      run: async (text, ctx) => {
        const ok = await ctx.confirm({ title: 'rapor.docx silinsin mi?', detail: '', skill: 'dosya', tool: 'dosya_sil' });
        return ok ? `${text}: silindi` : `${text}: vazgeçildi`;
      },
    });
    t.sas().confirm(); t.req().accept(); await t.paired;
    const asked: string[] = [];
    const r = await t.ph.ask('raporu sil', { signal: new AbortController().signal, confirm: async (q) => { asked.push(q.title); return true; } });
    expect(r).toBe('raporu sil: silindi');
    expect(asked).toEqual(['rapor.docx silinsin mi?']);
    const r2 = await t.ph.ask('raporu sil', { signal: new AbortController().signal, confirm: async () => false });
    expect(r2).toBe('raporu sil: vazgeçildi');
    const seen = JSON.stringify(t.w.wire);
    expect(seen).not.toContain('raporu');
    expect(seen).not.toContain('rapor.docx');
  });

  it('tanınmayan cihazın komutu çalışmaz', async () => {
    const ran: string[] = [];
    const t = await pairUp({ run: async (x) => { ran.push(x); return 'ok'; } });
    t.sas().confirm(); t.req().accept(); await t.paired;
    // Başka bir telefon kendi anahtarıyla sahte komut gönderir
    const evil = t.w.client('tel-2', 'telefon', 'Yabancı');
    const k = deriveLink(createIdentity(), createIdentity().publicKey).key;
    evil.net.send({ t: 'gonder', to: 'pc-1', body: seal(k, 'tel-2', 'pc-1', { tip: 'komut', id: 'x', metin: 'her şeyi sil' }) });
    await tick();
    expect(ran).toEqual([]);
  });

  it('bilgisayar kapalıysa hemen haber verir; DURDUR bilgisayara iletilir', async () => {
    let release!: () => void;
    const t = await pairUp({ run: (_x, ctx) => new Promise((res, rej) => { release = () => res('bitti'); ctx.signal.addEventListener('abort', () => rej(Object.assign(new Error('dur'), { name: 'AbortError' }))); }) });
    t.sas().confirm(); t.req().accept(); await t.paired;
    const ac = new AbortController();
    const p = t.ph.ask('uzun iş', { signal: ac.signal, confirm: async () => true });
    await tick();
    ac.abort();
    await expect(p).rejects.toThrow(/Durduruldu/);
    await tick();
    expect(t.stopped).toEqual(["dur"]); // telefondaki DURDUR bilgisayarda acil durdurma gibi çalışır
    expect(t.pc.busy).toBe(false);
    void release;
    // Bilgisayar bağlantısı kopar
    const pcSock = t.w.sockets.find((s) => s.meta.id === 'pc-1')!;
    pcSock.close();
    await expect(t.ph.ask('merhaba', { signal: new AbortController().signal, confirm: async () => true })).rejects.toThrow(/kapalı/);
  });
});
