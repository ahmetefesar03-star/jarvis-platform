// Anahtarsız, ücretsiz ses: eski JARVIS'in kullandığı sistemin aynısı (server/free-tts.js).
//  1) Microsoft Edge "Sesli Oku" sinir ağı sesi (tr-TR-AhmetNeural): doğal, kaliteli erkek ses.
//  2) O olmazsa Google Çeviri sesi.
// Hiçbir anahtar ya da hesap gerekmez; yalnızca okunacak cümle gönderilir.
import { randomBytes, randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { secMsGecV2 } from './edge-drm.js';

const TRUSTED = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM = '143.0.3650.75';
const GEC_VERSION = `2-${CHROMIUM}`;
const EDGE_WSS = process.env.JARVIS_TEST_EDGE_TTS_URL || 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';
const GOOGLE_TTS = process.env.JARVIS_TEST_GOOGLE_TTS_URL || 'https://translate.google.com/translate_tts';

export const FREE_VOICES = [
  { id: 'tr-TR-AhmetNeural', ad: 'Ahmet (erkek, doğal)' },
  { id: 'tr-TR-EmelNeural', ad: 'Emel (kadın, doğal)' },
] as const;

let clockSkew = 0; // bilgisayarın saati yanlışsa Microsoft'un saatine göre düzeltilir (sn)
const secMsGec = () => secMsGecV2(Date.now() / 1000 + clockSkew) as string;

/** 'tr-TR-AhmetNeural' → Microsoft'un tam ses adı */
export function fullVoice(v: string): string {
  const m = /^([a-z]{2,3})-([A-Z]{2,4})-(.+Neural)$/.exec(v || '');
  return m ? `Microsoft Server Speech Text to Speech Voice (${m[1]}-${m[2]}, ${m[3]})` : v;
}

const xmlEsc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

// Edge'in kendi biçimi (her zaman UTC): "Tue Dec 08 2026 18:47:00 GMT+0000 (Coordinated Universal Time)"
function stamp(): string {
  const d = new Date();
  const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const p = (n: number) => String(n).padStart(2, '0');
  return `${D} ${M} ${p(d.getUTCDate())} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
}

export interface FreeOpts { voice?: string; rate?: string; pitch?: string; timeoutMs?: number; signal?: AbortSignal; /** İsteğe bağlı vekil (proxy) bağlantısı */ agent?: import('node:http').Agent }
type EdgeError = Error & { status?: number; serverTime?: number };

function edgeOnce(text: string, o: FreeOpts = {}): Promise<Buffer> {
  const voice = FREE_VOICES.some((v) => v.id === o.voice) ? o.voice! : FREE_VOICES[0].id;
  const { rate = '+5%', pitch = '-2Hz', timeoutMs = 12_000, signal } = o;
  return new Promise((resolve, reject) => {
    const conn = randomUUID().replace(/-/g, '');
    const url = `${EDGE_WSS}?TrustedClientToken=${TRUSTED}&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=${GEC_VERSION}&ConnectionId=${conn}`;
    const major = CHROMIUM.split('.')[0];
    const ws = new WebSocket(url, {
      ...(o.agent ? { agent: o.agent } : {}),
      headers: {
        Pragma: 'no-cache',
        'Cache-Control': 'no-cache',
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Edg/${major}.0.0.0`,
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br, zstd',
        Cookie: `muid=${randomBytes(16).toString('hex').toUpperCase()};`,
      },
    });
    const chunks: Buffer[] = [];
    let done = false;
    const onAbort = () => finish(Object.assign(new Error('durduruldu'), { name: 'AbortError' }));
    const finish = (err?: Error | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try { ws.close(); } catch { /* yok say */ }
      if (err) reject(err);
      else if (!chunks.length) reject(new Error('Edge sesi boş geldi'));
      else resolve(Buffer.concat(chunks));
    };
    const timer = setTimeout(() => finish(new Error('Edge sesi zaman aşımı')), timeoutMs);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort);
    ws.on('open', () => {
      ws.send(`X-Timestamp:${stamp()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n`
        + '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n');
      const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${fullVoice(voice)}'><prosody pitch='${pitch}' rate='${rate}' volume='+0%'>${xmlEsc(text)}</prosody></voice></speak>`;
      ws.send(`X-RequestId:${conn}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${stamp()}Z\r\nPath:ssml\r\n\r\n${ssml}`);
    });
    ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      if (isBinary) {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        if (buf.length < 2) return;
        const hl = buf.readUInt16BE(0);
        const head = buf.subarray(2, 2 + hl).toString();
        if (/Path:audio/.test(head)) chunks.push(buf.subarray(2 + hl));
      } else if (/Path:turn\.end/.test(String(data))) finish();
    });
    ws.on('unexpected-response', (_req, res) => {
      const err: EdgeError = new Error(`Microsoft sesi reddedildi (HTTP ${res.statusCode})`);
      err.status = res.statusCode;
      const d = Date.parse(String(res.headers.date ?? ''));
      if (Number.isFinite(d)) err.serverTime = d / 1000;
      finish(err);
    });
    ws.on('error', (err) => finish(err));
    ws.on('close', () => finish(chunks.length ? null : new Error('Edge bağlantısı kapandı')));
  });
}

