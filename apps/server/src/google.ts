import type { Env } from './env.js';
import { randomToken } from './crypto.js';

/*
 * GOOGLE (takvim, görevler, Gmail) — Adım 8
 * - Google istemci kimliği/sırrı yalnızca bu sunucuda (wrangler secret). Uygulamalar Google'a doğrudan bağlanmaz.
 * - Yenileme jetonu KV'de AES-GCM ile şifreli durur; anahtar GOOGLE_CLIENT_SECRET'tan türetilir.
 * - Uygulamalar genel bir "Google'a istek at" kapısı görmez: yalnızca aşağıdaki sabit işlemler var,
 *   her birinin parametreleri burada doğrulanır (mail başlığına satır sonu sokulamaz, alıcı sayısı sınırlı…).
 */

const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];
const ACCOUNT_KEY = 'google:hesap';
const STATE_TTL = 600;
const MAX_RECIPIENTS = 10;
const MAX_MAIL_BODY = 20_000;

const enc = new TextEncoder();
const dec = new TextDecoder();

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const fail = (status: number, error: string) => json(status, { error });

class GErr extends Error { constructor(readonly status: number, message: string) { super(message); } }

const oauthBase = (env: Env) => env.GOOGLE_OAUTH_URL || 'https://oauth2.googleapis.com';
const apiBase = (env: Env) => env.GOOGLE_API_URL || 'https://www.googleapis.com';
const authBase = (env: Env) => env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const configured = (env: Env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

// ---------- Şifreli saklama ----------
const b64u = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));

async function aesKey(env: Env): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(env.GOOGLE_CLIENT_SECRET!), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('jarvis-google'), info: enc.encode('yenileme-jetonu-v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

interface Account { refresh: string; email: string; scopes: string[]; at: string }

async function saveAccount(env: Env, a: Account) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(JSON.stringify(a))));
  await env.DEVICES.put(ACCOUNT_KEY, `v1.${b64u(iv)}.${b64u(ct)}`);
}

async function loadAccount(env: Env): Promise<Account | null> {
  const v = await env.DEVICES.get(ACCOUNT_KEY);
  if (!v || !configured(env)) return null;
  const [ver, iv, ct] = v.split('.');
  if (ver !== 'v1' || !iv || !ct) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, await aesKey(env), unb64u(ct));
    return JSON.parse(dec.decode(pt)) as Account;
  } catch { return null; } // sır değişmişse: yeniden bağlanmak gerekir
}

// ---------- Erişim jetonu (her Worker örneği kısa süre bellekte tutar) ----------
let cached: { token: string; exp: number; refresh: string } | null = null;
export function _resetGoogle() { cached = null; }

async function accessToken(env: Env): Promise<string> {
  const acc = await loadAccount(env);
  if (!acc) throw new GErr(409, 'Google hesabı bağlı değil. Uygulamada Ayarlar → Google hesabı → Bağla.');
  if (cached && cached.refresh === acc.refresh && cached.exp > Date.now() + 60_000) return cached.token;
  const r = await fetch(oauthBase(env) + '/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, refresh_token: acc.refresh, grant_type: 'refresh_token' }),
  }).catch(() => null);
  if (!r) throw new GErr(502, 'Google sunucusuna ulaşılamadı.');
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!r.ok || !j.access_token) {
    if (j.error === 'invalid_grant') {
      await env.DEVICES.delete(ACCOUNT_KEY);
      throw new GErr(409, 'Google bağlantısının süresi dolmuş ya da izin geri alınmış. Ayarlardan yeniden bağlayın.');
    }
    throw new GErr(502, `Google oturumu yenilenemedi (${r.status}).`);
  }
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3000) * 1000, refresh: acc.refresh };
  return j.access_token;
}

