import { ProxyClient, ProxyError, runTurn, StopController, type ChatMessage, type ConfirmRequest } from '@jarvis/core';
import { createRegistry } from '@jarvis/skills';
import type { Store, FileActionLog } from './store.js';
import { createDesktopHost } from './host.js';

const SYSTEM = `Sen JARVIS'sin: kullanıcının Türkçe konuşan kişisel sesli asistanı. Kullanıcıya "efendim" diye hitap edersin.
- Cevapların sesli okunur: kısa, doğal ve konuşur gibi yaz; madde işareti, tablo, emoji ve markdown kullanma.
- Bir şey yapman istenirse uygun aracı hemen kullan. Onay gerektiren işlerde onayı sistem ister, sen ayrıca sorma.
- Kullanıcı onaylamazsa ya da bir işlem yasaksa, başka yoldan zorlamaya çalışma; kısaca söyle.
- Bilmediğin şeyi uydurma.`;

export interface TurnEvents {
  text(delta: string): void;
  confirm(req: ConfirmRequest): Promise<boolean>;
}

/** Masaüstü asistanı: konuşma geçmişini tutar, her turu çekirdekle yürütür; acil durdurma her şeyi keser. */
export class Assistant {
  private history: ChatMessage[] = [];
  readonly stop = new StopController();
  readonly registry = createRegistry();
  private readonly host = createDesktopHost();

  constructor(private readonly store: Store, private readonly log: FileActionLog) {}

  proxy(): ProxyClient {
    const url = this.store.proxyUrl;
    if (!url) throw new ProxyError('Sunucu adresi ayarlı değil. Ayarlar → Sunucu bölümünden eşleştirin.', 'auth');
    return new ProxyClient({ baseUrl: url, token: () => this.store.token });
  }

  async ask(userText: string, ev: TurnEvents): Promise<string> {
    const signal = this.stop.begin();
    const res = await runTurn({
      userText,
      system: SYSTEM,
      history: this.history,
      registry: this.registry,
      host: this.host,
      settings: this.store.settings,
      proxy: this.proxy(),
      confirm: ev.confirm,
      log: this.log,
      signal,
      onText: ev.text,
    });
    // Kısa geçmiş: son ~10 tur (araç ayrıntıları dahil). Yarım araç zinciriyle başlamasın.
    let h = res.messages.slice(-40);
    while (h.length && h[0]!.role !== 'user') h = h.slice(1);
    this.history = h;
    return res.text;
  }

  forget() { this.history = []; }
}
