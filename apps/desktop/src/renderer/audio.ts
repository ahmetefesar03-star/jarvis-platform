/**
 * Mikrofon: alkış algılama (ham ses, AudioWorklet) + konuşma kaydı (gürültü bastırmalı ses, sessizlikte otomatik biter).
 */
export class Microphone {
  ctx: AudioContext | null = null;
  private raw: MediaStream | null = null;
  private speech: MediaStream | null = null;
  private clapNode: AudioWorkletNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buf = new Float32Array(1024);
  level = 0;
  onDoubleClap: (() => void) | null = null;

  async ensure(): Promise<AudioContext> {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx;
  }

  /** Alkışla uyanma: ham (işlenmemiş) ses akışı, çünkü gürültü bastırma alkışı yutar. */
  async startClap(sensitivity: number): Promise<void> {
    if (this.clapNode) { this.setSensitivity(sensitivity); return; }
    const ctx = await this.ensure();
    this.raw = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    await ctx.audioWorklet.addModule('clap-worklet.js');
    const src = ctx.createMediaStreamSource(this.raw);
    this.clapNode = new AudioWorkletNode(ctx, 'clap-detector', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    const mute = ctx.createGain();
    mute.gain.value = 0;
    src.connect(this.clapNode).connect(mute).connect(ctx.destination);
    this.clapNode.port.onmessage = (e) => { if (e.data?.type === 'double-clap') this.onDoubleClap?.(); };
    this.setSensitivity(sensitivity);
  }

  stopClap() {
    this.clapNode?.disconnect();
    this.clapNode = null;
    this.raw?.getTracks().forEach((t) => t.stop());
    this.raw = null;
  }

  setSensitivity(v: number) { this.clapNode?.port.postMessage({ type: 'sensitivity', value: v }); }

  private async speechStream(): Promise<MediaStream> {
    if (this.speech && this.speech.getAudioTracks().some((t) => t.readyState === 'live')) return this.speech;
    const ctx = await this.ensure();
    this.speech = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    const src = ctx.createMediaStreamSource(this.speech);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 170; // fan/klima uğultusu sayılmasın
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    src.connect(hp).connect(this.analyser);
    return this.speech;
  }

  private rms(): number {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.buf);
    let s = 0;
    for (const x of this.buf) s += x * x;
    return Math.sqrt(s / this.buf.length);
  }

  /**
   * Bir cümle kaydeder: konuşma başlayınca kaydı tutar, ~1,1 sn sessizlikte biter (cümle arası kısa duraklamalarda kesmez).
   * Hiç konuşulmazsa (noSpeechMs) null döner. Pencere arka plandayken de çalışır (requestAnimationFrame yerine zamanlayıcı).
   */
  async record(signal: AbortSignal, { noSpeechMs = 6000, silenceMs = 1100, maxMs = 12000 } = {}): Promise<{ audio: Uint8Array; mime: string } | null> {
    const stream = await this.speechStream();
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    const rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 48000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.start(250);
    const t0 = performance.now();
    const v = new VoiceDetector();
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        const now = performance.now();
        const r = this.rms();
        this.level = Math.min(1, r * 8);
        const st = v.push(r, now - t0);
        const done = signal.aborted
          || (!v.spoke && now - t0 > noSpeechMs)
          || (v.spoke && st.silentFor > silenceMs)
          || now - t0 > maxMs;
        if (done) { clearInterval(timer); resolve(); }
      }, 30);
    });
    const spoke = v.spoke;
    this.level = 0;
    await new Promise<void>((r) => { rec.onstop = () => r(); rec.stop(); });
    if (!spoke || signal.aborted) return null;
    const blob = new Blob(chunks, { type: 'audio/webm' });
    return { audio: new Uint8Array(await blob.arrayBuffer()), mime: 'audio/webm' };
  }
}

/**
 * Hoparlör: cümleleri sırayla seslendirir. Sıradaki cümlenin sesi, öncekisi çalarken hazırlanır.
 */
