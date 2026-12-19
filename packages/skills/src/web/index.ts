import { defineSkill } from '@jarvis/core';

export default defineSkill({
  id: 'web',
  ad: 'Web sitesi açma',
  aciklama: 'Bir web sitesini varsayılan tarayıcıda açar.',
  platformlar: ['mobil', 'masaustu'],
  risk: 'guvenli',
  gerekir: ['openUrl'],
  araclar: [
    {
      name: 'site_ac',
      description: 'Verilen adresi tarayıcıda açar (yalnızca http/https).',
      parameters: { type: 'object', properties: { url: { type: 'string', description: 'https:// ile başlayan adres' } }, required: ['url'], additionalProperties: false },
      async run(a: { url: string }, ctx) {
        let u: URL;
        try { u = new URL(String(a.url)); } catch { return { ok: false, error: 'Geçersiz adres.' }; }
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Yalnızca http/https adresleri açılır.' };
        if (!ctx.host.openUrl) return { ok: false, error: 'Bu cihaz site açamıyor.' };
        await ctx.host.openUrl(u.href);
        return { ok: true, result: `${u.hostname} açıldı` };
      },
    },
  ],
});
