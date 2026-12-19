import { defineSkill } from '@jarvis/core';

export default defineSkill({
  id: 'ekran-goruntusu',
  ad: 'Ekran görüntüsü',
  aciklama: 'Ekran görüntüsü alıp Resimler\\JARVIS klasörüne kaydeder; hiçbir yere göndermez.',
  platformlar: ['masaustu'],
  risk: 'guvenli',
  gerekir: ['screenshot'],
  araclar: [
    {
      name: 'ekran_goruntusu_al',
      description: 'Ekranın görüntüsünü alır ve bilgisayara PNG olarak kaydeder. Görüntü yapay zekâya ya da internete gönderilmez; yalnızca kaydedilir.',
      parameters: { type: 'object', properties: { ac: { type: 'boolean', description: 'Kaydettikten sonra görüntüyü aç' } }, additionalProperties: false },
      async run(a: { ac?: boolean }, ctx) {
        if (!ctx.host.screenshot) return { ok: false, error: 'Bu cihazda ekran görüntüsü alınamıyor.' };
        const r = await ctx.host.screenshot.capture();
        if (a.ac && ctx.host.files) await ctx.host.files.open(r.path);
        return { ok: true, result: `Ekran görüntüsü kaydedildi: ${r.path} (${r.width}×${r.height}).` };
      },
    },
  ],
});
