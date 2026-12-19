import type { FocusInfo } from './skills.js';

/*
 * DEĞİŞMEZ GÜVENLİK KURALLARI
 * Bu dosyadaki kurallar ayarlardan, "tam yetki"den ya da yapay zekânın isteğinden etkilenmez.
 * Şifre alanına, kart/ödeme ekranına ve banka sayfalarına Jarvis hiçbir zaman yazı yazmaz.
 */

const digits = (s: string) => s.replace(/\D/g, '');

export function luhn(n: string): boolean {
  if (!/^\d{13,19}$/.test(n)) return false;
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export function tcKimlik(n: string): boolean {
  if (!/^[1-9]\d{10}$/.test(n)) return false;
  const d = n.split('').map(Number) as number[];
  const at = (i: number) => d[i] ?? 0;
  const odd = at(0) + at(2) + at(4) + at(6) + at(8);
  const even = at(1) + at(3) + at(5) + at(7);
  return ((odd * 7 - even) % 10 + 10) % 10 === at(9) && d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === at(10);
}

export type SensitiveKind = 'kart numarası' | 'IBAN' | 'TC kimlik no' | 'anahtar' | 'şifre' | 'CVV';

const IBAN_RE = /\bTR\s?\d{2}(?:[ \-]?\d){22}\b/gi;
const API_KEY = /\b(sk-ant-[\w-]{10,}|sk-[\w-]{20,}|gsk_\w{10,}|AIza[\w-]{20,}|ghp_\w{20,}|github_pat_\w{20,}|eyJ[\w-]{20,}\.[\w-]+\.[\w-]+)/;
const LABELLED = /(şifre|sifre|parola|password|passwd)\s*[:：]\s*\S+|\b(cvv2?|cvc)\s*[:：]?\s*\d{3,4}\b|\bpin\s*[:：]\s*\d{4,6}\b/i;

/** Düz metinde hassas bilgi türlerini bulur (kart Luhn ile, TC kimlik algoritmayla doğrulanır). */
export function findSensitiveText(text: string): SensitiveKind[] {
  const kinds = new Set<SensitiveKind>();
  let t = String(text || '');
  for (const m of t.matchAll(IBAN_RE)) if (/^TR\d{24}$/i.test(m[0].replace(/[\s-]/g, ''))) kinds.add('IBAN');
  t = t.replace(IBAN_RE, ' '); // IBAN'ın rakamları kart sanılmasın
  // 13–19 haneli, boşluk/tire ile gruplanmış sayılar
  for (const m of t.matchAll(/(?:\d[ \-.]?){13,19}/g)) if (luhn(digits(m[0]))) kinds.add('kart numarası');
  for (const m of t.matchAll(/\b[1-9]\d{10}\b/g)) if (tcKimlik(m[0])) kinds.add('TC kimlik no');
  if (API_KEY.test(t)) kinds.add('anahtar');
  const lab = LABELLED.exec(t);
  if (lab) kinds.add(/cvv|cvc/i.test(lab[0]) ? 'CVV' : 'şifre');
  return [...kinds];
}

/** Türkiye'deki bankalar ve ödeme kuruluşları (alan adı sonu eşleşmesi). Yeni eklemek: listeye bir satır. */
export const BANK_DOMAINS: readonly string[] = [
  'ziraatbank.com.tr', 'isbank.com.tr', 'garantibbva.com.tr', 'garanti.com.tr', 'akbank.com.tr', 'teb.com', 'qnbfinansbank.com.tr', 'denizbank.com.tr', 'akbank.com', 'yapikredi.com.tr', 'halkbank.com.tr',
  'vakifbank.com.tr', 'qnb.com.tr', 'qnbfinansbank.com', 'denizbank.com', 'teb.com.tr', 'ingbank.com.tr', 'enpara.com',
  'kuveytturk.com.tr', 'albaraka.com.tr', 'sekerbank.com.tr', 'odeabank.com.tr', 'fibabanka.com.tr', 'hsbc.com.tr',
  'burgan.com.tr', 'icbc.com.tr', 'anadolubank.com.tr', 'vakifkatilim.com.tr', 'ziraatkatilim.com.tr', 'emlakkatilim.com.tr',
  'turkiyefinans.com.tr', 'alternatifbank.com.tr', 'papara.com', 'ininal.com', 'paypal.com', 'wise.com', 'revolut.com',
  'iyzico.com', 'param.com.tr', 'tosla.com', 'colendi.com', 'midas.app', 'binance.com', 'btcturk.com', 'paribu.com',
];

const PAYMENT_PATH = /\/(odeme|ödeme|checkout|payment|pay|kart-bilgi|card|3d-?secure|3ds|threeds)(\/|$|\?)/i;
const SENSITIVE_TITLE = /(internet şubesi|internet subesi|internet bankacılığı|internet banking|online banking|mobil şube|ödeme|odeme|checkout|kart bilgi|card details|3d secure|güvenli ödeme|şifre|parola|password|giriş yap.*banka)/i;

function hostOf(url: string): string {
  try { return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase(); } catch { return ''; }
}

export function isBankHost(url: string): boolean {
  const h = hostOf(url);
  if (!h) return false;
  if (BANK_DOMAINS.some((d) => h === d || h.endsWith('.' + d))) return true;
  // Alan adının bir parçası "...bank", "...bankasi", "...katilim" ile bitiyorsa (ornekbank.com, x-bankasi.com.tr)
  return h.split('.').slice(0, -1).some((label) => /(bank|banka|bankasi|katilim)$/.test(label));
}

export interface TypeVerdict { ok: boolean; reason?: string }

/**
 * Klavyeyle yazmadan ÖNCE çağrılır (doğrudan araç da, görsel kontrol de).
 * Odaktaki alan/sayfa bilinmiyorsa (focus yoksa) yalnızca yazılacak metin denetlenir.
 */
export function canType(focus: FocusInfo | null | undefined, text: string): TypeVerdict {
  if (findSensitiveText(text).length) return { ok: false, reason: 'Yazılacak metin kart, IBAN, kimlik numarası ya da şifre içeriyor.' };
  if (!focus) return { ok: true };
  if (focus.fieldIsPassword) return { ok: false, reason: 'Odaktaki alan bir şifre kutusu.' };
  if (focus.url && isBankHost(focus.url)) return { ok: false, reason: 'Banka ya da ödeme sitesi açık.' };
  if (focus.url && PAYMENT_PATH.test(focus.url)) return { ok: false, reason: 'Ödeme sayfası açık.' };
  if (focus.title && SENSITIVE_TITLE.test(focus.title.toLocaleLowerCase('tr-TR'))) return { ok: false, reason: 'Pencere başlığı banka, ödeme ya da şifre ekranı gösteriyor.' };
  if (focus.screenText) {
    const k = findSensitiveText(focus.screenText);
    if (k.includes('kart numarası') || k.includes('CVV')) return { ok: false, reason: 'Ekranda kart bilgisi görünüyor.' };
    if (/\b(cvv|cvc|son kullanma|expiry|kart numarası|card number)\b/i.test(focus.screenText.toLocaleLowerCase('tr-TR'))) return { ok: false, reason: 'Ekranda kart bilgisi formu var.' };
  }
  return { ok: true };
}

/** Kayıt ve geçmiş için: hassas bilgileri maskeler. */
export function redact(text: string): string {
  return String(text ?? '')
    .replace(IBAN_RE, '[IBAN]')
    .replace(/(?:\d[ \-.]?){13,19}/g, (m) => (luhn(digits(m)) ? '[KART]' : m))
    .replace(/\b[1-9]\d{10}\b/g, (m) => (tcKimlik(m) ? '[TC]' : m))
    .replace(new RegExp(API_KEY.source, 'g'), '[ANAHTAR]')
    .replace(/((şifre|sifre|parola|password|passwd)\s*[:：]\s*)\S+/gi, '$1[GİZLİ]');
}

/**
 * Sesli onay cevabını yorumlar. Emin değilse null (o zaman tıklamayla onay beklenir).
 * "evet ama silme" gibi karışık cevaplar null sayılır: belirsizlikte iş yapılmaz.
 */
export function parseYesNo(text: string): 'evet' | 'hayir' | null {
  const t = String(text ?? '').toLocaleLowerCase('tr-TR').replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const no = /(?<!\p{L})(hayır|hayir|yok|istemiyorum|istemem|yapma|vazgeç|vazgec|iptal|dur|durdur|olmaz|sakın|sakin|hiç|asla|no|nope|bekle)(?!\p{L})/u.test(t);
  const yes = /(?<!\p{L})(evet|eveet|ewet|tamam|olur|onaylıyorum|onayliyorum|onayla|onaylı|yap|yapabilirsin|devam|aynen|kesinlikle|tabii|tabi|elbette|peki|okey|ok|yes)(?!\p{L})/u.test(t);
  if (/(?<!\p{L})(ama|fakat|ancak|yalnız|sadece|önce)(?!\p{L})/u.test(t)) return null; // şartlı cevap: tıklamayla netleştirilsin
  if (no && !yes) return 'hayir';
  if (yes && !no) return 'evet';
  return null;
}
