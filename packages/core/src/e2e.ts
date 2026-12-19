import { x25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

/**
 * Telefon ↔ bilgisayar uçtan uca şifreleme.
 * - Her cihazın kalıcı bir X25519 anahtar çifti var (gizli yarısı cihazın güvenli deposunda).
 * - Eşleşmede açık anahtarlar sunucu üzerinden değişilir; iki ekranda aynı 6 haneli doğrulama kodu görünür.
 *   Kodlar aynıysa araya giren yoktur (sunucu dahil). Kullanıcı ikisinde de onaylayınca bağ kurulur.
 * - Mesajlar XChaCha20-Poly1305 ile şifrelenir; gönderen→alıcı yönü ek veri olarak bağlanır,
 *   her mesajda benzersiz kimlik ve zaman vardır (tekrar gönderme saldırısı reddedilir).
 * Sunucu yalnızca kimin kime mesaj gönderdiğini görür; içeriği göremez, değiştiremez.
 */

const te = new TextEncoder();
const td = new TextDecoder();

export function b64(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]!);
  return btoa(s);
}
export function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

function random(n: number): Uint8Array {
  const c = (globalThis as { crypto?: { getRandomValues?(a: Uint8Array): Uint8Array } }).crypto;
  if (!c?.getRandomValues) throw new Error('Güvenli rastgele sayı üreteci yok.');
  return c.getRandomValues(new Uint8Array(n));
}

export interface Identity { secretKey: string; publicKey: string }

export function createIdentity(): Identity {
  const sk = random(32);
  return { secretKey: b64(sk), publicKey: b64(x25519.getPublicKey(sk)) };
}

export function validPublicKey(s: unknown): s is string {
  if (typeof s !== 'string' || s.length > 64) return false;
  try { return unb64(s).length === 32; } catch { return false; }
}

export interface LinkKeys { key: Uint8Array; sas: string }

/** Ortak anahtar ve iki tarafta aynı çıkan 6 haneli doğrulama kodu. */
export function deriveLink(me: Identity, peerPublicKey: string): LinkKeys {
  const mine = unb64(me.publicKey);
  const peer = unb64(peerPublicKey);
  if (peer.length !== 32) throw new Error('Geçersiz açık anahtar.');
  const shared = x25519.getSharedSecret(unb64(me.secretKey), peer);
  if (shared.every((b) => b === 0)) throw new Error('Geçersiz açık anahtar.');
  const [a, b] = [mine, peer].sort(cmp);
  const salt = sha256(concat(a!, b!));
  const key = hkdf(sha256, shared, salt, te.encode('jarvis-e2e-v1/anahtar'), 32);
  const s = hkdf(sha256, shared, salt, te.encode('jarvis-e2e-v1/dogrulama'), 4);
  const n = ((s[0]! << 24) | (s[1]! << 16) | (s[2]! << 8) | s[3]!) >>> 0;
  return { key, sas: String(n % 1_000_000).padStart(6, '0') };
}

function cmp(x: Uint8Array, y: Uint8Array): number {
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}
function concat(x: Uint8Array, y: Uint8Array): Uint8Array {
  const o = new Uint8Array(x.length + y.length);
  o.set(x); o.set(y, x.length);
  return o;
}

const MAX_SKEW_MS = 5 * 60_000;

/** Şifreler: dönen metin sunucuya gönderilebilir. from/to sunucunun gördüğü cihaz kimlikleri. */
export function seal(key: Uint8Array, from: string, to: string, msg: object): string {
  const nonce = random(24);
  const body = te.encode(JSON.stringify({ ...msg, _n: b64(random(12)), _t: Date.now() }));
  const ct = xchacha20poly1305(key, nonce, te.encode(`${from}>${to}`)).encrypt(body);
  return b64(concat(nonce, ct));
}

/** Çözer ve doğrular. Değiştirilmiş, başka yöne ait, eski ya da tekrar gönderilmiş mesajda hata verir. */
export class Opener {
  private seen = new Map<string, number>();
  constructor(private readonly now = () => Date.now()) {}

  open<T = Record<string, unknown>>(key: Uint8Array, from: string, to: string, sealed: string): T {
    let raw: Uint8Array;
    try {
      const all = unb64(sealed);
      if (all.length < 24 + 16) throw new Error();
      raw = xchacha20poly1305(key, all.subarray(0, 24), te.encode(`${from}>${to}`)).decrypt(all.subarray(24));
    } catch { throw new Error('Mesaj doğrulanamadı.'); }
    const m = JSON.parse(td.decode(raw)) as T & { _n?: string; _t?: number };
    const now = this.now();
    if (typeof m._t !== 'number' || Math.abs(now - m._t) > MAX_SKEW_MS) throw new Error('Mesaj çok eski (saatler uyuşmuyor olabilir).');
    if (typeof m._n !== 'string' || this.seen.has(m._n)) throw new Error('Tekrarlanan mesaj reddedildi.');
    this.seen.set(m._n, now);
    if (this.seen.size > 2000) for (const [k, t] of this.seen) if (now - t > MAX_SKEW_MS * 2) this.seen.delete(k);
    delete m._n; delete m._t;
    return m;
  }
}
