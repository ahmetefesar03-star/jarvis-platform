import { defineSkill } from '@jarvis/core';

/** Komut satırı: yalnızca masaüstünde, her çalıştırmada onay (tam yetki kapalıysa). */
export default defineSkill({
  id: 'komut',
  ad: 'Komut satırı',
  aciklama: 'Bilgisayarda PowerShell komutu çalıştırır.',
  platformlar: ['masaustu'],
  risk: 'onay',
  gerekir: ['runCommand'],
  varsayilanAcik: true,
  araclar: [
    {
      name: 'komut_calistir',
      description: 'PowerShell komutu çalıştırır. Önce doğrudan araçları dene; yalnızca onlar yetmezse kullan.',
      parameters: {
        type: 'object',
        properties: { komut: { type: 'string', description: 'Çalıştırılacak PowerShell komutu' }, aciklama: { type: 'string', description: 'Kullanıcıya okunacak kısa açıklama' } },
        required: ['komut', 'aciklama'],
        additionalProperties: false,
      },
      describe: (a: { komut: string; aciklama: string }) => `${a.aciklama || 'Komut çalıştırılsın mı'}?`.replace(/\?\?$/, '?'),
      async run(a: { komut: string }, ctx) {
        if (!ctx.host.runCommand) return { ok: false, error: 'Bu cihazda komut çalıştırılamaz.' };
        const r = await ctx.host.runCommand(String(a.komut).slice(0, 4000), ctx.signal);
        return r.code === 0 ? { ok: true, result: r.stdout.slice(0, 6000) } : { ok: false, error: (r.stderr || r.stdout || `Çıkış kodu ${r.code}`).slice(0, 3000) };
      },
    },
  ],
});
