import type { JsonSchema, Platform, Risk } from './types.js';
import type { Settings } from './settings.js';
import type { AppControl, AudioControl, ClipboardAccess, FileAccess, ScreenshotAccess, VisualAccess, WindowControl } from './pc.js';

/**
 * Platformun yeteneklere sunduğu imkânlar. Her uygulama (masaüstü, mobil) kendi Host'unu verir;
 * yetenek bir imkâna ihtiyaç duyuyor ama platformda yoksa araç "bu cihazda yok" der.
 */
export interface Host {
  platform: Platform;
  /** Kalıcı küçük veri (notlar vb.). */
  storage: KeyValueStore;
  openUrl?(url: string): Promise<void>;
  runCommand?(command: string, signal: AbortSignal): Promise<{ stdout: string; stderr: string; code: number }>;
  /** Önündeki pencere/sayfa: banka ve şifre kuralları için. */
  focusInfo?(): Promise<FocusInfo>;
  /** Doğrudan bilgisayar araçları (yalnızca masaüstü). */
  apps?: AppControl;
  windows?: WindowControl;
  audio?: AudioControl;
  files?: FileAccess;
  clipboard?: ClipboardAccess;
  screenshot?: ScreenshotAccess;
  /** Öndeki pencereye klavyeyle yazar. Çağırmadan önce çekirdek banka/şifre kuralını denetler. */
  keyboard?: KeyboardAccess;
  /** Telefondan bilgisayara uçtan uca şifreli komut (yalnızca bilgisayar bağlıyken). */
  pc?: RemotePc;
  /** Görsel kontrol: ekran görüntüsü + ekrandaki öğeler, fare ve tuşlar (yalnızca masaüstü). */
  visual?: VisualAccess;
  /** Görsel modele soru (sunucu üzerinden; görüntü kaydedilmez). */
  vision?(req: { text: string; image: Uint8Array; mime: string }, signal: AbortSignal): Promise<string>;
  /** Google takvim/görev/Gmail (sunucu üzerinden; anahtarlar sunucuda). Cihaz sunucuyla eşleşmişse vardır. */
  google?: GoogleAccess;
}

