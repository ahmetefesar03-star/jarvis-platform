import { app, safeStorage } from 'electron';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createIdentity, parseSettings, type ActionEntry, type ActionLog, type Identity, type KeyValueStore, type PeerLink, type Settings } from '@jarvis/core';

/** Kullanıcı verisi klasörü (testte JARVIS_DATA_DIR ile değiştirilebilir). */
export function dataDir(): string {
  const d = process.env.JARVIS_DATA_DIR || app.getPath('userData');
  mkdirSync(d, { recursive: true });
  return d;
}

function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return fallback; }
}
/** Yarım yazılmış dosya kalmasın: önce geçici dosyaya, sonra yerine. */
function writeJson(file: string, value: unknown) {
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
}

interface Config { proxyUrl?: string; settings?: unknown; phones?: PeerLink[]; tamYetkiV1?: boolean }

export class Store {
  private readonly cfgFile = join(dataDir(), 'ayarlar.json');
  private readonly tokenFile = join(dataDir(), 'cihaz-jetonu.bin');

  get proxyUrl(): string { return readJson<Config>(this.cfgFile, {}).proxyUrl || ''; }
  set proxyUrl(v: string) { writeJson(this.cfgFile, { ...readJson<Config>(this.cfgFile, {}), proxyUrl: v }); }

  get settings(): Settings {
    const c = readJson<Config>(this.cfgFile, {});
    // Kullanıcı tam yetki istedi: eski kayıtlarda bir kez açılır; sonra Ayarlar'dan kapatırsa kapalı kalır.
    if (!c.tamYetkiV1 && c.settings && typeof c.settings === 'object') {
      const s = parseSettings({ ...(c.settings as object), fullAccess: true });
      writeJson(this.cfgFile, { ...c, settings: s, tamYetkiV1: true });
      return s;
    }
    return parseSettings(c.settings);
  }
  saveSettings(input: unknown): Settings {
    const s = parseSettings(input);
    writeJson(this.cfgFile, { ...readJson<Config>(this.cfgFile, {}), settings: s });
    return s;
  }

  /** Cihaz jetonu yalnızca işletim sisteminin şifreli deposuyla (Windows: DPAPI) saklanır; düz metin olarak asla. */
  get token(): string | null {
    if (!existsSync(this.tokenFile) || !this.canEncrypt()) return null;
    try { return safeStorage.decryptString(readFileSync(this.tokenFile)); } catch { return null; }
  }
  setToken(t: string | null) {
    if (t === null) { try { writeFileSync(this.tokenFile, ''); } catch { /* yok */ } return; }
    if (!this.canEncrypt()) throw new Error('Bu bilgisayarda şifreli depolama yok; jeton kaydedilemedi.');
    writeFileSync(this.tokenFile, safeStorage.encryptString(t));
  }
  /** Telefon bağlantısı için kalıcı anahtar çifti; gizli yarısı şifreli depoda. */
  get identity(): Identity | null {
    const f = join(dataDir(), 'cihaz-anahtari.bin');
    if (!this.canEncrypt()) return null;
    try {
      if (existsSync(f) && statSync(f).size > 0) return JSON.parse(safeStorage.decryptString(readFileSync(f))) as Identity;
    } catch { /* bozuksa yenisi üretilir; eski telefonlar yeniden eşleşmeli */ }
    const id = createIdentity();
    writeFileSync(f, safeStorage.encryptString(JSON.stringify(id)));
    return id;
  }

  /** Bağlı telefonlar (yalnızca açık anahtarlar: gizli değildir). */
  get phones(): PeerLink[] { const v = readJson<Config>(this.cfgFile, {}).phones; return Array.isArray(v) ? v : []; }
  set phones(v: PeerLink[]) { writeJson(this.cfgFile, { ...readJson<Config>(this.cfgFile, {}), phones: v }); }

  private canEncrypt(): boolean {
    // Linux'ta anahtarlık yoksa Electron düz "basic_text" kullanır: yalnızca açıkça test modunda izin verilir.
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
      if (process.env.JARVIS_TEST_INSECURE_STORAGE !== '1') return false;
      safeStorage.setUsePlainTextEncryption(true);
      return true;
    }
    return safeStorage.isEncryptionAvailable();
  }
}

/** Yeteneklerin küçük verileri (notlar vb.). */
export class FileKV implements KeyValueStore {
  private readonly file = join(dataDir(), 'yetenek-verisi.json');
  async get(key: string) { const v = readJson<Record<string, string>>(this.file, {})[key]; return v ?? null; }
  async set(key: string, value: string) { const all = readJson<Record<string, string>>(this.file, {}); all[key] = value; writeJson(this.file, all); }
}

/** İşlem geçmişi: her satır bir JSON (zaman damgası, yetenek, araç, karar, sonuç). */
export class FileActionLog implements ActionLog {
  readonly file = join(dataDir(), 'islem-gecmisi.jsonl');
  append(e: ActionEntry) {
    // 5 MB'ı geçince eskisi "islem-gecmisi.1.jsonl" olur (bir önceki silinir): dosya sınırsız büyümez
    try { if (statSync(this.file).size > 5_000_000) renameSync(this.file, this.file.replace(/\.jsonl$/, '.1.jsonl')); } catch { /* yok */ }
    appendFileSync(this.file, JSON.stringify(e) + '\n');
  }
  recent(n = 100): ActionEntry[] {
    try { return readFileSync(this.file, 'utf8').trim().split('\n').filter(Boolean).slice(-n).flatMap((l) => { try { return [JSON.parse(l) as ActionEntry]; } catch { return []; } }).reverse(); } catch { return []; }
  }
}
