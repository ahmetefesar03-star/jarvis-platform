import type { Env } from './env.js';
import { randomToken, safeEqual, sha256Hex } from './crypto.js';
import { allow } from './limits.js';
import { googleRoute } from './google.js';

export { Relay } from './relay.js';

/*
 * JARVIS proxy sunucusu
 * - API anahtarları yalnızca burada (Cloudflare gizli değişkenleri) durur; uygulamalar görmez.
 * - Uygulamalar önce eşleştirme koduyla cihaz jetonu alır; sonraki her istek bu jetonla yapılır.
 * - Konuşma içerikleri kaydedilmez/loglanmaz.
 */

const MAX_JSON = 1_000_000;      // 1 MB (ekran görüntüsü içeren görsel istekler için)
const MAX_AUDIO = 10_000_000;    // 10 MB
const MAX_TTS_CHARS = 2500;
const MAX_DEVICES = 20;

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const fail = (status: number, error: string) => json(status, { error });

interface Device { name: string; created: string }

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: cors ? 204 : 403, headers: cors ?? {} });
    let res: Response;
    try {
      res = await route(req, env);
    } catch (err) {
      console.error('beklenmeyen hata:', (err as Error)?.message); // içerik değil, yalnızca hata mesajı
      res = fail(500, 'Sunucuda beklenmeyen bir hata oldu.');
    }
    if (cors) for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname;
  if (p === '/health' && req.method === 'GET') {
    return json(200, { ok: true, chat: Boolean(env.ABACUS_KEY || env.GEMINI_KEY || env.GROQ_KEY), tts: Boolean(env.ELEVENLABS_KEY || (env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION)), stt: Boolean(env.GROQ_KEY || env.ELEVENLABS_KEY), google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) });
  }
  if (p === '/v1/devices' && req.method === 'POST') return pairDevice(req, env);
  // Google'ın tarayıcıyı geri yönlendirdiği adres: cihaz jetonu yok, tek kullanımlık "state" ile doğrulanır.
  if (p === '/v1/google/geri' && req.method === 'GET') {
    if (!allow('ggeri:' + (req.headers.get('CF-Connecting-IP') || 'yerel'), 10)) return fail(429, 'Çok fazla deneme.');
    return (await googleRoute(req, env, url, null))!;
  }

  const dev = await authenticate(req, env);
  if (!dev) return fail(401, 'Cihaz jetonu geçersiz. Uygulamayı sunucuyla yeniden eşleştirin.');
  if (!allow('dev:' + dev.hash, 90)) return fail(429, 'Çok fazla istek; bir dakika sonra tekrar deneyin.');

  if (p === '/v1/devices/self' && req.method === 'DELETE') {
    await env.DEVICES.delete('dev:' + dev.hash);
    await relayStub(env)?.fetch(new Request('https://relay/kapat', { headers: { 'x-jarvis-device': relayId(dev.hash) } })).catch(() => null);
    return json(200, { ok: true });
  }
  if (p === '/v1/relay' && req.method === 'GET') return relay(req, env, url, dev);
  if (p === '/v1/chat' && req.method === 'POST') return chat(req, env);
  if (p === '/v1/tts' && req.method === 'POST') return tts(req, env);
  if (p === '/v1/stt' && req.method === 'POST') return stt(req, env);
  const gr = await googleRoute(req, env, url, dev.hash);
  if (gr) return gr;
  return fail(404, 'Bulunamadı.');
}

function corsHeaders(req: Request, env: Env): Record<string, string> | null {
  const origin = req.headers.get('Origin');
  if (!origin) return {}; // yerel uygulamalar (mobil, masaüstü ana süreç) Origin göndermez
  const list = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.includes(origin)) return null;
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE', Vary: 'Origin' };
}

