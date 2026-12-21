import type { ChatMessage, ToolCall } from './types.js';

/**
 * Proxy sunucu istemcisi. Uygulamalar API anahtarı TUTMAZ; yalnızca sunucu adresini ve
 * eşleştirmede alınan cihaz jetonunu bilir (jeton cihazın güvenli deposunda durur, kodda değil).
 */
export type ProxyErrorKind = 'auth' | 'quota' | 'net' | 'server' | 'bad_request';

export class ProxyError extends Error {
  constructor(message: string, readonly kind: ProxyErrorKind, readonly status = 0) { super(message); this.name = 'ProxyError'; }
}

export interface ProxyOptions {
  baseUrl: string;
  /** Cihaz jetonu (güvenli depodan okunur). */
  token: () => string | null | Promise<string | null>;
  fetch?: typeof fetch;
}

export interface ChatRequest {
  messages: ChatMessage[];
  tools?: unknown[];
  signal?: AbortSignal;
  /** Görsel kontrol vb. için özel model isteği; sunucu izin listesine bakar. */
  purpose?: 'sohbet' | 'gorsel';
}

export interface ChatResult { text: string; toolCalls: ToolCall[]; provider?: string }

export class ProxyClient {
  private readonly base: string;
  private readonly f: typeof fetch;

  constructor(private readonly opts: ProxyOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.f = opts.fetch ?? ((...a) => fetch(...a));
  }

