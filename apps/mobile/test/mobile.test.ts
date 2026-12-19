import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS, type Host } from '@jarvis/core';
import { createRegistry } from '@jarvis/skills';
import { MicEngine, toMonoFloat } from '../src/mic';
import { Speaker } from '../src/speaker';
import { validProxyUrl } from '../src/url';
// @ts-expect-error: .mjs betiği, türsüz
import { render, OUT } from '../scripts/gen-orb.mjs';

const SR = 16000;
const silence = (ms: number) => new Float32Array(Math.round((SR * ms) / 1000));
function tone(ms: number, amp = 0.2) {
  const a = silence(ms);
  for (let i = 0; i < a.length; i++) a[i] = amp * Math.sin((2 * Math.PI * 220 * i) / SR);
  return a;
}
function clap() {
  const a = silence(30);
  for (let i = 0; i < a.length; i++) a[i] = (Math.random() * 2 - 1) * 0.9 * Math.exp(-i / 120);
  return a;
}
function feed(m: MicEngine, pcm: Float32Array, block = 1024) {
  for (let i = 0; i < pcm.length; i += block) m.feed(pcm.slice(i, i + block), SR);
}

describe('mobil mikrofon motoru', () => {
  it('çift alkışı yalnızca alkış açıkken duyar', () => {
    const m = new MicEngine();
    let n = 0;
    m.onDoubleClap = () => { n++; };
    const seq = () => { feed(m, silence(600)); feed(m, clap()); feed(m, silence(250)); feed(m, clap()); feed(m, silence(900)); };
    seq();
    expect(n).toBe(0);
    m.setClap(true, 5);
    seq();
    expect(n).toBe(1);
  });

  it('konuşmayı kaydeder, sessizlikte bitirir ve WAV verir', async () => {
    const m = new MicEngine();
    feed(m, silence(400));
    const p = m.record(new AbortController().signal, { silenceMs: 600 });
    feed(m, tone(800));
    feed(m, silence(800));
    const r = await p;
    expect(r).not.toBeNull();
    expect(new TextDecoder().decode(r!.wav.slice(0, 4))).toBe('RIFF');
    expect(r!.ms).toBeGreaterThan(1000);
    expect(m.recording).toBe(false);
  });

  it('hiç konuşulmazsa ya da durdurulursa null döner', async () => {
    const m = new MicEngine();
    feed(m, silence(100));
    const p1 = m.record(new AbortController().signal, { noSpeechMs: 1000 });
    feed(m, silence(1500));
    expect(await p1).toBeNull();
    const ac = new AbortController();
    const p2 = m.record(ac.signal);
    feed(m, tone(300));
    ac.abort();
    expect(await p2).toBeNull();
  });

  it('int16 ve stereo veriyi tek kanala çevirir', () => {
    expect(Array.from(toMonoFloat(new Int16Array([16384, -16384]), 1))).toEqual([0.5, -0.5]);
    expect(Array.from(toMonoFloat(new Float32Array([1, 0, 0.5, 0.5]), 2))).toEqual([0.5, 0.5]);
  });
});

describe('mobil konuşmacı', () => {
  it('cümleleri sırayla çalar; durdurunca kalanlar çalınmaz', async () => {
    const played: string[] = [];
    const sp = new Speaker({
      fetch: async (t) => new TextEncoder().encode(t),
      play: (a, _r, signal) => new Promise((res) => {
        const t = setTimeout(() => { played.push(new TextDecoder().decode(a)); res(); }, 20);
        signal.addEventListener('abort', () => { clearTimeout(t); res(); });
      }),
    });
    sp.say('Bir.'); sp.say('İki.');
    await sp.done();
    expect(played).toEqual(['Bir.', 'İki.']);
    sp.say('Üç.'); sp.say('Dört.');
    sp.stop();
    await new Promise((r) => setTimeout(r, 80));
    expect(played).toEqual(['Bir.', 'İki.']);
  });
});

describe('mobil kurallar', () => {
  it('sunucu adresi https olmalı (geliştirmede http serbest)', () => {
    expect(validProxyUrl('https://x.workers.dev/', false)).toBe('https://x.workers.dev');
    expect(validProxyUrl('http://192.168.1.5:8787', false)).toBeNull();
    expect(validProxyUrl('http://192.168.1.5:8787', true)).toBe('http://192.168.1.5:8787');
    expect(validProxyUrl('javascript:alert(1)', true)).toBeNull();
  });

  it('telefonda bilgisayar araçları hiç görünmez', () => {
    const host: Host = { platform: 'mobil', storage: { get: async () => null, set: async () => {} }, openUrl: async () => {} };
    const ids = new Set(createRegistry().active('mobil', { ...DEFAULT_SETTINGS, skills: {} }, host).map((r) => r.skill.id));
    expect([...ids].sort()).toEqual(['notlar', 'saat', 'web']);
    // Bilgisayar bağlıysa yalnızca "bilgisayara komut" eklenir
    const withPc = createRegistry().active('mobil', { ...DEFAULT_SETTINGS, skills: {} }, { ...host, pc: { ask: async () => 'ok' } });
    expect([...new Set(withPc.map((r) => r.skill.id))].sort()).toEqual(['bilgisayar', 'notlar', 'saat', 'web']);
  });

  it('küre HTML’i masaüstü küresiyle eş (gen-orb çalıştırılmış)', () => {
    expect(readFileSync(OUT, 'utf8')).toBe(render());
    expect(fileURLToPath(new URL('../src/orb-html.generated.ts', import.meta.url))).toBe(OUT);
  });
});
