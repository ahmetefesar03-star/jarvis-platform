import { defineSkill } from '@jarvis/core';

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export default defineSkill({
  id: 'ses',
  ad: 'Ses seviyesi',
  aciklama: 'Bilgisayarın ses seviyesini söyler, ayarlar, açar/kısar, sessize alır.',
  platformlar: ['masaustu'],
  risk: 'guvenli',
  gerekir: ['audio'],
  araclar: [
    {
      name: 'ses_ayarla',
      description: 'Ses seviyesini ayarlar. "sesi yüzde 30 yap" → seviye:30; "sesi aç/biraz aç" → degisim:+10; "kıs" → degisim:-10; "sessize al" → sessiz:true; "sesi geri aç" → sessiz:false. Hiçbiri verilmezse yalnızca şu anki seviyeyi söyler.',
      parameters: {
        type: 'object',
        properties: {
          seviye: { type: 'integer', minimum: 0, maximum: 100 },
          degisim: { type: 'integer', minimum: -100, maximum: 100, description: 'Göreli değişim, ör. +10 / -20' },
          sessiz: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      async run(a: { seviye?: number; degisim?: number; sessiz?: boolean }, ctx) {
        const audio = ctx.host.audio;
        if (!audio) return { ok: false, error: 'Bu cihazda ses ayarı yapılamıyor.' };
        const now = await audio.get(ctx.signal);
        let level: number | undefined;
        if (typeof a.seviye === 'number') level = clamp(a.seviye);
        else if (typeof a.degisim === 'number') level = clamp(now.level + a.degisim);
        let muted = typeof a.sessiz === 'boolean' ? a.sessiz : undefined;
        if (level !== undefined && level > 0 && muted === undefined && now.muted) muted = false; // "sesi aç" sessizi de kaldırır
        if (level === undefined && muted === undefined) return { ok: true, result: `Ses yüzde ${now.level}${now.muted ? ', sessizde' : ''}.` };
        const r = await audio.set({ level, muted }, ctx.signal);
        return { ok: true, result: `Ses yüzde ${r.level}${r.muted ? ' (sessizde)' : ''}.` };
      },
    },
  ],
});
