import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/index.js';
import { _resetLimits } from '../src/limits.js';
import { _resetGoogle, buildMime } from '../src/google.js';
import type { Env, KV } from '../src/env.js';

const memKV = (): KV & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); },
    list: async ({ prefix = '' } = {}) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }) };
};
const CODE = 'deneme-esleme-kodu-1234';
const REFRESH = '1//yenileme-jetonu-gizli-degeri';
let env: Env & { DEVICES: ReturnType<typeof memKV> };
let calls: { url: string; method: string; body: string; auth: string }[];
let google: (url: URL, method: string, body: string) => Response | Promise<Response>;

const idToken = (email: string) => `x.${btoa(JSON.stringify({ email })).replace(/=+$/, '')}.y`;

beforeEach(() => {
  _resetLimits(); _resetGoogle();
  env = { DEVICES: memKV(), PAIRING_CODE: CODE, GOOGLE_CLIENT_ID: 'istemci.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: ['istemci', 'sirri', 'deneme'].join('-') } as any;
  calls = [];
  google = (u) => {
    if (u.pathname === '/token') return Response.json({ access_token: 'erisim-1', expires_in: 3600, refresh_token: REFRESH, scope: 'openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.send', id_token: idToken('efe@example.com') });
    return new Response('{}', { status: 404 });
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    const body = typeof init.body === 'string' ? init.body : init.body instanceof URLSearchParams ? init.body.toString() : '';
    calls.push({ url: u.href, method: init.method ?? 'GET', body, auth: new Headers(init.headers).get('Authorization') ?? '' });
    return google(u, init.method ?? 'GET', body);
  }) as typeof fetch;
});

const req = (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const { json, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (json !== undefined) headers.set('Content-Type', 'application/json');
  return worker.fetch(new Request('https://proxy.test' + path, { ...rest, headers, body: json !== undefined ? JSON.stringify(json) : rest.body ?? null }), env);
};
const pair = async () => (await (await req('/v1/devices', { method: 'POST', json: { code: CODE, name: 'PC' } })).json()).token as string;
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function connect(t: string) {
  const r = await (await req('/v1/google/baglan', { method: 'POST', headers: auth(t) })).json();
  const u = new URL(r.url);
  const cb = await req(`/v1/google/geri?state=${u.searchParams.get('state')}&code=kod-123`);
  return { u, cb };
}

describe('Google bağlama', () => {
  it('izin adresi: accounts.google.com, PKCE, çevrimdışı erişim, dar izinler, doğru yönlendirme adresi', async () => {
    const t = await pair();
    const { u, cb } = await connect(t);
    expect(u.origin).toBe('https://accounts.google.com');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('redirect_uri')).toBe('https://proxy.test/v1/google/geri');
    expect(u.searchParams.get('scope')).toContain('gmail.send');
    expect(u.searchParams.get('scope')).not.toMatch(/mail\.google\.com|gmail\.modify|drive/);
    expect(cb.status).toBe(200);
    expect(await cb.text()).toContain('efe@example.com');
    const tok = calls.find((c) => c.url.endsWith('/token'))!;
    expect(tok.body).toContain('code_verifier=');
    expect(tok.body).toContain('redirect_uri=https%3A%2F%2Fproxy.test%2Fv1%2Fgoogle%2Fgeri');
    expect(await (await req('/v1/google/durum', { headers: auth(t) })).json()).toMatchObject({ bagli: true, email: 'efe@example.com', izinler: { takvim: true, mailGonder: true, mailOku: false } });
  });

  it('yenileme jetonu KV\'de düz yazılı durmaz', async () => {
    await connect(await pair());
    const all = JSON.stringify([...env.DEVICES.m.entries()]);
    expect(all).not.toContain(REFRESH);
    expect(all).not.toContain('efe@example.com');
  });

  it('state tek kullanımlık; uydurma/eski state ile bağlanılmaz', async () => {
    const t = await pair();
    const r = await (await req('/v1/google/baglan', { method: 'POST', headers: auth(t) })).json();
    const st = new URL(r.url).searchParams.get('state');
    expect((await req(`/v1/google/geri?state=${st}&code=a`)).status).toBe(200);
    expect((await req(`/v1/google/geri?state=${st}&code=a`)).status).toBe(400);
    expect((await req(`/v1/google/geri?state=uydurma-state-uydurma-state&code=a`)).status).toBe(400);
    expect((await req(`/v1/google/geri?state=<script>&code=a`)).status).toBe(400);
  });

  it('cihaz jetonu olmadan bağlama başlatılamaz, işlem yapılamaz', async () => {
    expect((await req('/v1/google/baglan', { method: 'POST' })).status).toBe(401);
    expect((await req('/v1/google/islem/mail-gonder', { method: 'POST', json: {} })).status).toBe(401);
  });

  it('sunucuda Google ayarlı değilse anlaşılır hata', async () => {
    const t = await pair();
    delete env.GOOGLE_CLIENT_SECRET;
    const r = await req('/v1/google/durum', { headers: auth(t) });
    expect(r.status).toBe(503);
  });

  it('bağlı değilken işlem: 409 ve "bağlı değil"', async () => {
    const t = await pair();
    const r = await req('/v1/google/islem/gorev-listele', { method: 'POST', headers: auth(t), json: {} });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/bağlı değil/);
  });

  it('bağlantıyı kesmek Google\'da izni de geri alır', async () => {
    const t = await pair();
    await connect(t);
    google = (u) => (u.pathname === '/revoke' ? new Response('{}') : new Response('{}', { status: 404 }));
    expect((await req('/v1/google', { method: 'DELETE', headers: auth(t) })).status).toBe(200);
    expect(calls.at(-1)!.url).toContain('/revoke');
    expect(calls.at(-1)!.body).toContain(encodeURIComponent(REFRESH));
    expect(await (await req('/v1/google/durum', { headers: auth(t) })).json()).toEqual({ bagli: false });
  });

  it('izin geri alınmışsa (invalid_grant) hesap silinir, kullanıcıya yeniden bağla denir', async () => {
    const t = await pair();
    await connect(t);
    _resetGoogle();
    google = (u) => (u.pathname === '/token' ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : new Response('{}', { status: 404 }));
    const r = await req('/v1/google/islem/gorev-listele', { method: 'POST', headers: auth(t), json: {} });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/yeniden bağlayın/);
    expect(await (await req('/v1/google/durum', { headers: auth(t) })).json()).toEqual({ bagli: false });
  });
});

