import type { Risk } from './types.js';
import type { FocusInfo } from './skills.js';
import { canType } from './safety.js';

/*
 * Görsel kontrol güvenlik kuralları (koda gömülü, ayarla kapatılamaz):
 * - Banka/ödeme/şifre ekranında görsel kontrol HİÇ yapılmaz: ekran görüntüsü gönderilmez, tıklanmaz, tuşa basılmaz.
 * - Tıklamanın riski, yapay zekânın iddiasına göre değil, o noktadaki GERÇEK öğenin adına göre belirlenir.
 *   Gönder/sil/satın al/öde/onayla gibi öğeler ya da adı okunamayan öğeler her zaman sorulur.
 */

/** Görsel kontrol yapılabilir mi: yazma kuralıyla aynı denetim (şifre kutusu, banka/ödeme sitesi, banka başlığı, ekranda kart formu). */
export function visualAllowed(focus: FocusInfo | null | undefined): { ok: boolean; reason?: string } {
  if (!focus) return { ok: false, reason: 'Öndeki pencere denetlenemiyor.' };
  return canType(focus, '');
}

const RISKY = new RegExp([
  'gönder', 'gonder', 'yolla', 'paylaş', 'paylas', 'yayınla', 'yayinla', 'tweetle', 'sil', 'kaldır', 'kaldir', 'temizle', 'boşalt',
  'satın', 'satin', 'öde', 'odeme', 'sipariş', 'siparis', 'sepete', 'abone', 'bağış', 'onayla', 'kabul', 'kaydet', 'yükle', 'yukle',
  'kur', 'yükselt', 'güncelle', 'çıkış', 'oturumu kapat', 'hesabı', 'şifre', 'parola', 'ayarlar', 'izin ver',
  'send', 'submit', 'post', 'share', 'publish', 'delete', 'remove', 'trash', 'buy', 'purchase', 'pay', 'order', 'checkout', 'subscribe',
  'donate', 'confirm', 'accept', 'agree', 'save', 'upload', 'install', 'update', 'sign out', 'log out', 'logout', 'allow', 'password',
].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');

/** Tıklanacak gerçek öğeye göre risk. Adı yoksa bilinmez → sorulur. */
export function clickRisk(el: { name: string; type: string } | null): Risk {
  if (!el || !el.name.trim()) return 'onay';
  return RISKY.test(el.name.toLocaleLowerCase('tr-TR')) ? 'onay' : 'guvenli';
}

/** İzin verilen tuşlar. Listede olmayan tuşa basılmaz. */
export const KEYS_SAFE = ['tab', 'shift+tab', 'esc', 'up', 'down', 'left', 'right', 'pageup', 'pagedown', 'home', 'end', 'ctrl+a', 'ctrl+c', 'ctrl+f', 'ctrl+l', 'ctrl+t', 'alt+left', 'alt+right', 'f5'] as const;
export const KEYS_CONFIRM = ['enter', 'space', 'backspace', 'delete', 'ctrl+v', 'ctrl+z', 'ctrl+w', 'ctrl+s'] as const;
export const KEYS_ALL: readonly string[] = [...KEYS_SAFE, ...KEYS_CONFIRM];

export function normalizeKey(k: unknown): string | null {
  const s = String(k ?? '').toLowerCase().replace(/\s+/g, '').replace('escape', 'esc').replace('return', 'enter').replace('control', 'ctrl')
    .replace('yukari', 'up').replace('asagi', 'down').replace('sol', 'left').replace('sag', 'right').replace('bosluk', 'space');
  return KEYS_ALL.includes(s) ? s : null;
}
export function keyRisk(k: string): Risk { return (KEYS_CONFIRM as readonly string[]).includes(k) ? 'onay' : 'guvenli'; }

/** Görsel modele verilecek öğe listesi (görüntü pikselinde). */
export function elementsForModel(els: readonly { name: string; type: string; x: number; y: number; w: number; h: number }[], scale: number, max = 80): string {
  return els.slice(0, max).map((e, i) => {
    const cx = Math.round((e.x + e.w / 2) * scale), cy = Math.round((e.y + e.h / 2) * scale);
    return `${i + 1}. [${e.type}] "${e.name.slice(0, 60)}" @(${cx},${cy})`;
  }).join('\n');
}
