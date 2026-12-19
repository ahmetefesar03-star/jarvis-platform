import { ClapDetector, encodeWav, SpeechGate } from '@jarvis/core';

/**
 * Telefon mikrofonu motoru (platformdan bağımsız, test edilebilir).
 * Uygulama mikrofon akışındaki her PCM parçasını feed() ile verir; motor:
 *  - boştayken alkış algılar (yalnızca uygulama açıkken — iOS/Android arka planda mikrofonu kapatır),
 *  - kayıttayken konuşmayı toplar, sessizlikte bitirir ve WAV olarak verir.
 */
export interface RecordOptions { noSpeechMs?: number; silenceMs?: number; maxMs?: number }
export interface Recording { wav: Uint8Array; sampleRate: number; ms: number }

const PREROLL_MS = 300;

export class MicEngine {
  onDoubleClap: (() => void) | null = null;
  /** 0–1 arası anlık ses seviyesi (küre için). */
  level = 0;
  private clap: ClapDetector | null = null;
  private clapOn = false;
  private sensitivity = 5;
  private sr = 0;
  private preroll: Float32Array[] = [];
  private prerollLen = 0;
  private rec: {
    gate: SpeechGate; chunks: Float32Array[]; len: number; sr: number;
    done(r: Recording | null): void;
  } | null = null;

  get recording(): boolean { return this.rec !== null; }

  setClap(on: boolean, sensitivity: number) {
    this.clapOn = on;
    this.sensitivity = sensitivity;
    this.clap?.setSensitivity(sensitivity);
  }

  /** Mikrofon akışından gelen ham veri (float32 ya da int16, tek/çok kanallı). */
  feed(data: ArrayBuffer | Float32Array | Int16Array, sampleRate: number, channels = 1) {
    const pcm = toMonoFloat(data, channels);
    if (!pcm.length || !sampleRate) return;
    if (sampleRate !== this.sr) { this.sr = sampleRate; this.clap = null; this.preroll = []; this.prerollLen = 0; }

    if (this.rec) {
      const r = this.rec;
      r.chunks.push(pcm);
      r.len += pcm.length;
      const st = r.gate.push(pcm, sampleRate);
      this.level = r.gate.level;
      if (st === 'bitti') this.finish({ wav: encodeWav(r.chunks, r.sr), sampleRate: r.sr, ms: Math.round((r.len / r.sr) * 1000) });
      else if (st === 'yok') this.finish(null);
      return;
    }

    // Boşta: kaydın başı kırpılmasın diye son ~0,3 sn'yi tut
    this.preroll.push(pcm);
    this.prerollLen += pcm.length;
    while (this.preroll.length > 1 && this.prerollLen - this.preroll[0]!.length >= (PREROLL_MS / 1000) * sampleRate) {
      this.prerollLen -= this.preroll.shift()!.length;
    }
    this.level = 0;
    if (this.clapOn) {
      if (!this.clap) this.clap = new ClapDetector(sampleRate, () => this.onDoubleClap?.(), this.sensitivity);
      this.clap.push(pcm);
    }
  }

  /** Bir konuşma kaydeder. Konuşma olmazsa ya da iptal edilirse null döner. */
  record(signal: AbortSignal, opts: RecordOptions = {}): Promise<Recording | null> {
    this.finish(null);
    if (signal.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      const onAbort = () => this.finish(null);
      signal.addEventListener('abort', onAbort, { once: true });
      const sr = this.sr || 16000;
      // Kayıttan önceki parçayı kapıya da ver: ortam gürültüsü ölçümü ve kelime başı
      const gate = new SpeechGate(opts);
      const chunks = [...this.preroll];
      for (const c of chunks) gate.push(c, sr);
      this.rec = {
        gate, chunks, len: this.prerollLen, sr,
        done: (r) => { signal.removeEventListener('abort', onAbort); resolve(r); },
      };
      this.preroll = [];
      this.prerollLen = 0;
    });
  }

  cancel() { this.finish(null); }

  private finish(r: Recording | null) {
    const cur = this.rec;
    if (!cur) return;
    this.rec = null;
    this.level = 0;
    cur.done(r);
  }
}

export function toMonoFloat(data: ArrayBuffer | Float32Array | Int16Array, channels = 1): Float32Array {
  let f: Float32Array;
  if (data instanceof Float32Array) f = data;
  else if (data instanceof Int16Array) f = Float32Array.from(data, (x) => x / 0x8000);
  else f = new Float32Array(data, 0, Math.floor(data.byteLength / 4));
  if (channels <= 1) return f;
  const n = Math.floor(f.length / channels);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < channels; c++) s += f[i * channels + c]!;
    out[i] = s / channels;
  }
  return out;
}
