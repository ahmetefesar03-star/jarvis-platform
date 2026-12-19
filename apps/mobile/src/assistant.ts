import { fetch as expoFetch } from 'expo/fetch';
import { hostSupports, ProxyClient, ProxyError, runTurn, StopController, type ChatMessage, type ConfirmRequest, type Settings } from '@jarvis/core';
import { createRegistry } from '@jarvis/skills';
import { createMobileHost, deviceTimeZone } from './host';
import { getProxyUrl, getToken, PhoneActionLog } from './store';

const SYSTEM = `Sen JARVIS'sin: kullanıcının Türkçe konuşan kişisel sesli asistanı. Kullanıcıya "efendim" diye hitap edersin.
Şu an kullanıcının telefonundasın.
- Cevapların sesli okunur: kısa, doğal ve konuşur gibi yaz; madde işareti, tablo, emoji ve markdown kullanma.
- Bir şey yapman istenirse uygun aracı hemen kullan. Onay gerektiren işlerde onayı sistem ister, sen ayrıca sorma.
- Telefonda ekran kontrolü, klavye ve bilgisayar araçları yok; istenirse bunu kısaca söyle.
- Kullanıcı onaylamazsa ya da bir işlem yasaksa, başka yoldan zorlamaya çalışma; kısaca söyle.
- Bilmediğin şeyi uydurma.`;

/** expo/fetch akışlı gövde (SSE) destekler; çekirdeğin beklediği fetch türüne uyarlanır. */
export const netFetch = expoFetch as unknown as typeof fetch;

export interface SkillInfo { id: string; ad: string; aciklama: string; risk: string; acik: boolean }

/** Telefon asistanı: konuşma geçmişini tutar, her turu ortak çekirdekle yürütür. */
export class Assistant {
  private history: ChatMessage[] = [];
  readonly stop = new StopController();
  readonly registry = createRegistry();
  readonly host = createMobileHost(() => this.proxy());
  readonly log = new PhoneActionLog();

  async proxy(): Promise<ProxyClient> {
    const url = await getProxyUrl();
    if (!url) throw new ProxyError('Sunucu adresi ayarlı değil. Ayarlar → Sunucu bölümünden eşleştirin.', 'auth');
    return new ProxyClient({ baseUrl: url, token: getToken, fetch: netFetch });
  }

  skills(settings: Settings): SkillInfo[] {
    return this.registry.skills
      .filter((s) => s.platformlar.includes('mobil') && hostSupports(s, this.host))
      .map((s) => ({ id: s.id, ad: s.ad, aciklama: s.aciklama, risk: s.risk, acik: this.registry.isEnabled(s, settings) }));
  }

  async ask(userText: string, settings: Settings, ev: { text(d: string): void; confirm(r: ConfirmRequest): Promise<boolean> }): Promise<string> {
    const signal = this.stop.begin();
    const res = await runTurn({
      userText,
      system: SYSTEM,
      history: this.history,
      registry: this.registry,
      host: this.host,
      settings,
      proxy: await this.proxy(),
      confirm: ev.confirm,
      log: this.log,
      signal,
      timeZone: deviceTimeZone(),
      onText: ev.text,
    });
    let h = res.messages.slice(-40);
    while (h.length && h[0]!.role !== 'user') h = h.slice(1);
    this.history = h;
    return res.text;
  }

  forget() { this.history = []; }
}
