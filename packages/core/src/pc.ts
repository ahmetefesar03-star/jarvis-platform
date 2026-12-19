/**
 * Masaüstünün "doğrudan araçları" için platform imkânları.
 * Yetenekler yalnızca bu arayüzleri bilir; Windows/Mac ayrıntısı uygulamadadır (apps/desktop).
 * Bir imkân yoksa (ör. Mac'te henüz) araç "bu cihazda yok" der.
 */

export interface AppEntry {
  /** Görünen ad: "Google Chrome", "Valorant", "Ödevler" */
  name: string;
  /** uygulama | kısayol | program | Steam oyunu | Windows aracı | masaüstü */
  kind: string;
  /** Platforma özel açma bilgisi (uygulama kimliği, yol...). Yapay zekâya gösterilmez. */
  ref: string;
}

export interface RunningApp {
  pid: number;
  /** İşlem adı: "chrome" */
  process: string;
  /** Pencere başlığı */
  title: string;
  /** Ürün adı: "Google Chrome" */
  product?: string;
}

export interface WindowInfo {
  id: string;
  title: string;
  process: string;
  pid: number;
  /** En üstteki (JARVIS dışındaki) pencere mi */
  top?: boolean;
  state?: 'normal' | 'buyuk' | 'kucuk';
}

export type WindowOp = 'one_getir' | 'buyut' | 'kucult' | 'eski_haline' | 'kapat' | 'sola_yasla' | 'saga_yasla' | 'tam_ekran';

export interface VolumeState { level: number; muted: boolean }

export type MediaKey = 'oynat_duraklat' | 'sonraki' | 'onceki' | 'durdur';

export interface AppControl {
  /** Kurulu uygulama/oyun/kısayol dizini (önbellekli). */
  index(signal: AbortSignal, refresh?: boolean): Promise<AppEntry[]>;
  launch(entry: AppEntry): Promise<void>;
  running(signal: AbortSignal): Promise<RunningApp[]>;
  /** Pencereyi düzgünce kapatır (uygulama "kaydedilsin mi?" sorabilir). Kapanmayan pid'leri döndürür. */
  close(pids: number[], signal: AbortSignal): Promise<{ stillRunning: number[] }>;
  /** Zorla kapatır (kaydedilmemiş iş kaybolur). */
  kill(pids: number[], signal: AbortSignal): Promise<void>;
}

export interface WindowControl {
  list(signal: AbortSignal): Promise<WindowInfo[]>;
  act(id: string, op: WindowOp, signal: AbortSignal): Promise<void>;
  showDesktop(signal: AbortSignal): Promise<void>;
}

export interface AudioControl {
  get(signal: AbortSignal): Promise<VolumeState>;
  /** level 0–100; muted verilmezse dokunulmaz. */
  set(v: { level?: number; muted?: boolean }, signal: AbortSignal): Promise<VolumeState>;
  media(key: MediaKey, signal: AbortSignal): Promise<void>;
}

export interface FileHit {
  path: string;
  name: string;
  dir: boolean;
  size?: number;
  /** ISO tarih */
  modified?: string;
}

export type FolderKey = 'hepsi' | 'masaustu' | 'belgeler' | 'indirilenler' | 'resimler' | 'muzik' | 'videolar';

export interface FileAccess {
  /** Kullanıcı klasörlerinde arar (gizli/sistem klasörlerine girmez). Eşleştirmeyi yetenek yapar: burası aday listesi verir. */
  walk(folder: FolderKey, signal: AbortSignal, opts?: { maxEntries?: number; maxMs?: number }): Promise<FileHit[]>;
  /** Varsayılan programla açar. Çalıştırılabilir dosyaları açmaz. */
  open(path: string): Promise<void>;
  /** Geri dönüşüm kutusuna taşır (kalıcı silmez). */
  trash(path: string): Promise<void>;
  /** Kullanıcının ana klasörü (yol kuralları için). */
  home: string;
}

export interface ClipboardAccess {
  read(): Promise<string>;
  write(text: string): Promise<void>;
}

export interface ScreenshotAccess {
  /** Ekran görüntüsünü yalnızca bu bilgisayara kaydeder; hiçbir yere göndermez. */
  capture(): Promise<{ path: string; width: number; height: number }>;
}

/* ---------- Görsel kontrol (Adım 7) ---------- */

/** Öndeki pencerede tıklanabilir/yazılabilir bir öğe. Koordinatlar fiziksel ekran pikseli. */
export interface UiElement { name: string; type: string; x: number; y: number; w: number; h: number }

export interface ScreenSnapshot {
  /** JPEG; diske YAZILMAZ, yalnızca görsel modele gönderilir. */
  image: Uint8Array;
  mime: 'image/jpeg' | 'image/png';
  /** Görüntü boyutu (piksel). */
  width: number;
  height: number;
  /** Görüntü pikseli / ekran pikseli (küçültme oranı). */
  scale: number;
  elements: UiElement[];
  app?: string;
  title?: string;
}

export type MouseButton = 'sol' | 'sag';

export interface VisualAccess {
  /** Görsel işten önce: JARVIS penceresi öndeyse küçültülür (ekranı kapatmasın, tıklama ona gitmesin). */
  ready?(signal?: AbortSignal): Promise<void>;
  snapshot(signal?: AbortSignal): Promise<ScreenSnapshot>;
  /** O noktadaki gerçek öğe (Windows UI Automation): yapay zekânın söylediği değil, ekrandaki gerçek ad. */
  elementAt(x: number, y: number, signal?: AbortSignal): Promise<{ name: string; type: string } | null>;
  click(x: number, y: number, opts: { button: MouseButton; double: boolean }, signal?: AbortSignal): Promise<void>;
  scroll(x: number, y: number, notches: number, signal?: AbortSignal): Promise<void>;
  key(combo: string, signal?: AbortSignal): Promise<void>;
}