export interface GoogleAccess {
  call(islem: string, params: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  /** Cihazın saat dilimi (ör. Europe/Istanbul). */
  timeZone(): string;
}

export interface RemotePc {
  /** İsteği bilgisayardaki JARVIS'e gönderir, cevabını döndürür. Bilgisayarın sorduğu onaylar telefonda sorulur. */
  ask(text: string, signal: AbortSignal): Promise<string>;
}

export interface KeyboardAccess {
  type(text: string, opts: { enter?: boolean }, signal: AbortSignal): Promise<void>;
}

export type HostCapability = 'openUrl' | 'runCommand' | 'apps' | 'windows' | 'audio' | 'files' | 'clipboard' | 'screenshot' | 'keyboard' | 'pc' | 'visual' | 'vision' | 'google';

/** Yetenek bu cihazda çalışabilir mi (gerekli imkânların hepsi var mı). */
export function hostSupports(skill: Pick<Skill, 'gerekir'>, host?: Partial<Host>): boolean {
  return !host || !skill.gerekir || skill.gerekir.every((c) => Boolean(host[c]));
}

export interface FocusInfo {
  app?: string;
  title?: string;
  url?: string;
  /** Yazılacak alan şifre kutusu mu (Windows UIAutomation IsPassword). */
  fieldIsPassword?: boolean;
  /** Ekranda OCR ile okunan yazı (varsa). */
  screenText?: string;
}

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export interface ToolContext {
  host: Host;
  settings: Settings;
  signal: AbortSignal;
}

export type ToolResult = { ok: true; result: unknown } | { ok: false; error: string };

export interface ToolDef<A = Record<string, unknown>> {
  /** Yapay zekânın gördüğü ad: küçük harf, alt çizgi. */
  name: string;
  description: string;
  parameters: JsonSchema;
  /** Yeteneğin riskinden farklıysa (ör. notlar okuma güvenli, silme onaylı). */
  risk?: Risk;
  /** Onay sorusunda kullanıcıya okunacak cümle: "Masaüstündeki rapor.docx silinsin mi?" */
  describe?(args: A): string;
  /**
   * Araç klavyeyle yazı yazıyorsa, yazılacak metni döndürür. Çekirdek bunu görünce, aracı çalıştırmadan hemen önce
   * odaktaki pencereyi denetler: şifre kutusu, kart bilgisi, banka/ödeme sayfası ise ASLA yazmaz (tam yetkide de).
   */
  typesText?(args: A): string;
  /** Sonucu dış içerik mi (web sayfası, e-posta, ekran yazısı)? Öyleyse bu turdaki sonraki riskli işler her durumda sorulur. */
  taints?: boolean;
  /**
   * Çalıştırmadan ÖNCE (onaydan da önce) çağrılır: riski gerçek duruma göre belirler (ör. tıklanacak öğenin gerçek adı),
   * onay sorusunu yazar ya da işi hiç yapmaz (refuse). Risk yalnızca YÜKSELTİLEBİLİR: sonuç, aracın kendi riski ile
   * buradaki riskin büyüğüdür.
   */
  prepare?(args: A, ctx: ToolContext): Promise<Prepared>;
  /**
   * Tam yetki açık olsa bile HER ZAMAN sorulur (mail/mesaj göndermek gibi geri alınamayan, dışarıya giden işler).
   */
  herZamanSor?: boolean;
  /** Varsayılandan (60 sn) uzun sürebilen araçlar için (ör. onay bekleyen uzak komut). */
  timeoutMs?: number;
  run(args: A, ctx: ToolContext): Promise<ToolResult>;
}

export interface Prepared {
  risk?: Risk;
  title?: string;
  /** Onay penceresinde gösterilecek ayrıntı (ör. mailin metni). Verilmezse parametrelerin özeti gösterilir. */
  detail?: string;
  refuse?: string;
  /** Bu çağrı tam yetkide de sorulsun. */
  herZamanSor?: boolean;
}

export interface Skill {
  /** Klasör adı ile aynı: küçük harf ve tire. */
  id: string;
  ad: string;
  aciklama: string;
  platformlar: readonly Platform[];
  /** Varsayılan risk; araç kendi riskini verebilir. */
  risk: Risk;
  /** Yeteneğin çalışması için cihazda bulunması gereken imkânlar; biri yoksa araçları yapay zekâya hiç gösterilmez. */
  gerekir?: readonly HostCapability[];
  /** Ayarlarda kapatılabilir mi ve varsayılan açık mı. */
  varsayilanAcik?: boolean;
  araclar: ToolDef<any>[];
}

const ID_RE = /^[a-z0-9-]{1,40}$/;
const TOOL_RE = /^[a-z][a-z0-9_]{1,63}$/;

/** Yeteneği doğrular; hatalı tanımlar uygulama açılırken yakalanır. */
export function defineSkill(s: Skill): Skill {
  if (!ID_RE.test(s.id)) throw new Error(`Geçersiz yetenek kimliği: "${s.id}"`);
  if (!s.platformlar.length) throw new Error(`${s.id}: en az bir platform gerekli`);
  for (const t of s.araclar) {
    if (!TOOL_RE.test(t.name)) throw new Error(`${s.id}: geçersiz araç adı "${t.name}"`);
    if (t.parameters.type !== 'object') throw new Error(`${s.id}.${t.name}: parametre şeması "object" olmalı`);
  }
  return s;
}

export interface ResolvedTool {
  skill: Skill;
  tool: ToolDef<any>;
  risk: Risk;
}

export class SkillRegistry {
  private readonly byTool = new Map<string, ResolvedTool>();

  constructor(readonly skills: readonly Skill[]) {
    const ids = new Set<string>();
    for (const s of skills) {
      if (ids.has(s.id)) throw new Error(`Aynı yetenek iki kez kayıtlı: ${s.id}`);
      ids.add(s.id);
      for (const t of s.araclar) {
        if (this.byTool.has(t.name)) throw new Error(`Araç adı çakışıyor: ${t.name}`);
        this.byTool.set(t.name, { skill: s, tool: t, risk: t.risk ?? s.risk });
      }
    }
  }

  isEnabled(skill: Skill, settings: Settings): boolean {
    return settings.skills[skill.id] ?? skill.varsayilanAcik ?? true;
  }

  /** Bu platformda çalışan ve ayarlarda açık olan yetenekler. Yasak araçlar yapay zekâya hiç gösterilmez. */
  active(platform: Platform, settings: Settings, host?: Partial<Host>): ResolvedTool[] {
    return [...this.byTool.values()].filter(
      (r) => r.skill.platformlar.includes(platform) && hostSupports(r.skill, host) && this.isEnabled(r.skill, settings) && r.risk !== 'yasak',
    );
  }

  /** OpenAI uyumlu araç listesi. */
  toolSchemas(platform: Platform, settings: Settings, host?: Partial<Host>) {
    return this.active(platform, settings, host).map(({ tool }) => ({
      type: 'function' as const,
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));
  }

  find(name: string): ResolvedTool | undefined {
    return this.byTool.get(name);
  }
}
