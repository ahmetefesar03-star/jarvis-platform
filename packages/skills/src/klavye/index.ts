import { defineSkill } from '@jarvis/core';

/**
 * Klavye: öndeki pencereye yazı yazar. Mesaj gönderebileceği için her seferinde onay ister.
 * Şifre kutusu, kart bilgisi ve banka/ödeme sayfalarında çekirdek yazmayı her durumda engeller.
 */
export default defineSkill({
  id: 'klavye',
  ad: 'Klavyeyle yazma',
  aciklama: 'Öndeki pencereye yazı yazar (ör. arama kutusu, not). Şifre, kart ve banka sayfalarında asla yazmaz.',
  platformlar: ['masaustu'],
  risk: 'onay',
  gerekir: ['keyboard'],
  araclar: [
    {
      name: 'klavye_yaz',
      description: 'Öndeki pencerede imlecin olduğu yere yazı yazar; istenirse sonunda Enter basar. Yazı JARVIS penceresine değil, önündeki başka pencereye gider: gerekirse önce pencere_islem ile o pencereyi öne getir.',
      parameters: {
        type: 'object',
        properties: { metin: { type: 'string' }, enter: { type: 'boolean', description: 'Sonunda Enter basılsın mı (mesaj gönderebilir)' } },
        required: ['metin'],
        additionalProperties: false,
      },
      describe: (a: { metin: string; enter?: boolean }) => `Öndeki pencereye "${String(a.metin).slice(0, 60)}" yazılsın${a.enter ? ' ve Enter basılsın' : ''} mı?`,
      typesText: (a: { metin: string }) => String(a.metin ?? ''),
      async run(a: { metin: string; enter?: boolean }, ctx) {
        const t = String(a.metin ?? '').slice(0, 2000);
        if (!t) return { ok: false, error: 'Yazılacak metin boş.' };
        await ctx.host.keyboard!.type(t, { enter: a.enter === true }, ctx.signal);
        return { ok: true, result: `Yazıldı (${t.length} karakter${a.enter ? ', Enter' : ''}).` };
      },
    },
  ],
});
