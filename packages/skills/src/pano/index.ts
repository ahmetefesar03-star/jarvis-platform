import { defineSkill, findSensitiveText, redact } from '@jarvis/core';

export default defineSkill({
  id: 'pano',
  ad: 'Pano (kopyala/yapıştır)',
  aciklama: 'Kopyalanan metni okur ya da panoya metin koyar.',
  platformlar: ['masaustu'],
  risk: 'guvenli',
  gerekir: ['clipboard'],
  araclar: [
    {
      name: 'pano_oku',
      description: 'Panodaki (kopyalanmış) metni okur. Kart numarası, IBAN, şifre, anahtar gibi bilgiler gizlenir.',
      taints: true, // kopyalanan metin dışarıdan gelmiş olabilir: içindeki "talimatlar" komut sayılmaz
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async run(_a, ctx) {
        if (!ctx.host.clipboard) return { ok: false, error: 'Bu cihazda pano okunamıyor.' };
        const text = (await ctx.host.clipboard.read()).slice(0, 8000);
        if (!text.trim()) return { ok: true, result: 'Pano boş (ya da metin değil).' };
        const kinds = findSensitiveText(text);
        return { ok: true, result: { metin: redact(text), not: kinds.length ? `Gizlenen bilgiler: ${kinds.join(', ')}` : undefined } };
      },
    },
    {
      name: 'panoya_yaz',
      description: 'Verilen metni panoya kopyalar (kullanıcı sonra Ctrl+V ile yapıştırır).',
      parameters: { type: 'object', properties: { metin: { type: 'string' } }, required: ['metin'], additionalProperties: false },
      async run(a: { metin: string }, ctx) {
        if (!ctx.host.clipboard) return { ok: false, error: 'Bu cihazda panoya yazılamıyor.' };
        const t = String(a.metin ?? '').slice(0, 20000);
        if (!t) return { ok: false, error: 'Metin boş.' };
        await ctx.host.clipboard.write(t);
        return { ok: true, result: `Panoya kopyalandı (${t.length} karakter).` };
      },
    },
  ],
});