async function g<T = any>(env: Env, method: string, path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T> {
  const tok = await accessToken(env);
  const u = new URL(apiBase(env) + path);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) u.searchParams.set(k, v);
  const r = await fetch(u.href, {
    method,
    headers: { Authorization: `Bearer ${tok}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : null,
  }).catch(() => null);
  if (!r) throw new GErr(502, 'Google sunucusuna ulaşılamadı.');
  if (r.status === 204) return undefined as T;
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) {
    if (r.status === 404 || r.status === 410) throw new GErr(404, 'Google\'da böyle bir kayıt bulunamadı.');
    if (r.status === 403) throw new GErr(403, 'Google bu işleme izin vermedi (izinler eksik olabilir; yeniden bağlamayı deneyin).');
    if (r.status === 429) throw new GErr(429, 'Google istek sınırı doldu; biraz sonra deneyin.');
    throw new GErr(502, `Google hata verdi (${r.status}).`);
  }
  return j as T;
}

// ---------- Bağlama akışı ----------
export async function googleRoute(req: Request, env: Env, url: URL, deviceHash: string | null): Promise<Response | null> {
  const p = url.pathname;
  if (!p.startsWith('/v1/google')) return null;
  if (p === '/v1/google/geri' && req.method === 'GET') return callback(env, url);
  if (!deviceHash) return fail(401, 'Cihaz jetonu geçersiz.');
  if (!configured(env)) return fail(503, 'Sunucuda Google ayarlı değil (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).');

  if (p === '/v1/google/baglan' && req.method === 'POST') {
    const state = randomToken(24);
    const verifier = randomToken(48);
    const challenge = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(verifier))));
    await env.DEVICES.put('gstate:' + state, JSON.stringify({ verifier, dev: deviceHash.slice(0, 16) }), { expirationTtl: STATE_TTL });
    const a = new URL(authBase(env));
    a.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(env, url), response_type: 'code', scope: SCOPES.join(' '),
      access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state, code_challenge: challenge, code_challenge_method: 'S256',
    }).toString();
    return json(200, { url: a.href });
  }
  if (p === '/v1/google/durum' && req.method === 'GET') {
    const acc = await loadAccount(env);
    return json(200, acc ? { bagli: true, email: acc.email, izinler: summarizeScopes(acc.scopes) } : { bagli: false });
  }
  if (p === '/v1/google' && req.method === 'DELETE') {
    const acc = await loadAccount(env);
    if (acc) await fetch(oauthBase(env) + '/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: acc.refresh }) }).catch(() => null);
    await env.DEVICES.delete(ACCOUNT_KEY);
    cached = null;
    return json(200, { ok: true });
  }
  const m = /^\/v1\/google\/islem\/([a-z-]{3,30})$/.exec(p);
  if (m && req.method === 'POST') {
    const text = await req.text();
    if (text.length > 64_000) return fail(413, 'İstek çok büyük.');
    let body: Record<string, unknown> = {};
    try { const v = text ? JSON.parse(text) : {}; if (v && typeof v === 'object' && !Array.isArray(v)) body = v; } catch { return fail(400, 'Geçersiz istek.'); }
    const op = OPS[m[1]!];
    if (!op) return fail(404, 'Böyle bir Google işlemi yok.');
    try { return json(200, { sonuc: await op(env, body) }); }
    catch (err) { return err instanceof GErr ? fail(err.status, err.message) : fail(500, 'Google işleminde beklenmeyen hata.'); }
  }
  return fail(404, 'Bulunamadı.');
}

function redirectUri(env: Env, url: URL) { return (env.PUBLIC_URL || url.origin).replace(/\/+$/, '') + '/v1/google/geri'; }

function summarizeScopes(s: string[]) {
  return { takvim: s.some((x) => x.includes('calendar')), gorevler: s.some((x) => x.includes('tasks')), mailOku: s.some((x) => x.includes('gmail.readonly')), mailGonder: s.some((x) => x.includes('gmail.send')) };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function page(title: string, msg: string, ok: boolean) {
  const html = `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JARVIS · ${esc(title)}</title>
<body style="font-family:system-ui,sans-serif;background:#05070d;color:#d8f3ff;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px">
<main style="max-width:420px;text-align:center"><h1 style="color:${ok ? '#5fe1ff' : '#ff7a7a'};font-weight:500">${esc(title)}</h1><p>${esc(msg)}</p></main></body></html>`;
  return new Response(html, { status: ok ? 200 : 400, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' } });
}

async function callback(env: Env, url: URL): Promise<Response> {
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(state)) return page('Bağlanamadı', 'Geçersiz istek.', false);
  const st = await env.DEVICES.get('gstate:' + state);
  if (!st) return page('Bağlanamadı', 'Bağlantı isteğinin süresi dolmuş ya da zaten kullanılmış. Uygulamadan yeniden "Bağla"ya basın.', false);
  await env.DEVICES.delete('gstate:' + state); // tek kullanımlık
  if (url.searchParams.get('error')) return page('Bağlanmadı', 'Google izni verilmedi. İsterseniz uygulamadan yeniden deneyin.', false);
  if (!code || !configured(env)) return page('Bağlanamadı', 'Google cevabı eksik.', false);
  const { verifier } = JSON.parse(st) as { verifier: string };
  const r = await fetch(oauthBase(env) + '/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri(env, url) }),
  }).catch(() => null);
  const j = (r ? await r.json().catch(() => ({})) : {}) as { refresh_token?: string; access_token?: string; expires_in?: number; scope?: string; id_token?: string };
  if (!r || !r.ok || !j.refresh_token) return page('Bağlanamadı', 'Google jetonu alınamadı. Google Cloud ayarlarındaki yönlendirme adresini kontrol edip yeniden deneyin.', false);
  let email = '';
  try { email = String(JSON.parse(dec.decode(unb64u(j.id_token!.split('.')[1]!))).email ?? ''); } catch { /* e-posta gösterilemez, sorun değil */ }
  await saveAccount(env, { refresh: j.refresh_token, email: email.slice(0, 120), scopes: String(j.scope ?? '').split(' ').filter(Boolean), at: new Date().toISOString() });
  cached = j.access_token ? { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3000) * 1000, refresh: j.refresh_token } : null;
  return page('Google hesabı bağlandı', `${email || 'Hesap'} JARVIS'e bağlandı. Bu sekmeyi kapatıp uygulamaya dönebilirsiniz.`, true);
}

// ---------- Doğrulama yardımcıları ----------
const str = (v: unknown, max: number, name: string, required = false): string | undefined => {
  if (v === undefined || v === null || v === '') { if (required) throw new GErr(400, `${name} gerekli.`); return undefined; }
  if (typeof v !== 'string') throw new GErr(400, `${name} metin olmalı.`);
  const s = v.trim();
  if (s.length > max) throw new GErr(400, `${name} en fazla ${max} karakter olabilir.`);
  if (required && !s) throw new GErr(400, `${name} gerekli.`);
  return s;
};
const id = (v: unknown) => { const s = str(v, 200, 'id', true)!; if (!/^[A-Za-z0-9_\-@.]+$/.test(s)) throw new GErr(400, 'Geçersiz kimlik.'); return s; };
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const LOCAL_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TZ = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;
const EMAIL = /^[^\s@<>()",;:\\[\]]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const noBreak = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, ' ');

// ---------- İşlemler ----------
type Op = (env: Env, b: Record<string, unknown>) => Promise<unknown>;

interface GEvent { id: string; summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; location?: string; attendees?: unknown[]; htmlLink?: string; description?: string; organizer?: { email?: string; self?: boolean } }
const evOut = (e: GEvent) => ({
  id: e.id, baslik: e.summary ?? '(başlıksız)', bas: e.start?.dateTime ?? e.start?.date, bit: e.end?.dateTime ?? e.end?.date, tumGun: Boolean(e.start?.date),
  ...(e.location ? { konum: e.location.slice(0, 200) } : {}), ...(e.attendees?.length ? { katilimci: e.attendees.length } : {}),
  ...(e.organizer && !e.organizer.self && e.organizer.email ? { duzenleyen: e.organizer.email } : {}),
  ...(e.description ? { aciklama: e.description.slice(0, 300) } : {}),
});

const OPS: Record<string, Op> = {
  async 'takvim-listele'(env, b) {
    const bas = str(b.bas, 40, 'bas', true)!, bit = str(b.bit, 40, 'bit', true)!;
    if (!RFC3339.test(bas) || !RFC3339.test(bit)) throw new GErr(400, 'Tarih aralığı RFC3339 olmalı.');
    const r = await g<{ items?: GEvent[] }>(env, 'GET', '/calendar/v3/calendars/primary/events', undefined, {
      timeMin: bas, timeMax: bit, singleEvents: 'true', orderBy: 'startTime', maxResults: '25', q: str(b.ara, 100, 'ara'),
    });
    return (r.items ?? []).map(evOut);
  },
  async 'takvim-ekle'(env, b) {
    const baslik = noBreak(str(b.baslik, 200, 'baslik', true)!);
    const tz = str(b.saatDilimi, 60, 'saatDilimi') || 'Europe/Istanbul';
    if (!TZ.test(tz)) throw new GErr(400, 'Saat dilimi geçersiz.');
    const tumGun = b.tumGun === true;
    const bas = str(b.bas, 40, 'bas', true)!, bit = str(b.bit, 40, 'bit', true)!;
    const re = tumGun ? DATE : LOCAL_DT;
    if (!re.test(bas) || !re.test(bit)) throw new GErr(400, tumGun ? 'Tüm gün etkinlikte tarih YYYY-AA-GG olmalı.' : 'Saat YYYY-AA-GGTSS:DD olmalı.');
    if (bit <= bas && !(tumGun && bit === bas)) throw new GErr(400, 'Bitiş başlangıçtan sonra olmalı.');
    const davetli = Array.isArray(b.davetliler) ? b.davetliler : [];
    if (davetli.length > MAX_RECIPIENTS) throw new GErr(400, `En fazla ${MAX_RECIPIENTS} davetli.`);
    for (const d of davetli) if (typeof d !== 'string' || !EMAIL.test(d)) throw new GErr(400, 'Davetli e-posta adresi geçersiz.');
    const ev = {
      summary: baslik,
      ...(str(b.konum, 300, 'konum') ? { location: noBreak(str(b.konum, 300, 'konum')!) } : {}),
      ...(str(b.aciklama, 4000, 'aciklama') ? { description: str(b.aciklama, 4000, 'aciklama') } : {}),
      start: tumGun ? { date: bas } : { dateTime: bas.length === 16 ? bas + ':00' : bas, timeZone: tz },
      end: tumGun ? { date: bit === bas ? nextDay(bit) : bit } : { dateTime: bit.length === 16 ? bit + ':00' : bit, timeZone: tz },
      ...(davetli.length ? { attendees: (davetli as string[]).map((email) => ({ email })) } : {}),
    };
    const r = await g<GEvent>(env, 'POST', '/calendar/v3/calendars/primary/events', ev, { sendUpdates: davetli.length ? 'all' : 'none' });
    return evOut(r);
  },
  async 'takvim-sil'(env, b) {
    await g(env, 'DELETE', `/calendar/v3/calendars/primary/events/${encodeURIComponent(id(b.id))}`, undefined, { sendUpdates: 'none' });
    return 'silindi';
  },
  async 'takvim-getir'(env, b) {
    return evOut(await g<GEvent>(env, 'GET', `/calendar/v3/calendars/primary/events/${encodeURIComponent(id(b.id))}`));
  },

  async 'gorev-listele'(env) {
    const r = await g<{ items?: { id: string; title?: string; notes?: string; due?: string; status?: string }[] }>(env, 'GET', '/tasks/v1/lists/@default/tasks', undefined, { showCompleted: 'false', maxResults: '50' });
    return (r.items ?? []).map((t) => ({ id: t.id, baslik: t.title ?? '', ...(t.notes ? { not: t.notes.slice(0, 300) } : {}), ...(t.due ? { tarih: t.due.slice(0, 10) } : {}) }));
  },
  async 'gorev-ekle'(env, b) {
    const tarih = str(b.tarih, 10, 'tarih');
    if (tarih && !DATE.test(tarih)) throw new GErr(400, 'Tarih YYYY-AA-GG olmalı.');
    const r = await g<{ id: string; title: string }>(env, 'POST', '/tasks/v1/lists/@default/tasks', {
      title: noBreak(str(b.baslik, 300, 'baslik', true)!), ...(str(b.not, 4000, 'not') ? { notes: str(b.not, 4000, 'not') } : {}), ...(tarih ? { due: `${tarih}T00:00:00.000Z` } : {}),
    });
    return { id: r.id, baslik: r.title };
  },
  async 'gorev-tamamla'(env, b) {
    await g(env, 'PATCH', `/tasks/v1/lists/@default/tasks/${encodeURIComponent(id(b.id))}`, { status: 'completed' });
    return 'tamamlandı';
  },
  async 'gorev-sil'(env, b) {
    await g(env, 'DELETE', `/tasks/v1/lists/@default/tasks/${encodeURIComponent(id(b.id))}`);
    return 'silindi';
  },

  async 'mail-listele'(env, b) {
    const max = Math.min(10, Math.max(1, Number(b.max) || 5));
    const q = str(b.ara, 200, 'ara') || 'in:inbox';
    const list = await g<{ messages?: { id: string }[] }>(env, 'GET', '/gmail/v1/users/me/messages', undefined, { q, maxResults: String(max) });
    const out = [];
    for (const m of list.messages ?? []) {
      const msg = await g<GMsg>(env, 'GET', `/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}`, undefined, { format: 'metadata', metadataHeaders: undefined });
      out.push({ id: msg.id, kimden: header(msg, 'From'), konu: header(msg, 'Subject'), tarih: header(msg, 'Date'), ozet: (msg.snippet ?? '').slice(0, 200), okunmadi: (msg.labelIds ?? []).includes('UNREAD') });
    }
    return out;
  },
  async 'mail-oku'(env, b) {
    const msg = await g<GMsg>(env, 'GET', `/gmail/v1/users/me/messages/${encodeURIComponent(id(b.id))}`, undefined, { format: 'full' });
    const text = bodyText(msg.payload).replace(/\n{3,}/g, '\n\n').trim();
    return { id: msg.id, kimden: header(msg, 'From'), kime: header(msg, 'To'), konu: header(msg, 'Subject'), tarih: header(msg, 'Date'), metin: text.slice(0, 6000), ...(text.length > 6000 ? { kesildi: true } : {}) };
  },
  async 'mail-gonder'(env, b) {
    const kime = Array.isArray(b.kime) ? b.kime : [];
    if (!kime.length) throw new GErr(400, 'Alıcı gerekli.');
    if (kime.length > MAX_RECIPIENTS) throw new GErr(400, `En fazla ${MAX_RECIPIENTS} alıcı.`);
    for (const k of kime) if (typeof k !== 'string' || !EMAIL.test(k)) throw new GErr(400, `Alıcı adresi geçersiz: ${String(k).slice(0, 80)}`);
    const konu = noBreak(str(b.konu, 300, 'konu', true)!);
    const metin = str(b.metin, MAX_MAIL_BODY, 'metin', true)!;
    let threadId: string | undefined;
    const extra: string[] = [];
    if (b.yanitId !== undefined) {
      const orig = await g<GMsg>(env, 'GET', `/gmail/v1/users/me/messages/${encodeURIComponent(id(b.yanitId))}`, undefined, { format: 'metadata' });
      threadId = orig.threadId;
      const mid = header(orig, 'Message-ID') || header(orig, 'Message-Id');
      if (mid && /^<[^\s<>]{3,300}>$/.test(mid)) extra.push(`In-Reply-To: ${mid}`, `References: ${mid}`);
    }
    const raw = buildMime(kime as string[], konu, metin, extra);
    const r = await g<{ id: string }>(env, 'POST', '/gmail/v1/users/me/messages/send', { raw, ...(threadId ? { threadId } : {}) });
    return { gonderildi: true, id: r.id };
  },
};

function nextDay(d: string) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); }

interface GPart { mimeType?: string; body?: { data?: string }; parts?: GPart[]; headers?: { name: string; value: string }[] }
interface GMsg { id: string; threadId?: string; snippet?: string; labelIds?: string[]; payload?: GPart }

function header(m: GMsg, name: string): string {
  const h = m.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return (h?.value ?? '').slice(0, 300);
}

function bodyText(p?: GPart): string {
  if (!p) return '';
  const data = (d?: string) => (d ? dec.decode(unb64u(d)) : '');
  if (p.mimeType === 'text/plain' && p.body?.data) return data(p.body.data);
  if (p.parts?.length) {
    const plain = p.parts.map((x) => (x.mimeType === 'text/plain' ? data(x.body?.data) : '')).join('\n').trim();
    if (plain) return plain;
    for (const x of p.parts) { const t = bodyText(x); if (t) return t; }
  }
  if (p.mimeType === 'text/html' && p.body?.data) return htmlToText(data(p.body.data));
  return '';
}

function htmlToText(h: string): string {
  return h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, ' ');
}

const b64std = (s: string) => { const b = enc.encode(s); let x = ''; for (const c of b) x += String.fromCharCode(c); return btoa(x); };

/** RFC 2822 ileti: başlıklar satır sonu içeremez (yukarıda temizlendi), konu UTF-8 kodlanır, gövde base64. */
export function buildMime(to: string[], subject: string, body: string, extra: string[] = []): string {
  const lines = [
    `To: ${to.join(', ')}`,
    `Subject: =?UTF-8?B?${b64std(subject)}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    'X-Mailer: JARVIS',
    ...extra,
    '',
    (b64std(body.replace(/\r?\n/g, '\r\n')).match(/.{1,76}/g) ?? []).join('\r\n'),
  ];
  return b64u(enc.encode(lines.join('\r\n')));
}
