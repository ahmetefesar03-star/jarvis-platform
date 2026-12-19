import { bestMatch, defineSkill, PROTECTED_PROCESSES, type RunningApp, type ToolContext } from '@jarvis/core';

const KIND_RANK: Record<string, number> = { uygulama: 5, kısayol: 4, program: 3, 'Steam oyunu': 3, 'Windows aracı': 2, masaüstü: 1 };

/** Çalışan uygulamalardan ada uyanları bulur (işlem adı, ürün adı, pencere başlığı). */
async function findRunning(name: string, ctx: ToolContext) {
  const all = (await ctx.host.apps!.running(ctx.signal)).filter((r) => !PROTECTED_PROCESSES.test(r.process));
  const m = bestMatch(all, name, (r) => [r.product || r.process, r.process, r.title], { min: 62 });
  if (!m.best) return { list: [] as RunningApp[], near: m.near };
  // Aynı uygulamanın bütün pencereleri/işlemleri (ör. birden fazla Chrome penceresi)
  const proc = m.best.process.toLowerCase();
  return { list: all.filter((r) => r.process.toLowerCase() === proc), near: m.near };
}

const label = (r: RunningApp) => r.product || r.process;

export default defineSkill({
  id: 'uygulama',
  ad: 'Uygulama aç/kapat',
  aciklama: 'Bilgisayardaki uygulamaları, oyunları ve kısayolları adıyla açar; açık uygulamaları kapatır.',
  platformlar: ['masaustu'],
  risk: 'guvenli',
  gerekir: ['apps'],
  araclar: [
    {
      name: 'uygulama_ac',
      description: 'Bilgisayardaki herhangi bir uygulamayı, oyunu, kısayolu ya da masaüstündeki klasörü adıyla açar (Başlat menüsü, masaüstü, Steam taranır; yazım/duyma hatalarını tolere eder). Adı kullanıcının söylediği gibi ver.',
      parameters: { type: 'object', properties: { ad: { type: 'string', description: 'Ör. "Chrome", "vatsap", "GTA 5", "Ödevler klasörü"' } }, required: ['ad'], additionalProperties: false },
      async run(a: { ad: string }, ctx) {
        const apps = ctx.host.apps;
        if (!apps) return { ok: false, error: 'Bu cihazda uygulama açılamıyor.' };
        const name = String(a.ad ?? '').slice(0, 80);
        let list = await apps.index(ctx.signal);
        let m = bestMatch(list, name, (e) => [e.name], { rank: (e) => KIND_RANK[e.kind] ?? 0 });
        if (!m.best) { // yeni kurulmuş olabilir
          list = await apps.index(ctx.signal, true);
          m = bestMatch(list, name, (e) => [e.name], { rank: (e) => KIND_RANK[e.kind] ?? 0 });
        }
        if (!m.best) return { ok: false, error: `"${name}" bulunamadı. Benzer adlar: ${m.near.map((e) => e.name).join(', ') || 'yok'}. Kullanıcı bunlardan birini kastettiyse o adla tekrar dene.` };
        await apps.launch(m.best);
        return { ok: true, result: `${m.best.name} açıldı (${m.best.kind}).` };
      },
    },
    {
      name: 'uygulama_kapat',
      description: 'Açık bir uygulamayı düzgünce kapatır (kaydedilmemiş iş varsa uygulama kendisi sorar). Kapanmazsa söyler; zorla kapatmak için uygulama_zorla_kapat kullanılır.',
      parameters: { type: 'object', properties: { ad: { type: 'string', description: 'Ör. "Chrome", "Spotify", "Discord"' } }, required: ['ad'], additionalProperties: false },
      async run(a: { ad: string }, ctx) {
        if (!ctx.host.apps) return { ok: false, error: 'Bu cihazda uygulama kapatılamıyor.' };
        const { list, near } = await findRunning(String(a.ad ?? ''), ctx);
        if (!list.length) return { ok: false, error: `Açık bir "${a.ad}" bulunamadı. Açık olanlar: ${near.map(label).join(', ') || 'yok'}.` };
        const { stillRunning } = await ctx.host.apps.close(list.map((r) => r.pid), ctx.signal);
        if (stillRunning.length) return { ok: true, result: `${label(list[0]!)} kapanmadı (kaydetme sorusu bekliyor olabilir). Kullanıcı isterse zorla kapatılabilir.` };
        return { ok: true, result: `${label(list[0]!)} kapatıldı.` };
      },
    },
    {
      name: 'uygulama_zorla_kapat',
      description: 'Yanıt vermeyen ya da düzgün kapanmayan uygulamayı zorla kapatır. Kaydedilmemiş iş kaybolur.',
      risk: 'onay',
      parameters: { type: 'object', properties: { ad: { type: 'string' } }, required: ['ad'], additionalProperties: false },
      describe: (a: { ad: string }) => `${a.ad} zorla kapatılsın mı? Kaydedilmemiş işler kaybolur.`,
      async run(a: { ad: string }, ctx) {
        if (!ctx.host.apps) return { ok: false, error: 'Bu cihazda uygulama kapatılamıyor.' };
        const { list, near } = await findRunning(String(a.ad ?? ''), ctx);
        if (!list.length) return { ok: false, error: `Açık bir "${a.ad}" bulunamadı. Açık olanlar: ${near.map(label).join(', ') || 'yok'}.` };
        await ctx.host.apps.kill(list.map((r) => r.pid), ctx.signal);
        return { ok: true, result: `${label(list[0]!)} zorla kapatıldı.` };
      },
    },
  ],
});
