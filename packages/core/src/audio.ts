/**
 * Platformdan bağımsız ses işleme (telefon ve testler kullanır; masaüstü aynı algoritmayı AudioWorklet'te çalıştırır).
 * - ClapDetector: çift alkış algılama (ani yükseliş + hızlı sönme + tiz ses; tam olarak iki vuruş)
 * - SpeechGate: konuşma başladı mı / bitti mi (gürültü tabanına göre)
 * - encodeWav: PCM → 16 bit WAV (yazıya çevirme için)
 */

const MIN_GAP = 0.12;
const MAX_GAP = 1.2;
const ATTACK_WINDOW = 0.02;
const DECAY_DEADLINE = 0.26;
const DECAY_RATIO = 0.35;
const REFRACTORY = 0.12;
const RISE_FACTOR = 2.5;
const QUIET_AFTER = 0.45;
const LEAD_QUIET = 0.7;
const HISTORY = 4;
const MIN_CENTROID_HZ = 1000;
export const CLAP_BLOCK = 128;

interface Candidate { t: number; maxRms: number; peak: number; e: number; de: number; checkedBrightness?: boolean }

export class ClapDetector {
  private floor = 0.002;
  private peakFloor = 0.005;
  private readonly hist = new Float32Array(HISTORY);
  private histIdx = 0;
  private prevSample = 0;
  private candidate: Candidate | null = null;
  private lastClapT = -10;
  private prevClapT = -20;
  private pending: { t: number; gap: number } | null = null;
  private streamUntil = 0;
  private readonly hits: number[] = [];
  private lastHitT = -10;
  private refractoryUntil = 0;
  private ratio = 0;
  private peakRatio = 0;
  private minPeak = 0;
  private readonly minBrightness: number;
  private readonly carry: Float32Array;
  private carryN = 0;
  private samples = 0;

  constructor(private readonly sampleRate: number, private readonly onDoubleClap: () => void, sensitivity = 5) {
    this.minBrightness = 4 * Math.sin((Math.PI * MIN_CENTROID_HZ) / sampleRate) ** 2;
    this.carry = new Float32Array(CLAP_BLOCK);
    this.setSensitivity(sensitivity);
  }

  /** 1 (az hassas) … 10 (çok hassas) */
  setSensitivity(v: number) {
    const s = (Math.min(10, Math.max(1, v || 5)) - 1) / 9;
    this.ratio = 30 * Math.pow(5 / 30, s);
    this.peakRatio = 6 * Math.pow(2.5 / 6, s);
    this.minPeak = 0.2 * Math.pow(0.006 / 0.2, s);
  }

  /** İstenen uzunlukta PCM verilebilir; 128 örneklik bloklara bölünür. */
  push(pcm: Float32Array) {
    let i = 0;
    while (i < pcm.length) {
      const n = Math.min(CLAP_BLOCK - this.carryN, pcm.length - i);
      this.carry.set(pcm.subarray(i, i + n), this.carryN);
      this.carryN += n;
      i += n;
      if (this.carryN === CLAP_BLOCK) {
        this.block(this.carry, this.samples / this.sampleRate);
        this.samples += CLAP_BLOCK;
        this.carryN = 0;
      }
    }
  }

  private threshold() { return Math.max(this.minPeak, Math.min(this.floor * this.ratio, this.peakFloor * this.peakRatio)); }

