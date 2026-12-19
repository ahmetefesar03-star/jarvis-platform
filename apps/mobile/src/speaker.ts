/**
 * Cümle kuyruğu: cevap geldikçe cümleler sıraya girer, bir sonraki cümlenin sesi çalınırken önceden indirilir.
 * Ses indirme ve çalma dışarıdan verilir (telefonda expo-audio, testte sahte).
 */
export interface SpeakerIO {
  fetch(text: string, signal: AbortSignal): Promise<Uint8Array | null>;
  play(audio: Uint8Array, rate: number, signal: AbortSignal): Promise<void>;
}

export class Speaker {
  rate = 1.1;
  playing = false;
  private ac = new AbortController();
  private chain: Promise<void> = Promise.resolve();
  private t0 = Date.now();

  constructor(private readonly io: SpeakerIO, private readonly onError: (e: unknown) => void = () => {}) {}

  /** Konuşurken küre için yumuşak bir seviye (gerçek ses örneklemesi gerekmeden). */
  get level(): number {
    if (!this.playing) return 0;
    const t = (Date.now() - this.t0) / 1000;
    return 0.35 + 0.2 * Math.sin(t * 9) + 0.12 * Math.sin(t * 23 + 1);
  }

  say(text: string) {
    const t = text.trim();
    if (!t) return;
    const signal = this.ac.signal;
    const audio = this.io.fetch(t, signal).catch((e) => { if (!signal.aborted) this.onError(e); return null; });
    this.chain = this.chain.then(async () => {
      const a = await audio;
      if (!a || signal.aborted) return;
      this.playing = true;
      try { await this.io.play(a, this.rate, signal); } catch (e) { if (!signal.aborted) this.onError(e); } finally { this.playing = false; }
    });
  }

  /** Kuyruktaki her şey çalınınca biter. */
  done(): Promise<void> { return this.chain; }

  stop() {
    this.ac.abort();
    this.ac = new AbortController();
    this.chain = Promise.resolve();
    this.playing = false;
  }
}
