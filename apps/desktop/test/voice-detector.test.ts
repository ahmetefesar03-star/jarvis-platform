import { describe, expect, it } from 'vitest';
import { VoiceDetector } from '../src/renderer/audio.js';

const run = (frames: [number, number][]) => { // [süre ms, rms]
  const v = new VoiceDetector(); let t = 0; let last = { silentFor: 0 };
  for (const [ms, r] of frames) for (let i = 0; i < ms; i += 30) { last = v.push(r, t); t += 30; }
  return { v, last };
};

describe('konuşma algılayıcı', () => {
  it('kısa bir tık sesini konuşma saymaz', () => {
    expect(run([[300, 0.003], [60, 0.2], [1000, 0.003]]).v.spoke).toBe(false);
  });
  it('gerçek konuşmayı algılar, sessizliği ölçer', () => {
    const { v, last } = run([[300, 0.003], [800, 0.05], [600, 0.003]]);
    expect(v.spoke).toBe(true);
    expect(last.silentFor).toBeGreaterThan(500);
  });
  it('kayıt başında konuşulsa bile eşik uçmaz, sonraki konuşmayı kaçırmaz', () => {
    expect(run([[300, 0.3], [800, 0.04]]).v.spoke).toBe(true);
  });
});

describe('gürültülü oda', () => {
  it('konuşma bitince ortam gürültüsü sürse de sessizliği anlar', () => {
    const { v, last } = run([[300, 0.004], [1000, 0.2], [1500, 0.03]]);
    expect(v.spoke).toBe(true);
    expect(last.silentFor).toBeGreaterThan(1100);
  });
});