// ---------- Eşleştirme ----------
async function pairDevice(req: Request, env: Env): Promise<Response> {
  const ip = req.headers.get('CF-Connecting-IP') || 'yerel';
  if (!allow('pair:' + ip, 5)) return fail(429, 'Çok fazla eşleştirme denemesi; bir dakika bekleyin.');
  if (!env.PAIRING_CODE || env.PAIRING_CODE.length < 16) return fail(503, 'Sunucuda eşleştirme kodu ayarlı değil (en az 16 karakter).');
  const body = await readJson(req, 4096);
  if (!body) return fail(400, 'Geçersiz istek.');
  const code = typeof body.code === 'string' ? body.code : '';
  if (!(await safeEqual(code, env.PAIRING_CODE))) return fail(403, 'Eşleştirme kodu yanlış.');
  const name = (typeof body.name === 'string' ? body.name : 'cihaz').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'cihaz';
  const existing = await env.DEVICES.list({ prefix: 'dev:' });
  if (existing.keys.length >= MAX_DEVICES) return fail(409, `En fazla ${MAX_DEVICES} cihaz eşleştirilebilir.`);
  const token = randomToken();
  const dev: Device = { name, created: new Date().toISOString() };
  await env.DEVICES.put('dev:' + (await sha256Hex(token)), JSON.stringify(dev));
  return json(201, { token, name });
}

async function authenticate(req: Request, env: Env): Promise<{ hash: string; device: Device } | null> {
  const h = req.headers.get('Authorization') || '';
  // WebSocket istemcileri başlık ekleyemez: jeton alt protokolde gelir ("jarvis.v1, tok.<jeton>"), URL'de değil.
  const proto = (req.headers.get('Sec-WebSocket-Protocol') || '').split(',').map((x) => x.trim()).find((x) => x.startsWith('tok.'));
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(h) ?? (proto ? /^tok\.([A-Za-z0-9_-]{20,100})$/.exec(proto) : null);
  if (!m || !m[1]) return null;
  const hash = await sha256Hex(m[1]);
  const v = await env.DEVICES.get('dev:' + hash);
  if (!v) return null;
  try { return { hash, device: JSON.parse(v) as Device }; } catch { return null; }
}

async function readJson(req: Request, max: number): Promise<Record<string, unknown> | null> {
  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > max) return null;
  const text = await req.text();
  if (text.length > max) return null;
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

/** Whisper'a ipucu: Jarvis'e söylenen sık kelimeler ve uygulama adları doğru yazılsın. */
export const STT_PROMPT = "Jarvis, haritayı aç. WhatsApp'ı aç, YouTube'da video aç, Spotify'da şarkı çal. Takvimime ekle, mail gönder, hatırlat. TikTok, Instagram, Discord, Steam, Chrome, Google, Netflix, Valorant.";

// ---------- Sohbet ----------
const chatDownUntil = new Map<string, number>();
const goodModel = new Map<string, string>();
const badModelUntil = new Map<string, number>();
const noEffort = new Set<string>();
const REASONING: Record<string, string> = { gemini: 'low', groq: 'low' };
export function _resetChat() { chatDownUntil.clear(); goodModel.clear(); badModelUntil.clear(); noEffort.clear(); }
const ROLES = new Set(['system', 'user', 'assistant', 'tool']);

