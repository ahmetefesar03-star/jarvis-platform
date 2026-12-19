/**
 * Akışla gelen metni cümlelere böler: her cümle hazır olur olmaz seslendirilir (ilk ses beklemeden başlar).
 * "Dr.", "vb.", sayılardaki nokta (3.5) ve kısaltmalar cümle sonu sayılmaz.
 */
const ABBR = /(?:^|\s)(dr|prof|doç|av|sn|vb|vs|bkz|yy|no|tel|örn|mr|mrs|st)\.$/i;

export class SentenceSplitter {
  private buf = '';

  /** Yeni parçayı ekler, tamamlanan cümleleri döndürür. */
  push(delta: string): string[] {
    this.buf += delta;
    const out: string[] = [];
    for (;;) {
      const m = /[.!?…]+["'”’)]?(\s+)|\n+/.exec(this.buf);
      if (!m) break;
      const end = m.index + m[0].length;
      const candidate = this.buf.slice(0, end).trim();
      const head = this.buf.slice(0, m.index + 1);
      // Kısaltma ya da "3." gibi sayı: bölme, sonraki işarete kadar bekle
      if (m[0][0] === '.' && (ABBR.test(head) || /\d\.$/.test(head) && /^\d/.test(this.buf.slice(end)))) {
        const next = /[.!?…]+["'”’)]?(\s+)|\n+/.exec(this.buf.slice(end));
        if (!next) break;
        const end2 = end + next.index + next[0].length;
        out.push(this.buf.slice(0, end2).trim());
        this.buf = this.buf.slice(end2);
        continue;
      }
      if (candidate) out.push(candidate);
      this.buf = this.buf.slice(end);
    }
    return out.filter((s) => /[\p{L}\p{N}]/u.test(s));
  }

  /** Akış bitince kalan metin. */
  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = '';
    return rest && /[\p{L}\p{N}]/u.test(rest) ? [rest] : [];
  }
}
