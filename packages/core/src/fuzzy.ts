/**
 * Türkçe sesli komutlardan gelen adları (yazım/duyma hatalı olabilir) listedeki adaylarla eşleştirir.
 * "Chrome'u", "vatsap", "visual studyo kod", "Ödevler klasörü" gibi girdileri tolere eder.
 */

export function fold(s: string): string {
  return String(s ?? '').toLocaleLowerCase('tr-TR')
    .replace(/[ıİ]/g, 'i').replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ö/g, 'o').replace(/ü/g, 'u')
    .replace(/[âàáä]/g, 'a').replace(/[îíì]/g, 'i').replace(/[ûúù]/g, 'u').replace(/[éèê]/g, 'e')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Sık söylenen adlar → asıl ad. */
export const ALIASES: Readonly<Record<string, string>> = {
  vscode: 'visual studio code', vskod: 'visual studio code', kod: 'visual studio code',
  wp: 'whatsapp', vatsap: 'whatsapp', whatsap: 'whatsapp', vatsapp: 'whatsapp', watsap: 'whatsapp',
  vord: 'word', eksel: 'excel', sunu: 'powerpoint', powerpoynt: 'powerpoint',
  krom: 'chrome', googlechrome: 'chrome', microsoftedge: 'edge', operagx: 'opera gx', spotifay: 'spotify', diskord: 'discord',
  hesapmakinesi: 'calculator', hesapmakinasi: 'calculator', takvim: 'calendar', kamera: 'camera', fotograflar: 'photos',
  magaza: 'microsoft store', ayarlar: 'settings', notdefteri: 'notepad', ekranalintisi: 'snipping tool',
  gorevyoneticisi: 'task manager', denetimmasasi: 'control panel', epic: 'epic games launcher', obs: 'obs studio',
  lol: 'league of legends', valo: 'valorant', mc: 'minecraft', maynkraft: 'minecraft', cs: 'counter-strike 2', cs2: 'counter-strike 2',
  gta: 'grand theft auto v', gta5: 'grand theft auto v', teams: 'microsoft teams', boya: 'paint', dosyagezgini: 'file explorer',
  komutistemi: 'command prompt',
};

const FILLER = /^(bilgisayar\p{L}*|masa[üu]st[üu]\p{L}*|benim|şu|şunu|su|sunu|jarvis|uygulama\p{L}*|program\p{L}*|oyun\p{L}*|klas[öo]r\p{L}*|dosya\p{L}*|pencere\p{L}*|app|l[üu]tfen|bana|hemen|[şs]imdi|bir|a[çc]\p{L}*|kapat\p{L}*|m[ıi]s[ıi]n|ba[şs]lat\p{L}*|[çc]al[ıi][şs]t[ıi]r\p{L}*)$/iu;

/** "Chrome'u aç", "WhatsApp uygulamasını" → "Chrome", "WhatsApp" */
export function cleanQuery(name: string): string {
  let q = String(name ?? '').trim().replace(/\.(exe|lnk)$/i, '');
  q = q.replace(/['’`´][\p{L}]*/gu, '');
  const toks = q.split(/\s+/).filter(Boolean);
  const kept = toks.filter((t) => !FILLER.test(t));
  return (kept.length ? kept : toks).join(' ').trim();
}

/** Son kelimedeki hâl ekini atar ve ünsüz yumuşamasını geri alır: "vatsabı" → "vatsap", "kromu" → "krom". */
export function stripSuffix(folded: string): string | null {
  const words = folded.split(' ');
  const last = words.pop() ?? '';
  const m = /^(.{3,}?)(yla|yle|nin|nın|nun|nün|dan|den|tan|ten|yi|yı|yu|yü|ni|nı|nu|nü|ya|ye|da|de|ta|te|i|u|a|e)$/.exec(last);
  if (!m) return null;
  const stem = m[1]!.replace(/b$/, 'p').replace(/d$/, 't').replace(/g$/, 'k');
  return [...words, stem].join(' ');
}

export function lev(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

const NOISE = /(uninstall|kaldır|kaldir|readme|benioku|help|yardım|yardim|website|setup|kurulum|updater|update|güncelle|guncelle|release notes|license|lisans|documentation|manual|crash ?report|safe mode|repair|onar)/i;

/** 0–100 arası benzerlik puanı. */
export function similarity(candidate: string, folded: string): number {
  const n = fold(candidate);
  const q = folded;
  const nq = q.replace(/ /g, '');
  const nn = n.replace(/ /g, '');
  if (!nq || !nn) return 0;
  let s = 0;
  if (nn === nq) s = 100;
  else if (n.split(' ').includes(q) || n.split(' ').join('') === nq) s = 88;
  else if (nn.startsWith(nq) && nq.length >= 2) s = 86 - Math.min(10, (nn.length - nq.length) / 3);
  else if (nq.length >= 3 && nn.includes(nq)) s = 76 - Math.min(10, (nn.length - nq.length) / 4);
  else {
    const qt = q.split(' ').filter((t) => t.length >= 2);
    if (qt.length > 1 && qt.every((t) => n.includes(t))) s = 72;
    else if (nq.length >= 4) {
      const tol = nq.length >= 8 ? 2 : 1;
      const d = Math.min(lev(nq, nn), lev(nq, nn.slice(0, nq.length)) + (nn.length > nq.length ? 1 : 0), ...n.split(' ').filter((w) => w.length >= 3).map((w) => lev(nq, w)));
      if (d <= tol) s = 66 - d * 4;
    }
    if (!s && qt.length >= 2) {
      const words = n.split(' ');
      const hit = qt.filter((t) => words.some((w) => w === t || (t.length >= 3 && w.startsWith(t)) || (t.length >= 4 && lev(t, w) <= (t.length >= 7 ? 2 : 1)))).length;
      if (hit >= 2 && hit / qt.length >= 0.6) s = 60 + hit;
    }
  }
  if (s && NOISE.test(candidate)) s -= 40;
  return s;
}

export interface MatchResult<T> { best: T | null; score: number; near: T[] }

/**
 * Adaylar içinden en iyisini seçer. names(c): adayın karşılaştırılacak adları (ad, işlem adı, başlık...).
 * rank(c): eşit puanda öncelik (ör. Başlat menüsü uygulaması > kısayol).
 */
export function bestMatch<T>(items: readonly T[], query: string, names: (c: T) => string[], opts: { min?: number; rank?: (c: T) => number } = {}): MatchResult<T> {
  const cleaned = cleanQuery(query);
  const queries = [fold(cleaned)];
  const stem = stripSuffix(queries[0]!);
  if (stem && stem.replace(/ /g, '').length >= 3) queries.push(stem);
  for (const q of [...queries]) { const alias = ALIASES[q.replace(/ /g, '')]; if (alias) queries.push(fold(alias)); }
  const rank = opts.rank ?? (() => 0);
  const scored: { c: T; s: number }[] = [];
  for (const c of items) {
    let s = 0;
    for (const nm of names(c)) for (const [i, q] of queries.entries()) s = Math.max(s, similarity(nm, q) - (i ? 2 : 0));
    if (s > 0) scored.push({ c, s });
  }
  scored.sort((a, b) => b.s - a.s || rank(b.c) - rank(a.c) || names(a.c)[0]!.length - names(b.c)[0]!.length);
  const top = scored[0];
  const min = opts.min ?? 60;
  return { best: top && top.s >= min ? top.c : null, score: top?.s ?? 0, near: scored.slice(0, 6).map((x) => x.c) };
}