  private block(ch: Float32Array, t: number) {
    let peak = 0, sum = 0, dsum = 0, prev = this.prevSample;
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i]!;
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      sum += v * v;
      const d = v - prev;
      dsum += d * d;
      prev = v;
    }
    this.prevSample = prev;
    const rms = Math.sqrt(sum / ch.length);
    const oldRms = this.hist[this.histIdx]!;
    if (peak > this.threshold() * 0.35 && rms > this.floor * 4 && rms > oldRms * 2 + 1e-4 && t - this.lastHitT > 0.1) {
      this.lastHitT = t;
      this.hits.push(t);
      if (this.hits.length > 16) this.hits.shift();
    }
    this.flushPending(t);
    if (this.candidate) this.checkCandidate(t, rms, peak, sum, dsum);
    else if (t >= this.refractoryUntil && peak > this.threshold() && rms > oldRms * RISE_FACTOR + 1e-4) {
      this.candidate = { t, maxRms: rms, peak, e: sum, de: dsum };
    } else {
      const alpha = rms > this.floor ? 0.002 : 0.02;
      this.floor = Math.max(1e-4, this.floor + (rms - this.floor) * alpha);
      const pa = peak > this.peakFloor ? 0.004 : 0.01;
      this.peakFloor = Math.max(3e-4, this.peakFloor + (peak - this.peakFloor) * pa);
    }
    this.hist[this.histIdx] = rms;
    this.histIdx = (this.histIdx + 1) % HISTORY;
  }

  private checkCandidate(t: number, rms: number, peak: number, e: number, de: number) {
    const c = this.candidate!;
    const age = t - c.t;
    if (age < ATTACK_WINDOW) {
      if (rms > c.maxRms) c.maxRms = rms;
      if (peak > c.peak) c.peak = peak;
      c.e += e;
      c.de += de;
      return;
    }
    if (!c.checkedBrightness) {
      c.checkedBrightness = true;
      if (c.de < c.e * this.minBrightness) { this.candidate = null; this.refractoryUntil = t + 0.05; return; }
    }
    if (rms < c.maxRms * DECAY_RATIO) {
      this.candidate = null;
      this.refractoryUntil = Math.max(c.t + REFRACTORY, t + 0.03);
      this.onClap(c);
      return;
    }
    if (age > DECAY_DEADLINE) { this.candidate = null; this.refractoryUntil = t + 0.05; }
  }

  private onClap(c: Candidate) {
    const prev = this.lastClapT;
    const gap = c.t - prev;
    if (gap < MIN_GAP) return;
    if (this.pending) { this.pending = null; this.streamUntil = c.t + QUIET_AFTER; }
    const lead = this.hits.some((h) => h < prev - 0.08 && h > prev - LEAD_QUIET);
    if (gap <= MAX_GAP && !lead && prev - this.prevClapT > LEAD_QUIET && c.t > this.streamUntil) this.pending = { t: c.t, gap };
    this.prevClapT = prev;
    this.lastClapT = c.t;
  }

  private flushPending(t: number) {
    if (!this.pending) return;
    if (this.hits.some((h) => h > this.pending!.t + 0.08)) { this.pending = null; this.streamUntil = t + QUIET_AFTER; return; }
    if (t - this.pending.t > QUIET_AFTER) {
      this.pending = null;
      this.lastClapT = -10;
      this.prevClapT = -20;
      this.onDoubleClap();
    }
  }
}

export function rms(pcm: Float32Array): number {
  let s = 0;
  for (let i = 0; i < pcm.length; i++) s += pcm[i]! * pcm[i]!;
  return pcm.length ? Math.sqrt(s / pcm.length) : 0;
}

/**
 * Konuşma kapısı: ilk ~0,3 sn ortam gürültüsünü ölçer; eşiği aşan ses konuşma sayılır,
 * konuşmadan sonra silenceMs sessizlik olunca "bitti" der. Hiç konuşulmazsa noSpeechMs sonunda "yok" der.
 */
export class SpeechGate {
  private elapsed = 0;
  private floor = 0.004;
  private spoke = false;
  private lastVoice = 0;
  level = 0;

  constructor(private readonly opts: { noSpeechMs?: number; silenceMs?: number; maxMs?: number } = {}) {}

  /** Her PCM parçası için çağrılır. 'devam' | 'bitti' | 'yok' */
  push(pcm: Float32Array, sampleRate: number): 'devam' | 'bitti' | 'yok' {
    const r = rms(pcm);
    this.level = Math.min(1, r * 8);
    this.elapsed += (pcm.length / sampleRate) * 1000;
    if (this.elapsed < 300) { this.floor = Math.max(this.floor, r); return 'devam'; }
    const thr = Math.max(0.012, this.floor * 2.5);
    if (r > thr) { this.spoke = true; this.lastVoice = this.elapsed; }
    if (!this.spoke && this.elapsed > (this.opts.noSpeechMs ?? 6000)) return 'yok';
    if (this.spoke && this.elapsed - this.lastVoice > (this.opts.silenceMs ?? 900)) return 'bitti';
    if (this.elapsed > (this.opts.maxMs ?? 15000)) return this.spoke ? 'bitti' : 'yok';
    return 'devam';
  }

  get hasSpeech() { return this.spoke; }
}

/** Float32 PCM parçalarını tek kanallı 16 bit WAV dosyasına çevirir. */
export function encodeWav(chunks: readonly Float32Array[], sampleRate: number): Uint8Array {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44;
  for (const c of chunks) for (let i = 0; i < c.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, c[i]!));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}
