import { defineSkill } from '@jarvis/core';

export default defineSkill({
  id: 'saat',
  ad: 'Saat ve tarih',
  aciklama: 'Şu anki saati ve tarihi söyler.',
  platformlar: ['mobil', 'masaustu'],
  risk: 'guvenli',
  araclar: [
    {
      name: 'saat_kac',
      description: 'Şu anki tarih ve saati verir (Türkiye saati).',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async run() {
        const d = new Date();
        const f = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
        return { ok: true, result: f.format(d) };
      },
    },
  ],
});