async function chat(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req, MAX_JSON);
  if (!body) return fail(413, 'İstek çok büyük ya da geçersiz.');
  const messages = body.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > 80) return fail(400, 'messages listesi geçersiz.');
  if (!messages.every((m) => m && typeof m === 'object' && ROLES.has((m as { role?: string }).role ?? ''))) return fail(400, 'Mesaj rolü geçersiz.');
  const tools = Array.isArray(body.tools) && body.tools.length <= 64 ? body.tools : undefined;
  const vision = body.purpose === 'gorsel';

  // Sıra: Abacus → Gemini → Groq. Model adı reddedilirse (404/400 "model") aynı sağlayıcıda sıradaki model denenir.
  const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => Boolean(x)))];
  const providers: { name: string; url: string; key?: string; models: string[] }[] = [
    { name: 'abacus', url: (env.ABACUS_URL || 'https://routellm.abacus.ai/v1') + '/chat/completions', key: env.ABACUS_KEY, models: uniq(vision ? [env.VISION_MODEL, 'gpt-4.1'] : [env.CHAT_MODEL, 'gpt-4.1', 'route-llm']) },
    { name: 'gemini', url: (env.GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta/openai') + '/chat/completions', key: env.GEMINI_KEY, models: uniq([env.GEMINI_MODEL, 'gemini-flash-latest', 'gemini-2.5-flash']) },
  ];
  if (!vision) providers.push({ name: 'groq', url: (env.GROQ_URL || 'https://api.groq.com/openai/v1') + '/chat/completions', key: env.GROQ_KEY, models: uniq([env.GROQ_MODEL, 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile']) });

  // Hız: bozuk sağlayıcı 10 dk hiç denenmez (her soruda boşuna beklemesin); çalışan model önce denenir, olmayan model atlanır.
  const now = Date.now();
  const order = [...providers.filter((p) => !(chatDownUntil.get(p.name)! > now)), ...providers.filter((p) => chatDownUntil.get(p.name)! > now)];
  const problems: string[] = [];
  let quota = false, anyKey = false;
  for (const p of order) {
    if (!p.key) continue;
    anyKey = true;
    const good = goodModel.get(p.name);
    const models = uniq([good && p.models.includes(good) ? good : undefined, ...p.models.filter((m) => !(badModelUntil.get(`${p.name}:${m}`)! > now))]);
    for (const model of models) {
      // Düşünen modellerde (Gemini, gpt-oss) uzun "düşünme" ilk sesi geciktirir: kısa düşünme iste. Desteklenmezse onsuz denenir.
      let effort = REASONING[p.name] && (p.name !== 'groq' || model.startsWith('openai/')) && !noEffort.has(`${p.name}:${model}`) ? REASONING[p.name] : undefined;
      let up: Response | null = null;
      for (;;) {
        up = await fetch(p.url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({ model, messages, tools, stream: true, temperature: 0.6, ...(effort ? { reasoning_effort: effort } : {}) }),
        }).catch(() => null);
        if (effort && up && (up.status === 400 || up.status === 422)) {
          const d = await up.clone().text().catch(() => '');
          if (/reasoning|thinking/i.test(d)) { noEffort.add(`${p.name}:${model}`); effort = undefined; continue; }
        }
        break;
      }
      if (up && up.ok && up.body) {
        goodModel.set(p.name, model);
        chatDownUntil.delete(p.name);
        return new Response(up.body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Jarvis-Provider': p.name } });
      }
      const st = up ? up.status : 0;
      const detail = up ? (await up.text().catch(() => '')).slice(0, 300) : '';
      console.error(`sohbet ${p.name} ${model}: ${st} ${detail.replace(/[^\x20-\x7E]/g, ' ')}`); // sağlayıcının hata metni; konuşma içeriği değil
      const modelProblem = st === 404 || ((st === 400 || st === 422) && /model/i.test(detail));
      if (modelProblem) { badModelUntil.set(`${p.name}:${model}`, now + 60 * 60_000); problems.push(`${p.name}: "${model}" modeli yok`); continue; }
      if (st === 401 || st === 403) problems.push(`${p.name}: anahtar geçersiz (${st})`);
      else if (st === 429 || st === 402 || /quota|credit|exceeded/i.test(detail)) { quota = true; problems.push(`${p.name}: kota/kredi doldu`); }
      else if (st === 400) return fail(400, `${p.name} isteği reddetti (400).`); // isteğin kendisi hatalı: başka sağlayıcı da reddeder
      else problems.push(`${p.name}: ${st ? `hata ${st}` : 'ulaşılamadı'}`);
      chatDownUntil.set(p.name, now + 10 * 60_000);
      break; // bu sağlayıcıdaki diğer modelleri denemenin anlamı yok
    }
  }
  if (!anyKey) return fail(503, 'Sunucuda yapay zekâ anahtarı ayarlı değil.');
  return fail(quota && problems.every((x) => /kota/.test(x)) ? 429 : 502, `Yapay zekâya ulaşılamadı. ${problems.join('; ')}.`);
}

// ---------- Ses: metinden sese ----------
// Sıra: istenen kaynak (ElevenLabs ya da Azure "Ahmet"), olmazsa diğeri. ElevenLabs kredisi bitince bir süre doğrudan Azure'a gidilir.
let xiOutUntil = 0;
export function _resetTts() { xiOutUntil = 0; }

async function tts(req: Request, env: Env): Promise<Response> {
  const hasXi = Boolean(env.ELEVENLABS_KEY), hasAz = Boolean(env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION);
  if (!hasXi && !hasAz) return fail(503, 'Sunucuda seslendirme anahtarı ayarlı değil (ElevenLabs ya da Azure).');
  const body = await readJson(req, 16_000);
  if (!body) return fail(400, 'Geçersiz istek.');
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return fail(400, 'Metin boş.');
  if (text.length > MAX_TTS_CHARS) return fail(413, `Metin en fazla ${MAX_TTS_CHARS} karakter olabilir.`);
  const voice = typeof body.voiceId === 'string' && /^[A-Za-z0-9]{10,40}$/.test(body.voiceId) ? body.voiceId : 'tILIOdKERNNbBHVEXk7I';
  const order: ('xi' | 'az')[] = body.provider === 'azure' ? ['az', 'xi'] : ['xi', 'az'];
  let err = { status: 502, msg: 'Seslendirme yapılamadı.' };
  for (const p of order) {
    if (p === 'xi') {
      if (!hasXi || (Date.now() < xiOutUntil && hasAz)) continue;
      const r = await elevenTts(env, text, voice);
      if (r.ok) return r.res;
      if (r.quota) xiOutUntil = Date.now() + 15 * 60_000;
      err = r.quota ? { status: 429, msg: 'ElevenLabs kredisi bitti (aylık kota); seslendirme yapılamıyor.' } : { status: 502, msg: r.msg };
    } else {
      if (!hasAz) continue;
      const r = await azureTts(env, text);
      if (r.ok) return r.res;
      err = { status: r.quota ? 429 : 502, msg: r.msg };
    }
  }
  return fail(err.status, err.msg);
}

type TtsTry = { ok: true; res: Response } | { ok: false; quota: boolean; msg: string };
const audioRes = (body: ReadableStream | null, provider: string) =>
  new Response(body, { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Jarvis-Voice': provider } });

async function elevenTts(env: Env, text: string, voice: string): Promise<TtsTry> {
  const base = env.ELEVENLABS_URL || 'https://api.elevenlabs.io';
  const up = await fetch(`${base}/v1/text-to-speech/${voice}/stream?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': env.ELEVENLABS_KEY!, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: env.TTS_MODEL || 'eleven_flash_v2_5' }),
  }).catch(() => null);
  if (!up) return { ok: false, quota: false, msg: 'ElevenLabs sunucusuna ulaşılamadı.' };
  if (up.ok && up.body) return { ok: true, res: audioRes(up.body, 'elevenlabs') };
  const t = await up.text().catch(() => '');
  const quota = up.status === 429 || /quota|credits/i.test(t);
  return { ok: false, quota, msg: `ElevenLabs hata verdi (${up.status}).` };
}

const xmlEsc = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

/** Azure Speech (ücretsiz katman: ayda 500.000 karakter). Varsayılan ses: tr-TR-AhmetNeural (erkek). */
async function azureTts(env: Env, text: string): Promise<TtsTry> {
  const region = env.AZURE_SPEECH_REGION!.toLowerCase().replace(/[^a-z0-9]/g, ''); // "West Europe" → "westeurope"
  if (!/^[a-z0-9]{3,30}$/.test(region)) {
    const n = env.AZURE_SPEECH_REGION!.trim().length;
    return { ok: false, quota: false, msg: n > 30 ? `AZURE_SPEECH_REGION'a bölge adı yerine uzun bir değer (${n} karakter, büyük ihtimalle anahtar) girilmiş. Bölgeye yalnızca westeurope yazın.` : 'AZURE_SPEECH_REGION geçersiz; westeurope yazın.' };
  }
  const voice = env.AZURE_VOICE && /^[a-z]{2}-[A-Z]{2}-[A-Za-z0-9]+Neural$/.test(env.AZURE_VOICE) ? env.AZURE_VOICE : 'tr-TR-AhmetNeural';
  const ssml = `<speak version="1.0" xml:lang="${voice.slice(0, 5)}"><voice name="${voice}">${xmlEsc(text)}</voice></speak>`;
  const url = env.AZURE_TTS_URL || `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const up = await fetch(url, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY!, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3', 'User-Agent': 'jarvis-proxy' },
    body: ssml,
  }).catch(() => null);
  if (!up) return { ok: false, quota: false, msg: 'Azure ses sunucusuna ulaşılamadı.' };
  if (up.ok && up.body) return { ok: true, res: audioRes(up.body, 'azure') };
  console.error(`Azure TTS: ${up.status}`);
  if (up.status === 401 || up.status === 403) return { ok: false, quota: false, msg: 'Azure ses anahtarı ya da bölgesi yanlış (AZURE_SPEECH_KEY / AZURE_SPEECH_REGION).' };
  if (up.status === 429) return { ok: false, quota: true, msg: 'Azure ücretsiz ses kotası doldu.' };
  return { ok: false, quota: false, msg: `Azure ses hata verdi (${up.status}).` };
}

// ---------- Ses: konuşmadan metne ----------
/*
 * Whisper sessizlik ya da gürültüde eğitim verisindeki video altyazılarını "duyar"
 * ("İzlediğiniz için teşekkür ederim", "Altyazı M.K." …). Bunlar konuşma sayılmaz.
 */
const HALLUCINATIONS = [
  /^izlediğiniz için teşekkür(ler| ederim)/, /^altyaz[ıi]/, /^abone ol/, /^kanal[ıi]ma abone/, /^bir sonraki videoda/, /^videoyu beğen/,
  /^beğenmeyi ve abone/, /^hoşça kalın$/, /^thanks? (you )?for watching/, /^subtitles? by/, /^amara\.org/,
];
export function dropHallucination(text: string): string {
  const t = text.trim();
  const n = t.toLocaleLowerCase('tr-TR').replace(/[.!?…,\s]+$/g, '').trim();
  if (HALLUCINATIONS.some((re) => re.test(n))) return '';
  // Sessizlikte Whisper bazen ipucu metnini aynen geri yazar
  const words = n.split(/\s+/).filter(Boolean);
  if (words.length >= 6 && STT_PROMPT.toLocaleLowerCase('tr-TR').includes(words.slice(0, 6).join(' '))) return '';
  return t;
}

async function stt(req: Request, env: Env): Promise<Response> {
  const type = (req.headers.get('Content-Type') || '').split(';')[0]?.trim() || '';
  if (!/^audio\/(webm|ogg|wav|x-wav|mpeg|mp4|m4a|x-m4a|aac|3gpp)$/.test(type)) return fail(415, 'Ses biçimi desteklenmiyor.');
  if (Number(req.headers.get('Content-Length') || 0) > MAX_AUDIO) return fail(413, 'Ses kaydı çok büyük.');
  const audio = await req.arrayBuffer();
  if (!audio.byteLength) return fail(400, 'Ses kaydı boş.');
  if (audio.byteLength > MAX_AUDIO) return fail(413, 'Ses kaydı çok büyük.');
  const ext = type.split('/')[1]?.replace('x-', '').replace('mpeg', 'mp3') || 'webm';
  const file = new File([audio], `ses.${ext}`, { type });

  if (env.GROQ_KEY) {
    // En doğru model önce (large-v3), olmazsa hızlı olanı. İpucu metni sık kelimelerin doğru yazılmasını sağlar (eski JARVIS'teki gibi).
    for (const model of [...new Set([env.STT_MODEL || 'whisper-large-v3', 'whisper-large-v3-turbo'])]) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('model', model);
      fd.append('language', 'tr');
      fd.append('temperature', '0');
      fd.append('prompt', STT_PROMPT);
      fd.append('response_format', 'json');
      const up = await fetch((env.GROQ_URL || 'https://api.groq.com/openai/v1') + '/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${env.GROQ_KEY}` }, body: fd }).catch(() => null);
      if (up && up.ok) {
        const j = (await up.json().catch(() => ({}))) as { text?: string };
        return json(200, { text: dropHallucination(String(j.text ?? '')), provider: 'groq' });
      }
      const st = up ? up.status : 0;
      const detail = up ? (await up.text().catch(() => '')).slice(0, 200) : '';
      console.error(`STT groq ${model}: ${st} ${detail.replace(/[^\x20-\x7E]/g, ' ')}`);
      if (!(st === 404 || ((st === 400 || st === 422) && /model/i.test(detail)))) break;
    }
  }
  if (env.ELEVENLABS_KEY) {
    // Model adı değişebilir: önce ayarlanan (STT_XI_MODEL), sonra bilinen adlar denenir.
    const models = [...new Set([env.STT_XI_MODEL, 'scribe_v1', 'scribe_v2'].filter((m): m is string => Boolean(m)))];
    let lastStatus = 0;
    for (const model of models) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('model_id', model);
      fd.append('language_code', 'tur');
      const up = await fetch((env.ELEVENLABS_URL || 'https://api.elevenlabs.io') + '/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': env.ELEVENLABS_KEY }, body: fd }).catch(() => null);
      if (up && up.ok) {
        const j = (await up.json().catch(() => ({}))) as { text?: string };
        return json(200, { text: dropHallucination(String(j.text ?? '')), provider: 'elevenlabs' });
      }
      lastStatus = up ? up.status : 0;
      const detail = up ? (await up.text().catch(() => '')).slice(0, 300) : '';
      console.error(`ElevenLabs STT ${model}: ${lastStatus} ${detail.replace(/[^\x20-\x7E]/g, ' ')}`); // ses/metin değil, yalnızca hata
      if (lastStatus === 429 || /quota|credits/i.test(detail)) return fail(429, 'ElevenLabs kredisi bitti (aylık kota). Konuşma tanıma için ücretsiz Groq anahtarı ekleyin ya da ElevenLabs planını yükseltin.');
      if (lastStatus === 401 || lastStatus === 403) {
        return fail(502, /permission|missing_permissions|speech_to_text/i.test(detail)
          ? 'ElevenLabs anahtarında "Speech to Text" izni kapalı. ElevenLabs → API Keys → anahtarı düzenleyip bu izni açın.'
          : `ElevenLabs anahtarı reddedildi (${lastStatus}). Anahtarı ve izinlerini kontrol edin.`);
      }
      if (!(lastStatus === 400 || lastStatus === 404 || lastStatus === 422)) break; // model sorunu değilse diğer modeli denemenin anlamı yok
    }
    return fail(502, `Konuşma tanınamadı: ElevenLabs hata verdi (${lastStatus || 'bağlantı yok'}).`);
  }
  return fail(env.GROQ_KEY || env.ELEVENLABS_KEY ? 502 : 503, env.GROQ_KEY || env.ELEVENLABS_KEY ? 'Konuşma tanınamadı (sağlayıcı hata verdi).' : 'Sunucuda konuşma tanıma anahtarı ayarlı değil.');
}

// ---------- Telefon ↔ bilgisayar rölesi ----------
const relayId = (hash: string) => hash.slice(0, 24);
const relayStub = (env: Env) => (env.RELAY ? env.RELAY.get(env.RELAY.idFromName('sahip')) : null);

async function relay(req: Request, env: Env, url: URL, dev: { hash: string; device: Device }): Promise<Response> {
  const stub = relayStub(env);
  if (!stub) return fail(503, 'Röle bu sunucuda kurulu değil (wrangler.toml → durable_objects).');
  if (req.headers.get('Upgrade') !== 'websocket') return fail(426, 'WebSocket bağlantısı bekleniyor.');
  const role = url.searchParams.get('role') === 'pc' ? 'pc' : 'telefon';
  const headers = new Headers({ Upgrade: 'websocket', 'x-jarvis-device': relayId(dev.hash), 'x-jarvis-role': role, 'x-jarvis-name': encodeURIComponent(dev.device.name).slice(0, 120) });
  for (const k of ['Sec-WebSocket-Key', 'Sec-WebSocket-Version', 'Sec-WebSocket-Extensions']) { const v = req.headers.get(k); if (v) headers.set(k, v); }
  return stub.fetch(new Request('https://relay/ws', { headers }));
}
