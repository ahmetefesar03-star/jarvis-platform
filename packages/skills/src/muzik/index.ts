import { defineSkill, type MediaKey } from '@jarvis/core';

const KEYS: MediaKey[] = ['oynat_duraklat', 'sonraki', 'onceki', 'durdur'];

export default defineSkill({
  id: 'muzik',
  ad: 'Müzik',
  aciklama: 'Çalan müziği/videoyu duraklatır, sonraki/önceki parçaya geçer; Spotify ya da YouTube Music\'te şarkı açar.',
  platformlar: ['masaustu'],
  risk: 'guvenli',
  gerekir: ['audio', 'openUrl'],
  araclar: [
    {
      name: 'medya_kontrol',
      description: 'Bilgisayarda çalan müzik/video için medya tuşu: oynat_duraklat, sonraki, onceki, durdur. Spotify, YouTube, tarayıcı hepsinde çalışır.',
      parameters: { type: 'object', properties: { islem: { type: 'string', enum: KEYS } }, required: ['islem'], additionalProperties: false },
      async run(a: { islem: MediaKey }, ctx) {
        if (!ctx.host.audio) return { ok: false, error: 'Bu cihazda medya kontrolü yok.' };
        if (!KEYS.includes(a.islem)) return { ok: false, error: 'Bilinmeyen işlem.' };
        await ctx.host.audio.media(a.islem, ctx.signal);
        return { ok: true, result: `Yapıldı: ${a.islem.replace('_', '/')}.` };
      },
    },
    {
      name: 'muzik_ac',
      description: 'Şarkı, sanatçı ya da çalma listesi arar ve açar. uygulama: "spotify" (kuruluysa) ya da "youtube" (YouTube Music, tarayıcıda). Kullanıcı belirtmezse spotify dene.',
      parameters: {
        type: 'object',
        properties: { sorgu: { type: 'string', description: 'Ör. "Tarkan Şımarık", "lo-fi çalışma müziği"' }, uygulama: { type: 'string', enum: ['spotify', 'youtube'] } },
        required: ['sorgu'],
        additionalProperties: false,
      },
      async run(a: { sorgu: string; uygulama?: 'spotify' | 'youtube' }, ctx) {
        const q = String(a.sorgu ?? '').trim().slice(0, 150);
        if (!q) return { ok: false, error: 'Ne çalınacağı söylenmedi.' };
        if (!ctx.host.openUrl) return { ok: false, error: 'Bu cihaz bağlantı açamıyor.' };
        if ((a.uygulama ?? 'spotify') === 'spotify' && ctx.host.apps) {
          const list = await ctx.host.apps.index(ctx.signal);
          if (list.some((e) => /spotify/i.test(e.name))) {
            await ctx.host.openUrl(`spotify:search:${encodeURIComponent(q)}`);
            return { ok: true, result: `Spotify'da "${q}" arandı. Çalmaya başlamazsa kullanıcı ilk sonuca tıklayabilir ya da "oynat" diyebilir.` };
          }
        }
        await ctx.host.openUrl(`https://music.youtube.com/search?q=${encodeURIComponent(q)}`);
        return { ok: true, result: `YouTube Music'te "${q}" arandı.` };
      },
    },
  ],
});
