/** Kullanıcı ayarları: her platformda aynı şema. Bilinmeyen/bozuk değerler varsayılana döner. */
export type WakeMethod = 'alkis' | 'buton';
/**
 * Ses kaynağı:
 *  - ucretsiz: anahtarsız Microsoft "Ahmet" sesi (eski JARVIS'teki gibi; masaüstü doğrudan, telefon sunucu üzerinden)
 *  - elevenlabs: ElevenLabs (bitince Ahmet'e geçer)
 *  - azure: sunucudaki Azure "Ahmet"
 * Hangisi seçilirse seçilsin masaüstü, sunucu ses veremezse ücretsiz sese düşer; JARVIS hiç sessiz kalmaz.
 */
export type VoiceProvider = 'ucretsiz' | 'elevenlabs' | 'azure';
export const VOICE_PROVIDERS: readonly VoiceProvider[] = ['ucretsiz', 'elevenlabs', 'azure'];

export interface Settings {
  /** ElevenLabs ses kimliği (anahtar değil, yalnızca hangi ses). */
  voiceId: string;
  voiceProvider: VoiceProvider;
  wakeMethod: WakeMethod;
  /** Alkış hassasiyeti 1–10. */
  clapSensitivity: number;
  /** Açık/kapalı yetenekler: listede yoksa yeteneğin varsayılanı geçerli. */
  skills: Record<string, boolean>;
  /** Tam yetki: "onay" seviyesindeki işler sorulmadan yapılır. Yasak işler ve banka/şifre kuralı yine geçerli. */
  fullAccess: boolean;
  /** Konuşma hızı 0.8–1.4. */
  speechRate: number;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  voiceId: 'tILIOdKERNNbBHVEXk7I',
  voiceProvider: 'ucretsiz',
  wakeMethod: 'alkis',
  clapSensitivity: 5,
  skills: {},
  fullAccess: false,
  speechRate: 1.1,
});

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function parseSettings(input: unknown): Settings {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const s: Settings = { ...DEFAULT_SETTINGS, skills: {} };
  if (typeof o.voiceId === 'string' && /^[A-Za-z0-9]{10,40}$/.test(o.voiceId)) s.voiceId = o.voiceId;
  if (VOICE_PROVIDERS.includes(o.voiceProvider as VoiceProvider)) s.voiceProvider = o.voiceProvider as VoiceProvider;
  if (o.wakeMethod === 'alkis' || o.wakeMethod === 'buton') s.wakeMethod = o.wakeMethod;
  if (typeof o.clapSensitivity === 'number' && Number.isFinite(o.clapSensitivity)) s.clapSensitivity = clamp(Math.round(o.clapSensitivity), 1, 10);
  if (typeof o.speechRate === 'number' && Number.isFinite(o.speechRate)) s.speechRate = clamp(o.speechRate, 0.8, 1.4);
  if (typeof o.fullAccess === 'boolean') s.fullAccess = o.fullAccess;
  if (o.skills && typeof o.skills === 'object') {
    for (const [k, v] of Object.entries(o.skills as Record<string, unknown>)) {
      if (/^[a-z0-9-]{1,40}$/.test(k) && typeof v === 'boolean') s.skills[k] = v;
    }
  }
  return s;
}
