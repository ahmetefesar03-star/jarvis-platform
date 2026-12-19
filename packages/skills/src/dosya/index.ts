import { bestMatch, canOpenFile, canTrash, defineSkill, extOf, fold, type FileHit, type FolderKey } from '@jarvis/core';

const FOLDERS: FolderKey[] = ['hepsi', 'masaustu', 'belgeler', 'indirilenler', 'resimler', 'muzik', 'videolar'];

const TYPES: Record<string, string[]> = {
  belge: ['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pdf'],
  pdf: ['pdf'],
  tablo: ['xls', 'xlsx', 'ods', 'csv'],
  sunum: ['ppt', 'pptx', 'odp', 'key'],
  resim: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'bmp', 'svg'],
  video: ['mp4', 'mkv', 'mov', 'avi', 'webm'],
  muzik: ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac'],
  arsiv: ['zip', 'rar', '7z', 'tar', 'gz'],
};

const shortPath = (p: string, home: string) => (p.toLowerCase().startsWith(home.toLowerCase()) ? '~' + p.slice(home.length) : p);

function out(h: FileHit, home: string) {
  return { ad: h.name, yol: h.path, kisa_yol: shortPath(h.path, home), klasor: h.dir, degisti: h.modified?.slice(0, 10), boyut_kb: h.size !== undefined ? Math.round(h.size / 1024) : undefined };
}

export default defineSkill({
  id: 'dosya',
  ad: 'Dosyalar',
  aciklama: 'Kullanıcı klasörlerinde (Masaüstü, Belgeler, İndirilenler...) dosya arar, açar; onayla geri dönüşüm kutusuna taşır.',
  platformlar: ['masaustu'],
  risk: 'guvenli',
  gerekir: ['files'],
  araclar: [
    {
      name: 'dosya_ara',
      description: 'Dosya ya da klasörü adıyla arar (yazım hatası tolere edilir). Ad verilmezse türe/klasöre göre en son değişenleri listeler ("en son indirdiğim pdf"). Sonuçtaki "yol" ile dosya_ac çağrılabilir.',
      parameters: {
        type: 'object',
        properties: {
          ad: { type: 'string', description: 'Dosya adından bir parça, ör. "kira sözleşmesi", "ödev"' },
          tur: { type: 'string', enum: Object.keys(TYPES) },
          klasor: { type: 'string', enum: FOLDERS },
          en_yeni: { type: 'boolean', description: 'Sonuçları en son değişene göre sırala' },
        },
        additionalProperties: false,
      },
      async run(a: { ad?: string; tur?: string; klasor?: FolderKey; en_yeni?: boolean }, ctx) {
        const fs = ctx.host.files;
        if (!fs) return { ok: false, error: 'Bu cihazda dosya araması yok.' };
        const folder = FOLDERS.includes(a.klasor as FolderKey) ? a.klasor! : 'hepsi';
        let hits = await fs.walk(folder, ctx.signal);
        const exts = a.tur ? TYPES[a.tur] : undefined;
        if (exts) hits = hits.filter((h) => !h.dir && exts.includes(extOf(h.name)));
        const name = String(a.ad ?? '').trim();
        let list: FileHit[];
        if (name) {
          const q = fold(name);
          const words = q.split(' ').filter((w) => w.length >= 2);
          // Önce: adın bütün kelimelerini içerenler; yoksa benzerlik
          const contains = hits.filter((h) => { const f = fold(h.name); return words.length > 0 && words.every((w) => f.includes(w)); });
          if (contains.length) list = contains;
          else {
            const m = bestMatch(hits, name, (h) => [h.name.replace(/\.[^.]+$/, '')], { min: 60 });
            list = m.best ? m.near.filter((h) => h) : [];
          }
        } else list = hits;
        if (a.en_yeni || !name) list = [...list].sort((x, y) => (y.modified ?? '').localeCompare(x.modified ?? ''));
        if (!list.length) return { ok: false, error: `Eşleşen dosya bulunamadı${name ? `: "${name}"` : ''}.` };
        return { ok: true, result: { bulunan: list.length, ilk: list.slice(0, 8).map((h) => out(h, fs.home)) } };
      },
    },
    {
      name: 'dosya_ac',
      description: 'Dosyayı ya da klasörü varsayılan programla açar (yol dosya_ara sonucundan gelmeli). Programlar/betikler güvenlik için açılmaz.',
      parameters: { type: 'object', properties: { yol: { type: 'string' } }, required: ['yol'], additionalProperties: false },
      async run(a: { yol: string }, ctx) {
        const fs = ctx.host.files;
        if (!fs) return { ok: false, error: 'Bu cihazda dosya açılamıyor.' };
        const v = canOpenFile(String(a.yol ?? ''));
        if (!v.ok) return { ok: false, error: v.reason! };
        await fs.open(a.yol);
        return { ok: true, result: `${a.yol.split(/[\\/]/).pop()} açıldı.` };
      },
    },
    {
      name: 'dosya_sil',
      description: 'Dosyayı ya da klasörü geri dönüşüm kutusuna taşır (kalıcı silmez). Yalnızca kullanıcının klasörlerinde. Yol dosya_ara sonucundan gelmeli.',
      risk: 'onay',
      parameters: { type: 'object', properties: { yol: { type: 'string' } }, required: ['yol'], additionalProperties: false },
      describe: (a: { yol: string }) => `"${String(a.yol).split(/[\\/]/).pop()}" geri dönüşüm kutusuna taşınsın mı?`,
      async run(a: { yol: string }, ctx) {
        const fs = ctx.host.files;
        if (!fs) return { ok: false, error: 'Bu cihazda dosya silinemiyor.' };
        const v = canTrash(String(a.yol ?? ''), fs.home);
        if (!v.ok) return { ok: false, error: v.reason! };
        await fs.trash(a.yol);
        return { ok: true, result: `${a.yol.split(/[\\/]/).pop()} geri dönüşüm kutusuna taşındı.` };
      },
    },
  ],
});
