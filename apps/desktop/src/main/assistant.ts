import { ProxyClient, ProxyError, runTurn, StopController, type ChatMessage, type ConfirmRequest } from '@jarvis/core';
import { createRegistry } from '@jarvis/skills';
import type { Store, FileActionLog } from './store.js';
import { createDesktopHost } from './host.js';

const SYSTEM = `Sen JARVIS'sin: kullanıcının Türkçe konuşan kişisel sesli asistanı. Kullanıcıya "efendim" diye hitap edersin.
- Cevapların sesli okunur: kısa, doğal ve konuşur gibi yaz; madde işareti, tablo, emoji ve markdown kullanma.
- Bir şey yapman istenirse uygun aracı hemen kullan. Onay gerektiren işlerde onayı sistem ister, sen ayrıca sorma.
- Kullanıcı onaylamazsa ya da bir işlem yasaksa, başka yoldan zorlamaya çalışma; kısaca söyle.
- Bilmediğin şeyi uydurma.`;

const timeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Istanbul'; } catch { return 'Europe/Istanbul'; } };

export interface TurnEvents {
  text(delta: string): void;
  confirm(req: ConfirmRequest): Promise<boolean>;
}

/** Masaüstü asistanı: konuşma geçmişini tutar, her turu çekirdekle yürütür; acil durdurma her şeyi keser. */
export class Assistant {
  private history: ChatMessage[] = [];
  readonly stop = new StopController();
  readonly registry = createRegistry();
  /** Görsel işten önce JARVIS penceresini küçültür (main.ts ayarlar). */
  beforeVisual: () => Promise<void> = async () => {};
  readonly host = createDesktopHost({
    beforeVisual: () => this.beforeVisual(),
    // Ekran görüntüsü yalnızca sunucu üzerinden görsel modele gider; kaydedilmez.
    vision: async (req, signal) => {
      const url = `data:${req.mime};base64,${Buffer.from(req.image).toString('base64')}`;
      const content = [{ type: 'text', text: req.text }, { type: 'image_url', image_url: { url } }];
      const r = await this.proxy().chat({ messages: [{ role: 'user', content: content as unknown as string }], purpose: 'gorsel', signal });
      return r.text.trim();
    },
  });

  constructor(private readonly store: Store, private readonly log: FileActionLog) {
    // Google: sunucuyla eşleşmişse vardır (hesap bağlı değilse sunucu "bağlı değil" der).
    Object.defineProperty(this.host, 'google', {
      enumerable: true,
      get: () => (this.store.proxyUrl && this.store.token ? { call: (islem: string, p: Record<string, unknown>, signal: AbortSignal) => this.proxy().google(islem, p, signal), timeZone } : undefined),
    });
  }

  proxy(): ProxyClient {
    const url = this.store.proxyUrl;
    if (!url) throw new ProxyError('Sunucu adresi ayarlı değil. Ayarlar → Sunucu bölümünden eşleştirin.', 'auth');
    return new ProxyClient({ baseUrl: url, token: () => this.store.token });
  }

  /** Şu an bir tur çalışıyor mu (telefondan gelen komut beklemeli mi). */
  busy = false;

  async ask(userText: string, ev: TurnEvents, opts: { remote?: { from: string; signal: AbortSignal } } = {}): Promise<string> {
    const remote = opts.remote;
    if (remote && this.busy) throw new Error('Bilgisayar şu an başka bir işle meşgul.');
    const stopSignal = this.stop.begin();
    const signal = remote ? AbortSignal.any([stopSignal, remote.signal]) : stopSignal;
    this.busy = true;
    try {
      return await this.turn(userText, ev, signal, remote);
    } finally { this.busy = false; }
  }

  private async turn(userText: string, ev: TurnEvents, signal: AbortSignal, remote?: { from: string }): Promise<string> {
    const res = await runTurn({
      userText,
      system: remote ? `${SYSTEM}\n- Bu istek kullanıcının telefonundan (${remote.from}) uzaktan geldi; kullanıcı bilgisayarın başında olmayabilir. Cevabı kısa tut.` : SYSTEM,
      // Telefondan gelen komut bilgisayardaki sohbet geçmişine karışmaz; ve tam yetki açık olsa bile onay gerektiren işler sorulur.
      history: remote ? [] : this.history,
      tainted: Boolean(remote),
      registry: this.registry,
      host: this.host,
      settings: this.store.settings,
      proxy: this.proxy(),
      confirm: ev.confirm,
      log: this.log,
      signal,
      timeZone: timeZone(),
      onText: ev.text,
      // Görsel işler (bak → tıkla → bak) daha çok adım sürer
      maxSteps: 16,
    });
    if (remote) return res.text;
    // Kısa geçmiş: son ~10 tur (araç ayrıntıları dahil). Yarım araç zinciriyle başlamasın.
    let h = res.messages.slice(-40);
    while (h.length && h[0]!.role !== 'user') h = h.slice(1);
    this.history = h;
    return res.text;
  }

  forget() { this.history = []; }
}