  /** İlk kurulum: sunucudaki eşleştirme koduyla cihaz jetonu alır. Jetonu çağıran güvenli depoya yazar. */
  static async pair(baseUrl: string, pairingCode: string, deviceName: string, f: typeof fetch = fetch): Promise<string> {
    const r = await f(`${baseUrl.replace(/\/+$/, '')}/v1/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairingCode, name: deviceName }),
    });
    const j = (await r.json().catch(() => ({}))) as { token?: string; error?: string };
    if (!r.ok || !j.token) throw new ProxyError(j.error || `Eşleştirme başarısız (${r.status})`, r.status === 401 || r.status === 403 ? 'auth' : 'server', r.status);
    return j.token;
  }

  private async headers(extra: Record<string, string> = {}): Promise<Record<string, string>> {
    const t = await this.opts.token();
    if (!t) throw new ProxyError('Bu cihaz sunucuyla eşleştirilmemiş. Ayarlar → Sunucu bölümünden eşleştirin.', 'auth');
    return { Authorization: `Bearer ${t}`, ...extra };
  }

  /**
   * İstek gönderir. Sunucu belirli sürede cevaba başlamazsa (başlıklar gelmezse) beklemeyi keser: JARVIS asla sonsuza kadar donmaz.
   * Süre yalnızca cevabın başlamasına kadardır; akış (uzun cevap) bundan etkilenmez.
   */
  private async send(path: string, init: RequestInit, waitMs = SEND_TIMEOUT_MS): Promise<Response> {
    let r: Response;
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, waitMs);
    const signal = init.signal ? AbortSignal.any([init.signal, ctl.signal]) : ctl.signal;
    try {
      r = await this.f(this.base + path, { ...init, signal });
    } catch (err) {
      if (timedOut && !init.signal?.aborted) throw new ProxyError(`Sunucu ${Math.round(waitMs / 1000)} saniyede cevap vermedi. İnternet ya da sunucu yavaş; tekrar deneyin.`, 'net');
      if ((err as Error)?.name === 'AbortError') throw err;
      throw new ProxyError('Sunucuya ulaşılamadı. İnternet bağlantısını kontrol edin.', 'net');
    } finally { clearTimeout(timer); }
    if (r.ok) return r;
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    const msg = j.error || `Sunucu hatası (${r.status})`;
    if (r.status === 401 || r.status === 403) throw new ProxyError(msg, 'auth', r.status);
    if (r.status === 429 || r.status === 402) throw new ProxyError(msg, 'quota', r.status);
    if (r.status === 400 || r.status === 413) throw new ProxyError(msg, 'bad_request', r.status);
    throw new ProxyError(msg, 'server', r.status);
  }

  /** Akışlı sohbet: metin parçaları geldikçe onText çağrılır; araç çağrıları birleştirilip döner. */
  async chat(req: ChatRequest, onText?: (delta: string) => void): Promise<ChatResult> {
    const r = await this.send('/v1/chat', {
      method: 'POST',
      headers: await this.headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
      body: JSON.stringify({ messages: req.messages, tools: req.tools, purpose: req.purpose ?? 'sohbet' }),
      signal: req.signal ?? null,
    }, 45_000);
    const provider = r.headers.get('x-jarvis-provider') ?? undefined;
    if (!r.body) throw new ProxyError('Sunucu boş cevap verdi.', 'server');
    return { ...(await readSse(r.body, onText)), ...(provider ? { provider } : {}) };
  }

  /** Metni sese çevirir (ElevenLabs, sunucu üzerinden). Dönen cevabın gövdesi mp3 akışıdır. */
  async tts(text: string, voiceId: string, signal?: AbortSignal, provider: 'ucretsiz' | 'elevenlabs' | 'azure' = 'elevenlabs'): Promise<Response> {
    return this.send('/v1/tts', {
      method: 'POST',
      headers: await this.headers({ 'Content-Type': 'application/json' }),
      // "ücretsiz" sunucuda Ahmet (Azure) demektir; sunucu o olmazsa ElevenLabs'i dener.
      body: JSON.stringify({ text, voiceId, provider: provider === 'elevenlabs' ? 'elevenlabs' : 'azure' }),
      signal: signal ?? null,
    });
  }

  /** Google işlemi (takvim, görevler, Gmail). Sunucu yalnızca kendi izin verdiği sabit işlemleri yapar. */
  async google(islem: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    if (!/^[a-z-]{3,30}$/.test(islem)) throw new ProxyError('Geçersiz Google işlemi.', 'bad_request');
    const r = await this.send(`/v1/google/islem/${islem}`, {
      method: 'POST', headers: await this.headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(params), signal: signal ?? null,
    });
    return ((await r.json()) as { sonuc?: unknown }).sonuc;
  }

  /** Google hesabı bağlı mı. */
  async googleStatus(): Promise<GoogleStatus> {
    const r = await this.send('/v1/google/durum', { headers: await this.headers() });
    return (await r.json()) as GoogleStatus;
  }

  /** Bağlama sayfasının adresini verir (tarayıcıda açılır). Yalnızca accounts.google.com kabul edilir. */
  async googleConnectUrl(): Promise<string> {
    const r = await this.send('/v1/google/baglan', { method: 'POST', headers: await this.headers() });
    const url = String(((await r.json()) as { url?: string }).url ?? '');
    if (!isGoogleAuthUrl(url)) throw new ProxyError('Sunucu beklenmeyen bir bağlantı adresi verdi.', 'server');
    return url;
  }

  async googleDisconnect(): Promise<void> {
    await this.send('/v1/google', { method: 'DELETE', headers: await this.headers() });
  }

  /** Konuşmayı yazıya çevirir. */
  async stt(audio: Blob | ArrayBuffer | Uint8Array, mime: string, signal?: AbortSignal): Promise<string> {
    const r = await this.send('/v1/stt', {
      method: 'POST',
      headers: await this.headers({ 'Content-Type': mime }),
      body: audio as BodyInit,
      signal: signal ?? null,
    });
    const j = (await r.json()) as { text?: string };
    return String(j.text ?? '').trim();
  }
}

export interface GoogleStatus { bagli: boolean; email?: string; izinler?: { takvim: boolean; gorevler: boolean; mailOku: boolean; mailGonder: boolean } }

export function isGoogleAuthUrl(url: string): boolean {
  try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === 'accounts.google.com'; } catch { return false; }
}

/** OpenAI uyumlu SSE akışını okur. */
/** Sunucu, cevaba başlamak için bu kadar bekleyebilir (ms). */
export const SEND_TIMEOUT_MS = 25_000;
/** Akan cevapta bu kadar süre hiç parça gelmezse yapay zekâ takılmış sayılır (ms). */
export const STREAM_IDLE_MS = 30_000;

export async function readSse(body: ReadableStream<Uint8Array>, onText?: (d: string) => void, idleMs = STREAM_IDLE_MS): Promise<{ text: string; toolCalls: ToolCall[] }> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  const calls: { id: string; name: string; args: string }[] = [];
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let j: any;
    try { j = JSON.parse(data); } catch { return; }
    if (j.error) throw new ProxyError(String(j.error.message ?? j.error), 'server');
    const delta = j.choices?.[0]?.delta;
    if (!delta) return;
    if (typeof delta.content === 'string' && delta.content) { text += delta.content; onText?.(delta.content); }
    for (const tc of delta.tool_calls ?? []) {
      const i = Number(tc.index ?? 0);
      const c = (calls[i] ??= { id: '', name: '', args: '' });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.name += tc.function.name;
      if (tc.function?.arguments) c.args += tc.function.arguments;
    }
  };
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const idle = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new ProxyError(`Yapay zekâ ${Math.round(idleMs / 1000)} saniyedir cevap yazmıyor; takıldı. Tekrar deneyin.`, 'net')), idleMs); });
    let res: ReadableStreamReadResult<Uint8Array>;
    try { res = await Promise.race([reader.read(), idle]); } catch (err) { void reader.cancel().catch(() => {}); throw err; } finally { clearTimeout(timer); }
    const { value, done } = res;
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, nl).replace(/\r$/, '')); buf = buf.slice(nl + 1); }
  }
  if (buf) handle(buf);
  const toolCalls: ToolCall[] = calls.filter(Boolean).filter((c) => c.name).map((c, i) => ({
    id: c.id || `call_${i}`, type: 'function', function: { name: c.name, arguments: c.args || '{}' },
  }));
  return { text, toolCalls };
}
