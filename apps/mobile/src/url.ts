/** Sunucu adresi: https zorunlu (geliştirme sırasında yerel ağ için http'ye izin verilir). */
export function validProxyUrl(raw: string, dev: boolean): string | null {
  const s = raw.trim().replace(/\/+$/, '');
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || (dev && u.protocol === 'http:')) return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  } catch { /* geçersiz */ }
  return null;
}