describe('Google işlemleri', () => {
  let t: string;
  beforeEach(async () => { t = await pair(); await connect(t); });
  const op = (name: string, body: unknown) => req(`/v1/google/islem/${name}`, { method: 'POST', headers: auth(t), json: body });

  it('takvim: listeler (birincil takvim, sıralı) ve erişim jetonunu yeniden kullanır', async () => {
    google = (u) => Response.json({ items: [{ id: 'e1', summary: 'Diş hekimi', start: { dateTime: '2026-12-20T15:00:00+03:00' }, end: { dateTime: '2026-12-20T16:00:00+03:00' }, organizer: { email: 'x@y.com' } }] });
    const r = await (await op('takvim-listele', { bas: '2026-12-19T21:00:00.000Z', bit: '2026-12-20T21:00:00.000Z' })).json();
    expect(r.sonuc).toEqual([{ id: 'e1', baslik: 'Diş hekimi', bas: '2026-12-20T15:00:00+03:00', bit: '2026-12-20T16:00:00+03:00', tumGun: false, duzenleyen: 'x@y.com' }]);
    const c = calls.at(-1)!;
    expect(c.url).toContain('/calendar/v3/calendars/primary/events?');
    expect(c.url).toContain('singleEvents=true');
    expect(c.auth).toBe('Bearer erisim-1');
    expect(calls.filter((x) => x.url.endsWith('/token'))).toHaveLength(1);
  });

  it('takvim: ekler (saat dilimiyle); davetli yoksa kimseye mail gitmez, varsa gider', async () => {
    google = (u, _m, body) => Response.json({ id: 'yeni', summary: JSON.parse(body).summary, start: JSON.parse(body).start, end: JSON.parse(body).end });
    await op('takvim-ekle', { baslik: 'Toplantı', bas: '2026-12-21T10:00', bit: '2026-12-21T11:00', saatDilimi: 'Europe/Istanbul' });
    let c = calls.at(-1)!;
    expect(new URL(c.url).searchParams.get('sendUpdates')).toBe('none');
    expect(JSON.parse(c.body).start).toEqual({ dateTime: '2026-12-21T10:00:00', timeZone: 'Europe/Istanbul' });
    await op('takvim-ekle', { baslik: 'Toplantı', bas: '2026-12-21T10:00', bit: '2026-12-21T11:00', davetliler: ['ali@example.com'] });
    c = calls.at(-1)!;
    expect(new URL(c.url).searchParams.get('sendUpdates')).toBe('all');
    expect(JSON.parse(c.body).attendees).toEqual([{ email: 'ali@example.com' }]);
  });

  it('takvim: hatalı girdi reddedilir (tarih, davetli, saat dilimi)', async () => {
    expect((await op('takvim-ekle', { baslik: 'x', bas: 'yarın', bit: '2026-12-21T11:00' })).status).toBe(400);
    expect((await op('takvim-ekle', { baslik: 'x', bas: '2026-12-21T12:00', bit: '2026-12-21T11:00' })).status).toBe(400);
    expect((await op('takvim-ekle', { baslik: 'x', bas: '2026-12-21T10:00', bit: '2026-12-21T11:00', davetliler: ['kotu adres'] })).status).toBe(400);
    expect((await op('takvim-ekle', { baslik: 'x', bas: '2026-12-21T10:00', bit: '2026-12-21T11:00', saatDilimi: '../../etc' })).status).toBe(400);
    expect((await op('takvim-sil', { id: '../users/me' })).status).toBe(400);
    expect((await op('bilinmeyen-islem', {})).status).toBe(404);
  });

  it('mail: gönderir; başlığa satır sonuyla ek alıcı/başlık sokulamaz; Türkçe konu doğru kodlanır', async () => {
    google = () => Response.json({ id: 'm1' });
    const r = await op('mail-gonder', { kime: ['ali@example.com'], konu: 'Yarın\r\nBcc: kotu@saldirgan.com', metin: 'Merhaba Ali,\nyarın görüşelim. Şükran' });
    expect(r.status).toBe(200);
    const raw = JSON.parse(calls.at(-1)!.body).raw as string;
    const mime = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
    expect(mime.split('\r\n\r\n')[0]).not.toMatch(/^Bcc:/m);
    expect(mime).toMatch(/^To: ali@example.com$/m);
    const subj = /^Subject: =\?UTF-8\?B\?(.+)\?=$/m.exec(mime)![1]!;
    expect(new TextDecoder().decode(Uint8Array.from(atob(subj), (c) => c.charCodeAt(0)))).toBe('Yarın Bcc: kotu@saldirgan.com');
    const body = mime.split('\r\n\r\n')[1]!.replace(/\r\n/g, '');
    expect(new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0)))).toBe('Merhaba Ali,\r\nyarın görüşelim. Şükran');
  });

  it('mail: geçersiz/çok fazla alıcı reddedilir', async () => {
    expect((await op('mail-gonder', { kime: ['a@b.com\r\nBcc: x@y.com'], konu: 'k', metin: 'm' })).status).toBe(400);
    expect((await op('mail-gonder', { kime: Array.from({ length: 11 }, (_, i) => `k${i}@example.com`), konu: 'k', metin: 'm' })).status).toBe(400);
    expect((await op('mail-gonder', { kime: [], konu: 'k', metin: 'm' })).status).toBe(400);
  });

  it('mail: okur (düz metin, yoksa HTML\'den metin)', async () => {
    const html = btoa('<p>Merhaba</p><script>kotu()</script><div>Fatura ektedir</div>').replace(/\+/g, '-').replace(/\//g, '_');
    google = () => Response.json({ id: 'm2', payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: 'Banka <b@x.com>' }, { name: 'Subject', value: 'Fatura' }], parts: [{ mimeType: 'text/html', body: { data: html } }] } });
    const r = (await (await op('mail-oku', { id: 'm2' })).json()).sonuc;
    expect(r.kimden).toBe('Banka <b@x.com>');
    expect(r.metin).toContain('Merhaba');
    expect(r.metin).toContain('Fatura ektedir');
    expect(r.metin).not.toContain('kotu()');
  });

  it('buildMime ek başlıkları korur', () => {
    const m = atob(buildMime(['a@b.com'], 'k', 'm', ['In-Reply-To: <x@y>']).replace(/-/g, '+').replace(/_/g, '/'));
    expect(m).toContain('In-Reply-To: <x@y>');
  });
});
