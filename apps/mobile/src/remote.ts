import { PhoneEndpoint, RelaySocket, type ConfirmRequest, type PairSas, type PeerLink, type RemotePc, type WsFactory } from '@jarvis/core';
import { getIdentity, getPcLink, getProxyUrl, getToken, setPcLink } from './store';

/**
 * Telefon → bilgisayar bağlantısı. Yalnızca uygulama açıkken röleye bağlıdır.
 * Komutlar ve cevaplar uçtan uca şifrelidir; bilgisayarın sorduğu onaylar telefonda gösterilir.
 */
type Listener = () => void;

class PcRemote {
  link: PeerLink | null = null;
  private socket: RelaySocket | null = null;
  private ep: PhoneEndpoint | null = null;
  private listeners = new Set<Listener>();
  /** Uygulama ekranı bunu ayarlar: bilgisayar onay isteyince telefonda gösterilir. */
  confirm: (req: ConfirmRequest) => Promise<boolean> = async () => false;
  onPairSas: (s: PairSas) => void = () => {};

  get connected(): boolean { return this.socket?.connected ?? false; }

  subscribe(fn: Listener): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit() { for (const l of this.listeners) l(); }

  async start() {
    this.link = await getPcLink();
    if (this.socket) { this.socket.start(); return; }
    const identity = await getIdentity();
    const ws: WsFactory = (url, protocols) => new WebSocket(url, protocols) as unknown as ReturnType<WsFactory>;
    const socket = new RelaySocket({ role: 'telefon', proxyUrl: getProxyUrl, token: getToken, ws });
    const ep = new PhoneEndpoint(socket, identity, {
      link: () => this.link,
      saveLink: async (l) => { this.link = l; await setPcLink(l); this.emit(); },
      deviceName: 'Telefon',
    });
    ep.onPairSas = (s) => this.onPairSas(s);
    socket.onMessage = (m) => ep.handle(m);
    socket.onState = () => this.emit();
    this.socket = socket;
    this.ep = ep;
    socket.start();
    this.emit();
  }

  /** Arka plana geçince bağlantı kapanır (pil ve gizlilik). */
  stop() { this.socket?.stop(); this.emit(); }

  /** Sunucu eşleşmesi değişince yeniden bağlanır. */
  async restart() { this.socket?.stop(); this.socket = null; this.ep = null; await this.start(); }

  pair(code: string): Promise<PeerLink> {
    if (!this.ep || !this.connected) return Promise.reject(new Error('Sunucuya bağlı değil. Sunucu eşleşmesini ve interneti kontrol edin.'));
    return this.ep.pair(code);
  }
  cancelPairing() { this.ep?.cancelPairing(); }

  async unlink() { this.link = null; await setPcLink(null); this.emit(); }

  stopPc() { this.ep?.stopPc(); }

  /** Yeteneklerin kullandığı arayüz: bilgisayar bağlı değilse yok (yetenek de görünmez). */
  get api(): RemotePc | undefined {
    if (!this.link) return undefined;
    return {
      ask: (text, signal) => {
        if (!this.ep || !this.connected) return Promise.reject(new Error('Sunucuya bağlanılamadı; internet bağlantısını kontrol edin.'));
        return this.ep.ask(text, { signal, confirm: (r) => this.confirm(r) });
      },
    };
  }
}

export const pcRemote = new PcRemote();
