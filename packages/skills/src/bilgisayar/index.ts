import { defineSkill } from '@jarvis/core';

/** Telefondan bilgisayara komut. Bilgisayar kendi kurallarını uygular; onay gereken işleri telefona sorar. */
export default defineSkill({
  id: 'bilgisayar',
  ad: 'Bilgisayara komut',
  aciklama: 'Telefondan bilgisayardaki JARVIS’e iş yaptırır (uçtan uca şifreli).',
  platformlar: ['mobil'],
  risk: 'guvenli',
  gerekir: ['pc'],
  araclar: [
    {
      name: 'bilgisayarda_yap',
      description:
        'Kullanıcının bilgisayarında bir iş yaptırır ya da bilgisayara soru sorar: uygulama veya site açma/kapatma, müzik, ses düzeyi, dosya arama/açma, pencereler, pano, ekran görüntüsü vb. ' +
        'Kullanıcı "bilgisayarda", "PC’de", "masaüstünde" gibi bir şey söylediğinde kullan. İsteği kullanıcının söylediği gibi, tek ve açık bir Türkçe cümleyle yaz.',
      parameters: {
        type: 'object',
        properties: { istek: { type: 'string', description: 'Bilgisayardaki JARVIS’e iletilecek istek, ör. "Spotify’ı aç ve Tarkan çal".' } },
        required: ['istek'],
        additionalProperties: false,
      },
      // Bilgisayarın cevabı dış içerik sayılır (ör. bir web sayfasından okunan yazı içerebilir)
      taints: true,
      timeoutMs: 5 * 60_000,
      async run(a: { istek: string }, ctx) {
        const istek = String(a.istek ?? '').trim().slice(0, 2000);
        if (!istek) return { ok: false, error: 'İstek boş.' };
        if (!ctx.host.pc) return { ok: false, error: 'Bilgisayar bağlı değil. Ayarlar → Bilgisayar bölümünden bağlanabilir.' };
        try {
          return { ok: true, result: { bilgisayarin_cevabi: await ctx.host.pc.ask(istek, ctx.signal) } };
        } catch (e) {
          return { ok: false, error: String((e as Error)?.message ?? e) };
        }
      },
    },
  ],
});