export class Speaker {
  private queue: Promise<ArrayBuffer | null>[] = [];
  private playing: Promise<void> | null = null;
  private current: AudioBufferSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buf = new Float32Array(1024);
  private gen = 0;
  rate = 1.1;

  constructor(private readonly getCtx: () => Promise<AudioContext>, private readonly fetchAudio: (text: string) => Promise<ArrayBuffer | null>) {}

  get level(): number {
    if (!this.analyser || !this.current) return 0;
    this.analyser.getFloatTimeDomainData(this.buf);
    let s = 0;
    for (const x of this.buf) s += x * x;
    return Math.min(1, Math.sqrt(s / this.buf.length) * 6);
  }

  say(sentence: string) {
    this.queue.push(this.fetchAudio(sentence).catch(() => null));
    if (!this.playing) this.playing = this.drain(this.gen);
  }

  /** Kuyruktaki her şey çalınınca biter. */
  async done(): Promise<void> { while (this.playing) await this.playing; }

  stop() {
    this.gen++;
    this.queue = [];
    try { this.current?.stop(); } catch { /* zaten durmuş */ }
    this.current = null;
  }

  private async drain(gen: number): Promise<void> {
    try {
      const ctx = await this.getCtx();
      if (!this.analyser) { this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 1024; this.analyser.connect(ctx.destination); }
      while (this.queue.length && gen === this.gen) {
        const data = await this.queue.shift()!;
        if (!data || gen !== this.gen) continue;
        let audio: AudioBuffer;
        try { audio = await ctx.decodeAudioData(data.slice(0)); } catch { continue; }
        if (gen !== this.gen) break;
        if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
        await new Promise<void>((resolve) => {
          const src = ctx.createBufferSource();
          src.buffer = audio;
          src.playbackRate.value = this.rate;
          src.connect(this.analyser!);
          // Güvenlik: "bitti" haberi hiç gelmezse bile sesin süresi dolunca devam et (donmasın)
          const guard = setTimeout(resolve, (audio.duration / this.rate) * 1000 + 1500);
          src.onended = () => { clearTimeout(guard); resolve(); };
          this.current = src;
          src.start();
        });
        this.current = null;
      }
    } finally {
      this.playing = null;
      if (this.queue.length && gen === this.gen) this.playing = this.drain(gen);
    }
  }
}

/**
 * Konuşma algılayıcı: ilk 0,3 sn ortam gürültüsünü ölçer (ortalama; o sırada konuşulsa bile eşik uçmaz),
 * sesin konuşma sayılması için ~120 ms sürmesi gerekir (tık, öksürük, kapı sesi konuşma sanılmaz).
 */
export class VoiceDetector {
  spoke = false;
  private floorSum = 0;
  private floorN = 0;
  private floor = 0.004;
  private loudSince = -1;
  private lastVoice = 0;
  private peak = 0;

  push(rms: number, t: number): { silentFor: number } {
    if (t < 300) {
      this.floorSum += rms; this.floorN++;
      this.floor = Math.min(0.012, Math.max(0.003, this.floorSum / this.floorN));
      return { silentFor: 0 };
    }
    // Gürültülü odada (fan, müzik) konuşma bitince ses tam düşmez: konuşmanın yavaşça sönen tepesinin dörtte birinin altı da sessizlik sayılır
    this.peak = Math.max(rms, this.peak * 0.995);
    const thr = Math.max(0.012, this.floor * 2.5, this.spoke ? this.peak * 0.25 : 0);
    if (rms > thr) {
      if (this.loudSince < 0) this.loudSince = t;
      if (t - this.loudSince >= 120) this.spoke = true;
      this.lastVoice = t;
    } else if (t - this.lastVoice > 200) {
      this.loudSince = -1;
    }
    return { silentFor: this.spoke ? t - this.lastVoice : 0 };
  }
}
