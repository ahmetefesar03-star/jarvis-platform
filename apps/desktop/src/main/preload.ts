import { contextBridge, ipcRenderer } from 'electron';

/** Arayüzün kullanabildiği tek köprü: ağ, dosya ve anahtarlar arayüze hiç açılmaz. */
const on = (channel: string) => (cb: (payload: any) => void) => {
  const fn = (_e: unknown, p: unknown) => cb(p);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('jarvis', {
  durum: () => ipcRenderer.invoke('durum'),
  eslestir: (url: string, code: string) => ipcRenderer.invoke('eslestir', { url, code }),
  eslesmeyiKaldir: () => ipcRenderer.invoke('eslesmeyi-kaldir'),
  ayarKaydet: (s: unknown) => ipcRenderer.invoke('ayar-kaydet', s),
  sor: (text: string) => ipcRenderer.invoke('sor', { text }),
  ses: (text: string) => ipcRenderer.invoke('ses', { text }),
  yaziyaCevir: (audio: Uint8Array, mime: string) => ipcRenderer.invoke('yaziya-cevir', { audio, mime }),
  onayCevap: (id: string, ok: boolean) => ipcRenderer.invoke('onay-cevap', { id, ok }),
  durdur: () => ipcRenderer.invoke('durdur'),
  unut: () => ipcRenderer.invoke('unut'),
  gecmis: () => ipcRenderer.invoke('gecmis'),
  gecmisKlasoru: () => ipcRenderer.invoke('gecmis-klasoru'),
  onMetin: on('metin'),
  onOnay: on('onay'),
  onOnayKapat: on('onay-kapat'),
  onDurduruldu: on('durduruldu'),
});
