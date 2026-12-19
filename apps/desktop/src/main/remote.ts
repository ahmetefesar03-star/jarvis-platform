import { PcEndpoint, RelaySocket, type PairRequest, type WsFactory } from '@jarvis/core';
import type { Store, FileActionLog } from './store.js';
import type { Assistant } from './assistant.js';

/**
 * Telefondan bilgisayara komut (Adım 6). Bilgisayar sunucudaki röleye bağlı durur; eşleşmiş telefondan
 * gelen şifreli komutu kendi JARVIS'iyle yürütür. Onay gerektiren işler telefona sorulur (tam yetki açık olsa bile).
 * Acil durdurma (Ctrl+Alt+End) uzaktan gelen işleri de keser.
 */
export interface RemoteEvents {
  send(channel: string, payload?: unknown): void;
}

export class RemoteLink {
  private socket: RelaySocket | null = null;
  private endpoint: PcEndpoint | null = null;
  private pendingPair: PairRequest | null = null;

  constructor(private readonly store: Store, private readonly assistant: Assistant, private readonly log: FileActionLog,
    private readonly ui: RemoteEvents, private readonly stopAll: () => void) {}

  get connected(): boolean { return this.socket?.connected ?? false; }

  /** Sunucuyla eşleşmişse röleye bağlanır (eşleşme değişince yeniden çağrılır). */
  restart() {
    this.socket?.stop();
    this.socket = null;
    this.endpoint = null;
    const identity = this.store.identity;
    if (!this.store.proxyUrl || !this.store.token || !identity) { this.ui.send('telefon-durum', this.status()); return; }
    const ws: WsFactory = (url, protocols) => new WebSocket(url, protocols) as unknown as ReturnType<WsFactory>;
    const socket = new RelaySocket({ role: 'pc', proxyUrl: () => this.store.proxyUrl, token: () => this.store.token, ws });
    const ep = new PcEndpoint(socket, identity, {
      links: () => this.store.phones,
      saveLink: (l) => { this.store.phones = [...this.store.phones.filter((p) => p.id !== l.id), l]; this.ui.send('telefon-durum', this.status()); },
      stopAll: () => this.stopAll(),
      run: async (text, ctx) => {
        this.ui.send('uzak', { tur: 'komut', kimden: ctx.from.name, metin: text });
        this.log.append({ ts: new Date().toISOString(), skill: 'telefon', tool: 'uzak_komut', args: `${ctx.from.name}: ${text.slice(0, 200)}`, decision: 'calistir', ok: true });
        try {
          const out = await this.assistant.ask(text, { text: () => {}, confirm: ctx.confirm }, { remote: { from: ctx.from.name, signal: ctx.signal } });
          this.ui.send('uzak', { tur: 'sonuc', kimden: ctx.from.name, metin: out });
          return out;
        } catch (e) {
          const stopped = ctx.signal.aborted || (e as Error)?.name === 'AbortError';
          this.ui.send('uzak', { tur: 'hata', kimden: ctx.from.name, metin: stopped ? 'durduruldu.' : String((e as Error)?.message ?? e) });
          throw e;
        }
      },
    });
    ep.onPairCode = (code, exp) => this.ui.send('telefon-kod', { code, exp });
    ep.onError = (msg) => this.ui.send('telefon-hata', { msg });
    ep.onPairRequest = (r) => {
      this.pendingPair?.reject();
      this.pendingPair = r;
      this.ui.send('telefon-istek', { name: r.name, sas: r.sas });
    };
    socket.onMessage = (m) => ep.handle(m);
    socket.onState = () => this.ui.send('telefon-durum', this.status());
    this.socket = socket;
    this.endpoint = ep;
    socket.start();
  }

  status() {
    return {
      bagli: this.connected,
      esli: Boolean(this.store.proxyUrl && this.store.token),
      telefonlar: this.store.phones.map((p) => ({ id: p.id, name: p.name, created: p.created })),
    };
  }

  startPairing(): { error?: string; ok?: boolean } {
    if (!this.endpoint || !this.connected) return { error: 'Sunucuya bağlı değil. Önce Sunucu bölümünden eşleştirin ve internet bağlantısını kontrol edin.' };
    this.endpoint.startPairing();
    return { ok: true };
  }

  answerPair(ok: boolean) {
    const r = this.pendingPair;
    this.pendingPair = null;
    if (!r) return;
    if (ok) r.accept(); else r.reject();
    this.log.append({ ts: new Date().toISOString(), skill: 'telefon', tool: 'telefon_esle', args: r.name, decision: 'onay', approved: ok, ok: true });
  }

  remove(id: string) {
    this.store.phones = this.store.phones.filter((p) => p.id !== id);
    this.ui.send('telefon-durum', this.status());
  }

  stop() { this.socket?.stop(); }
}
