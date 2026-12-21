import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { _resetLimits } from '../src/limits.js';
import { _resetChat, _resetTts, dropHallucination, STT_PROMPT } from '../src/index.js';
import type { Env, KV } from '../src/env.js';
import { ProxyClient, readSse } from '../../../packages/core/src/index.js';

const memKV = (): KV & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); },
    list: async ({ prefix = '' } = {}) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }) };
};
const CODE = 'deneme-esleme-kodu-1234';
let env: Env;
let upstream: { url: string; init: RequestInit }[];
let respond: (url: string, init: RequestInit) => Response | Promise<Response>;
const realFetch = globalThis.fetch;

beforeEach(() => {
  _resetLimits();
  _resetTts();
  _resetChat();
  env = { DEVICES: memKV(), PAIRING_CODE: CODE, ABACUS_KEY: 'test-abacus', GROQ_KEY: 'test-groq', ELEVENLABS_KEY: 'test-xi' };
  upstream = [];
  respond = () => new Response('yok', { status: 500 });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    upstream.push({ url, init });
    return respond(url, init);
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

const call = (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const { json, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (json !== undefined) headers.set('Content-Type', 'application/json');
  return worker.fetch(new Request('https://proxy.test' + path, { ...rest, headers, body: json !== undefined ? JSON.stringify(json) : rest.body ?? null }), env);
};
const pair = async () => (await (await call('/v1/devices', { method: 'POST', json: { code: CODE, name: 'Efe PC' } })).json()).token as string;
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const sseBody = (text: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });

describe('eşleştirme ve kimlik', () => {
  it('doğru kodla jeton verir, jetonun kendisini değil özetini saklar', async () => {
    const t = await pair();
    expect(t).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    const keys = [...(env.DEVICES as any).m.keys()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain(t);
    expect(JSON.stringify([...(env.DEVICES as any).m.values()])).not.toContain(t);
  });
  it('yanlış kodu reddeder ve denemeleri sınırlar', async () => {
    const r = await call('/v1/devices', { method: 'POST', json: { code: 'yanlis-kod-yanlis-kod', name: 'x' } });
    expect(r.status).toBe(403);
    for (let i = 0; i < 5; i++) await call('/v1/devices', { method: 'POST', json: { code: 'x', name: 'x' } });
    expect((await call('/v1/devices', { method: 'POST', json: { code: CODE, name: 'x' } })).status).toBe(429);
  });
  it('kısa ya da eksik eşleştirme kodunda eşleştirmeyi kapatır', async () => {
    env.PAIRING_CODE = 'kisa';
    expect((await call('/v1/devices', { method: 'POST', json: { code: 'kisa', name: 'x' } })).status).toBe(503);
  });
  it('jetonsuz ya da geçersiz jetonla istek reddedilir; iptal edilen jeton çalışmaz', async () => {
    expect((await call('/v1/chat', { method: 'POST', json: { messages: [{ role: 'user', content: 'a' }] } })).status).toBe(401);
    expect((await call('/v1/chat', { method: 'POST', headers: auth('A'.repeat(43)), json: {} })).status).toBe(401);
    const t = await pair();
    expect((await call('/v1/devices/self', { method: 'DELETE', headers: auth(t) })).status).toBe(200);
    expect((await call('/v1/tts', { method: 'POST', headers: auth(t), json: { text: 'a' } })).status).toBe(401);
  });
  it('/health anahtar göstermez', async () => {
    const t = await (await call('/health')).text();
    expect(t).not.toMatch(/test-abacus|test-groq|test-xi/);
    expect(JSON.parse(t)).toEqual({ ok: true, chat: true, tts: true, stt: true, google: false });
  });
});

describe('sohbet', () => {
  it('Abacus\'a anahtarla gider, akışı olduğu gibi döndürür', async () => {
    respond = (url) => (url.includes('routellm') ? sseBody('Merhaba efendim') : new Response('', { status: 500 }));
    const t = await pair();
    const r = await call('/v1/chat', { method: 'POST', headers: auth(t), json: { messages: [{ role: 'user', content: 'selam' }], tools: [] } });
    expect(r.status).toBe(200);
    expect(r.headers.get('X-Jarvis-Provider')).toBe('abacus');
    expect((await readSse(r.body!)).text).toBe('Merhaba efendim');
    const up = upstream.find((u) => u.url.includes('routellm'))!;
    expect((up.init.headers as Record<string, string>).Authorization).toBe('Bearer test-abacus');
    expect(JSON.parse(String(up.init.body))).toMatchObject({ model: 'gpt-4.1', stream: true });
  });
  it('Abacus kredisi bitince Groq\'a geçer', async () => {
    respond = (url) => (url.includes('routellm') ? new Response('{"error":"Insufficient credits"}', { status: 402 }) : sseBody('Groq cevabı'));
    const t = await pair();
    const r = await call('/v1/chat', { method: 'POST', headers: auth(t), json: { messages: [{ role: 'user', content: 'selam' }] } });
    expect(r.headers.get('X-Jarvis-Provider')).toBe('groq');
    expect((await readSse(r.body!)).text).toBe('Groq cevabı');
  });
  it('Abacus anahtarı reddedilirse Gemini\'ye geçer; model adı yoksa sıradaki modeli dener', async () => {
    env.GEMINI_KEY = 'gem-test';
    const models: string[] = [];
    respond = (url, init) => {
      const m = JSON.parse(String(init.body)).model; models.push(`${new URL(url).hostname}:${m}`);
      if (url.includes('abacus')) return new Response('{"error":"bad key"}', { status: 401 });
      if (m === 'gemini-flash-latest') return new Response('{"error":{"message":"model not found"}}', { status: 404 });
      return sseBody('Tamam');
    };
    const t = await pair();
    const r = await call('/v1/chat', { method: 'POST', headers: auth(t), json: { messages: [{ role: 'user', content: 'selam' }] } });
    expect(r.headers.get('X-Jarvis-Provider')).toBe('gemini');
    expect(models).toEqual(['routellm.abacus.ai:gpt-4.1', 'generativelanguage.googleapis.com:gemini-flash-latest', 'generativelanguage.googleapis.com:gemini-2.5-flash']);
    expect((upstream.at(-1)!.init.headers as Record<string, string>).Authorization).toBe('Bearer gem-test');
  });
  it('bozuk sağlayıcıyı ve olmayan modeli bir sonraki soruda hiç denemez; Gemini\'ye kısa düşünme ister', async () => {
    env.GEMINI_KEY = 'gem-test';
    const seen: string[] = [];
    respond = (url, init) => {
      const b = JSON.parse(String(init.body)); seen.push(`${new URL(url).hostname.split('.')[0]}:${b.model}:${b.reasoning_effort ?? '-'}`);
      if (url.includes('abacus')) return new Response('{"error":"Insufficient credits"}', { status: 402 });
      if (b.model === 'gemini-flash-latest') return new Response('{"error":{"message":"model not found"}}', { status: 404 });
      return sseBody('Tamam');
    };
    const t = await pair();
    const ask = () => call('/v1/chat', { method: 'POST', headers: auth(t), json: { messages: [{ role: 'user', content: 'selam' }] } });
    expect((await ask()).headers.get('X-Jarvis-Provider')).toBe('gemini');
    seen.length = 0;
    expect((await ask()).headers.get('X-Jarvis-Provider')).toBe('gemini');
    expect(seen).toEqual(['generativelanguage:gemini-2.5-flash:low']);
  });
  it('düşünme ayarı desteklenmezse onsuz yeniden dener', async () => {
    env.ABACUS_KEY = undefined; env.GEMINI_KEY = 'gem-test';
    const efforts: unknown[] = [];
    respond = (_u, init) => {
      const b = JSON.parse(String(init.body)); efforts.push(b.reasoning_effort);
      return b.reasoning_effort ? new Response('{"error":{"message":"Invalid reasoning_effort"}}', { status: 400 }) : sseBody('Tamam');
    };
    const t = await pair();
    const r = await call('/v1/chat', { method: 'POST', headers: auth(t), json: { messages: [{ role: 'user', content: 'a' }] } });
    expect(r.status).toBe(200);
    expect(efforts).toEqual(['low', undefined]);
  });
  it('hepsi başarısızsa her sağlayıcının nedenini söyler', async () => {
    respond = (url) => (url.includes('abacus') ? new Response('', { status: 401 }) : new Response('{"error":"model_not_found"}', { status: 404 }));
    const t = await pair();
    const r = await call('/v1/chat', { method: 'POST', headers: auth(t), json: { messages: [{ role: 'user', content: 'a' }] } });
    expect(r.status).toBe(502);
    expect((await r.json()).error).toBe('Yapay zekâya ulaşılamadı. abacus: anahtar geçersiz (401); groq: "openai/gpt-oss-120b" modeli yok; groq: "llama-3.3-70b-versatile" modeli yok.');
  });
  it('hepsi sınırdaysa 429 döner; geçersiz istekleri dışarı göndermez', async () => {
    respond = () => new Response('', { status: 429 });
    const t = await pair();
    expect((await call('/v1/chat', { method: 'POST', headers: auth(t), json: { messages: [{ role: 'user', content: 'a' }] } })).status).toBe(429);
    const before = upstream.length;
    expect((await call('/v1/chat', { method: 'POST', headers: auth(t), json: { messages: [{ role: 'hacker', content: 'a' }] } })).status).toBe(400);
    expect((await call('/v1/chat', { method: 'POST', headers: auth(t), json: { messages: [] } })).status).toBe(400);
    expect(upstream.length).toBe(before);
  });
});

describe('ses', () => {
  it('Whisper\'ın sessizlikte uydurduğu altyazı cümleleri konuşma sayılmaz', () => {
    expect(dropHallucination(' İzlediğiniz için teşekkür ederim. ')).toBe('');
    expect(dropHallucination('Altyazı M.K.')).toBe('');
    expect(dropHallucination('Teşekkürler.')).toBe('Teşekkürler.');
    expect(dropHallucination('Yarın hava nasıl olacak?')).toBe('Yarın hava nasıl olacak?');
  });
  it('Azure bölgesi "West Europe" yazılsa da çalışır', async () => {
    env.AZURE_SPEECH_KEY = 'az'; env.AZURE_SPEECH_REGION = ' West Europe '; delete env.ELEVENLABS_KEY;
    respond = () => new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } });
    const t = await pair();
    expect((await call('/v1/tts', { method: 'POST', headers: auth(t), json: { text: 'a' } })).status).toBe(200);
    expect(upstream.at(-1)!.url).toBe('https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1');
  });
  it('TTS ElevenLabs\'e anahtarla gider ve mp3 akışı döner', async () => {
    respond = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg' } });
    const t = await pair();
    const r = await call('/v1/tts', { method: 'POST', headers: auth(t), json: { text: 'Merhaba', voiceId: 'tILIOdKERNNbBHVEXk7I' } });
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toBe('audio/mpeg');
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect((upstream[0]!.init.headers as Record<string, string>)['xi-api-key']).toBe('test-xi');
    expect((await call('/v1/tts', { method: 'POST', headers: auth(t), json: { text: 'a'.repeat(3000) } })).status).toBe(413);
  });
  it('TTS: ElevenLabs kredisi bitince Azure "Ahmet" sesine geçer, sonra bir süre doğrudan Azure\'a gider', async () => {
    env.AZURE_SPEECH_KEY = 'az-test'; env.AZURE_SPEECH_REGION = 'westeurope';
    respond = (url) => (url.includes('elevenlabs') ? Response.json({ detail: { code: 'quota_exceeded' } }, { status: 401 }) : new Response(new Uint8Array([9, 9]), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const t = await pair();
    const say = (json: unknown) => call('/v1/tts', { method: 'POST', headers: auth(t), json });
    const r = await say({ text: 'Merhaba <efendim> & hoş geldiniz' });
    expect(r.status).toBe(200);
    expect(r.headers.get('X-Jarvis-Voice')).toBe('azure');
    const az = upstream.find((u) => u.url.includes('tts.speech.microsoft.com'))!;
    expect(az.url).toBe('https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1');
    expect(az.init.body).toBe('<speak version="1.0" xml:lang="tr-TR"><voice name="tr-TR-AhmetNeural">Merhaba &lt;efendim&gt; &amp; hoş geldiniz</voice></speak>');
    expect((az.init.headers as Record<string, string>)['Ocp-Apim-Subscription-Key']).toBe('az-test');
    upstream = [];
    await say({ text: 'ikinci' });
    expect(upstream.map((u) => new URL(u.url).hostname)).toEqual(['westeurope.tts.speech.microsoft.com']);
  });
  it('TTS: "Ahmet" seçiliyse önce Azure; Azure yoksa ElevenLabs; ikisi de yoksa anlaşılır hata', async () => {
    env.AZURE_SPEECH_KEY = 'az-test'; env.AZURE_SPEECH_REGION = 'westeurope';
    respond = () => new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } });
    const t = await pair();
    const r = await call('/v1/tts', { method: 'POST', headers: auth(t), json: { text: 'a', provider: 'azure' } });
    expect(r.headers.get('X-Jarvis-Voice')).toBe('azure');
    expect(upstream).toHaveLength(1);
    delete env.AZURE_SPEECH_KEY;
    expect((await call('/v1/tts', { method: 'POST', headers: auth(t), json: { text: 'a', provider: 'azure' } })).headers.get('X-Jarvis-Voice')).toBe('elevenlabs');
    delete env.ELEVENLABS_KEY;
    const e = await call('/v1/tts', { method: 'POST', headers: auth(t), json: { text: 'a' } });
    expect(e.status).toBe(503);
  });
  it('TTS: Azure anahtarı yanlışsa ne yapılacağını söyler', async () => {
    env.AZURE_SPEECH_KEY = 'yanlis'; env.AZURE_SPEECH_REGION = 'westeurope'; delete env.ELEVENLABS_KEY;
    respond = () => new Response('', { status: 401 });
    const t = await pair();
    expect((await (await call('/v1/tts', { method: 'POST', headers: auth(t), json: { text: 'a' } })).json()).error).toMatch(/AZURE_SPEECH_KEY/);
  });
  it('STT: en doğru Whisper modeli ve kelime ipucuyla gider; model yoksa hızlı modele geçer', async () => {
    const sent: { model: unknown; prompt: unknown; temperature: unknown }[] = [];
    respond = (_u, init) => {
      const fd = init.body as FormData;
      sent.push({ model: fd.get('model'), prompt: fd.get('prompt'), temperature: fd.get('temperature') });
      return fd.get('model') === 'whisper-large-v3' ? new Response('{"error":{"message":"model decommissioned"}}', { status: 400 }) : Response.json({ text: 'Jarvis, Spotify\'da şarkı çal.' });
    };
    const t = await pair();
    const r = await call('/v1/stt', { method: 'POST', headers: { ...auth(t), 'Content-Type': 'audio/webm' }, body: new Uint8Array([1, 2, 3]) });
    expect(await r.json()).toEqual({ text: 'Jarvis, Spotify\'da şarkı çal.', provider: 'groq' });
    expect(sent.map((x) => x.model)).toEqual(['whisper-large-v3', 'whisper-large-v3-turbo']);
    expect(sent[0]).toMatchObject({ prompt: STT_PROMPT, temperature: '0' });
  });
  it('STT: sessizlikte ipucu metninin aynen geri gelmesini atar', () => {
    expect(dropHallucination(STT_PROMPT.slice(0, 60))).toBe('');
    expect(dropHallucination('Jarvis, haritayı aç')).toBe('Jarvis, haritayı aç');
  });
  it('STT Groq\'a gider, olmazsa ElevenLabs\'e', async () => {
    respond = (url) => (url.includes('groq') ? new Response('', { status: 429 }) : Response.json({ text: ' merhaba jarvis ' }));
    const t = await pair();
    const r = await call('/v1/stt', { method: 'POST', headers: { ...auth(t), 'Content-Type': 'audio/webm' }, body: new Uint8Array([1, 2, 3]) });
    expect(await r.json()).toEqual({ text: 'merhaba jarvis', provider: 'elevenlabs' });
    expect((await call('/v1/stt', { method: 'POST', headers: { ...auth(t), 'Content-Type': 'text/html' }, body: 'x' })).status).toBe(415);
  });
  it('STT: ElevenLabs model adı reddedilirse diğer modeli dener; izin yoksa ne yapılacağını söyler', async () => {
    delete env.GROQ_KEY;
    const t = await pair();
    const stt = () => call('/v1/stt', { method: 'POST', headers: { ...auth(t), 'Content-Type': 'audio/webm' }, body: new Uint8Array([1, 2, 3]) });
    const models: string[] = [];
    respond = (_u, init) => { const m = String((init.body as FormData).get('model_id')); models.push(m); return m === 'scribe_v2' ? Response.json({ text: 'tamam' }) : Response.json({ detail: { status: 'invalid_model' } }, { status: 422 }); };
    expect(await (await stt()).json()).toEqual({ text: 'tamam', provider: 'elevenlabs' });
    expect(models).toEqual(['scribe_v1', 'scribe_v2']);
    respond = () => Response.json({ detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission speech_to_text' } }, { status: 401 });
    const r = await stt();
    expect(r.status).toBe(502);
    expect((await r.json()).error).toMatch(/Speech to Text" izni kapalı/);
    respond = () => Response.json({ detail: { code: 'quota_exceeded', message: 'This request exceeds your quota of 10000.' } }, { status: 401 });
    expect((await (await stt()).json()).error).toMatch(/kredisi bitti/);
    respond = () => new Response('server', { status: 500 });
    expect((await (await stt()).json()).error).toBe('Konuşma tanınamadı: ElevenLabs hata verdi (500).');
  });
});

describe('CORS', () => {
  it('izinsiz web sitelerinden gelen istekleri tarayıcıda engeller', async () => {
    expect((await call('/health', { method: 'OPTIONS', headers: { Origin: 'https://kotu-site.com' } })).status).toBe(403);
    env.ALLOWED_ORIGINS = 'https://jarvis.ornek.com';
    const r = await call('/health', { headers: { Origin: 'https://jarvis.ornek.com' } });
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe('https://jarvis.ornek.com');
  });
});

describe('çekirdek istemci + sunucu birlikte', () => {
  it('ProxyClient eşleşir, sohbet eder, ses alır', async () => {
    respond = (url) => (url.includes('routellm') ? sseBody('Tamam') : new Response(new Uint8Array([9]), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const viaWorker = (async (input: RequestInfo | URL, init?: RequestInit) => worker.fetch(new Request(String(input), init), env)) as typeof fetch;
    const token = await ProxyClient.pair('https://proxy.test', CODE, 'Telefon', viaWorker);
    const pc = new ProxyClient({ baseUrl: 'https://proxy.test/', token: () => token, fetch: viaWorker });
    const parts: string[] = [];
    expect((await pc.chat({ messages: [{ role: 'user', content: 'a' }] }, (d) => parts.push(d))).text).toBe('Tamam');
    expect(parts).toEqual(['Tamam']);
    expect((await pc.tts('merhaba', 'tILIOdKERNNbBHVEXk7I')).status).toBe(200);
    const bad = new ProxyClient({ baseUrl: 'https://proxy.test', token: () => null, fetch: viaWorker });
    await expect(bad.chat({ messages: [{ role: 'user', content: 'a' }] })).rejects.toMatchObject({ kind: 'auth' });
  });
});