/** Microsoft doğal sesi. 403 gelirse bilgisayarın saati Microsoft'unkine göre düzeltilip bir kez daha denenir. */
export async function edgeTts(text: string, o: FreeOpts = {}): Promise<Buffer> {
  try {
    return await edgeOnce(text, o);
  } catch (err) {
    const e = err as EdgeError;
    if (e.status === 403 && e.serverTime) {
      clockSkew += e.serverTime - (Date.now() / 1000 + clockSkew);
      return edgeOnce(text, o);
    }
    throw err;
  }
}

/** Google Çeviri sesi: en fazla ~180 karakterlik parçalar, MP3'ler art arda eklenir. */
export async function googleTts(text: string, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Buffer> {
  const parts: string[] = [];
  let rest = text;
  while (rest.length) {
    if (rest.length <= 180) { parts.push(rest); break; }
    let cut = Math.max(rest.lastIndexOf('. ', 180), rest.lastIndexOf(', ', 180), rest.lastIndexOf(' ', 180));
    if (cut < 40) cut = 180;
    parts.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  const out: Buffer[] = [];
  for (const p of parts) {
    const u = `${GOOGLE_TTS}?ie=UTF-8&tl=tr&client=tw-ob&q=${encodeURIComponent(p)}`;
    const signals = [AbortSignal.timeout(o.timeoutMs ?? 10_000), ...(o.signal ? [o.signal] : [])];
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://translate.google.com/' }, signal: AbortSignal.any(signals) });
    if (!r.ok) throw new Error(`Google sesi hatası (${r.status})`);
    out.push(Buffer.from(await r.arrayBuffer()));
  }
  return Buffer.concat(out);
}

let edgeDownUntil = 0;
let lastErr = '';
export const freeLastError = () => lastErr;
export const _resetFree = () => { edgeDownUntil = 0; lastErr = ''; clockSkew = 0; };

/** Sıra: Microsoft doğal sesi → Google. Microsoft hata verirse 5 dakika Google ile devam edilir. */
export async function freeSpeak(text: string, o: FreeOpts = {}): Promise<{ audio: Buffer; engine: 'edge' | 'google' }> {
  let firstErr: unknown;
  if (Date.now() > edgeDownUntil) {
    try {
      const audio = await edgeTts(text, o);
      lastErr = '';
      return { audio, engine: 'edge' };
    } catch (err) {
      if (o.signal?.aborted) throw err;
      firstErr = err;
      lastErr = (err as Error).message;
      edgeDownUntil = Date.now() + 5 * 60_000;
      console.error('Ücretsiz ses (Microsoft) başarısız:', lastErr);
    }
  }
  try {
    return { audio: await googleTts(text, { signal: o.signal }), engine: 'google' };
  } catch (err) {
    console.error('Ücretsiz ses (Google) başarısız:', (err as Error).message);
    throw firstErr ?? err;
  }
}
