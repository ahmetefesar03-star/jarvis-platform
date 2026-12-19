import { bestMatch, defineSkill, type WindowOp } from '@jarvis/core';

const OPS: WindowOp[] = ['one_getir', 'buyut', 'kucult', 'eski_haline', 'kapat', 'sola_yasla', 'saga_yasla', 'tam_ekran'];

export default defineSkill({
  id: 'pencere',
  ad: 'Pencere yönetimi',
  aciklama: 'Açık pencereleri listeler; öne getirir, büyütür, küçültür, ekranın yarısına yaslar, kapatır.',
  platformlar: ['masaustu'],
  risk: 'guvenli',
  gerekir: ['windows'],
  araclar: [
    {
      name: 'pencereleri_listele',
      description: 'Açık pencereleri (başlık ve uygulama) listeler. İlk sıradaki en öndeki penceredir.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async run(_a, ctx) {
        if (!ctx.host.windows) return { ok: false, error: 'Bu cihazda pencere yönetimi yok.' };
        const list = await ctx.host.windows.list(ctx.signal);
        return { ok: true, result: list.slice(0, 25).map((w) => ({ baslik: w.title.slice(0, 100), uygulama: w.process, durum: w.state })) };
      },
    },
    {
      name: 'pencere_islem',
      description: 'Bir pencereye işlem uygular. "hedef" verilmezse en öndeki pencereye (JARVIS hariç) uygulanır. kapat: pencereyi düzgünce kapatır.',
      parameters: {
        type: 'object',
        properties: {
          islem: { type: 'string', enum: OPS },
          hedef: { type: 'string', description: 'Uygulama adı ya da pencere başlığından bir parça, ör. "Chrome", "Word", "rapor"' },
        },
        required: ['islem'],
        additionalProperties: false,
      },
      async run(a: { islem: WindowOp; hedef?: string }, ctx) {
        const wc = ctx.host.windows;
        if (!wc) return { ok: false, error: 'Bu cihazda pencere yönetimi yok.' };
        if (!OPS.includes(a.islem)) return { ok: false, error: 'Bilinmeyen işlem.' };
        const list = await wc.list(ctx.signal);
        if (!list.length) return { ok: false, error: 'Açık pencere yok.' };
        let target = list.find((w) => w.top) ?? list[0]!;
        if (a.hedef) {
          const m = bestMatch(list, a.hedef, (w) => [w.process, w.title, ...w.title.split(/ [-–—|] /)], { min: 60 });
          if (!m.best) return { ok: false, error: `"${a.hedef}" penceresi bulunamadı. Açık pencereler: ${list.slice(0, 10).map((w) => w.process).join(', ')}.` };
          target = m.best;
        }
        await wc.act(target.id, a.islem, ctx.signal);
        return { ok: true, result: `${target.process} penceresi: ${a.islem.replace('_', ' ')} yapıldı.` };
      },
    },
    {
      name: 'masaustunu_goster',
      description: 'Bütün pencereleri küçültüp masaüstünü gösterir (bir daha çağrılınca geri getirir).',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async run(_a, ctx) {
        if (!ctx.host.windows) return { ok: false, error: 'Bu cihazda pencere yönetimi yok.' };
        await ctx.host.windows.showDesktop(ctx.signal);
        return { ok: true, result: 'Masaüstü gösterildi.' };
      },
    },
  ],
});
