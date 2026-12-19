import { defineSkill, type KeyValueStore } from '@jarvis/core';

interface Not { id: string; metin: string; tarih: string }
const KEY = 'notlar.v1';

async function load(s: KeyValueStore): Promise<Not[]> {
  try { const v = JSON.parse((await s.get(KEY)) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

export default defineSkill({
  id: 'notlar',
  ad: 'Notlar',
  aciklama: 'Sesli not alır, okur ve siler (cihazda saklanır).',
  platformlar: ['mobil', 'masaustu'],
  risk: 'guvenli',
  araclar: [
    {
      name: 'not_ekle',
      description: 'Kullanıcının söylediği notu kaydeder.',
      parameters: { type: 'object', properties: { metin: { type: 'string', description: 'Not metni' } }, required: ['metin'], additionalProperties: false },
      async run(a: { metin: string }, ctx) {
        const metin = String(a.metin ?? '').trim().slice(0, 2000);
        if (!metin) return { ok: false, error: 'Not boş.' };
        const all = await load(ctx.host.storage);
        const n: Not = { id: Math.random().toString(36).slice(2, 8), metin, tarih: new Date().toISOString() };
        all.push(n);
        await ctx.host.storage.set(KEY, JSON.stringify(all.slice(-500)));
        return { ok: true, result: { kaydedildi: n.id } };
      },
    },
    {
      name: 'notlari_listele',
      description: 'Kayıtlı notları (en yeniler önce) listeler; arama kelimesi verilebilir.',
      parameters: { type: 'object', properties: { ara: { type: 'string', description: 'İsteğe bağlı arama kelimesi' } }, additionalProperties: false },
      async run(a: { ara?: string }, ctx) {
        const q = String(a.ara ?? '').toLocaleLowerCase('tr-TR');
        const all = (await load(ctx.host.storage)).filter((n) => !q || n.metin.toLocaleLowerCase('tr-TR').includes(q));
        return { ok: true, result: all.slice(-20).reverse() };
      },
    },
    {
      name: 'not_sil',
      description: 'Kimliği verilen notu siler.',
      risk: 'onay',
      parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
      describe: (a: { id: string }) => `"${a.id}" numaralı not silinsin mi?`,
      async run(a: { id: string }, ctx) {
        const all = await load(ctx.host.storage);
        const rest = all.filter((n) => n.id !== a.id);
        if (rest.length === all.length) return { ok: false, error: 'Böyle bir not yok.' };
        await ctx.host.storage.set(KEY, JSON.stringify(rest));
        return { ok: true, result: 'silindi' };
      },
    },
  ],
});
