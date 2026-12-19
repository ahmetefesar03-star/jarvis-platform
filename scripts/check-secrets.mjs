// Git'e girecek dosyalarda anahtar/şifre benzeri bir şey var mı diye bakar. Bulursa hata verir.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PATTERNS = [
  [/sk-ant-[A-Za-z0-9_-]{20,}/, 'Anthropic anahtarı'],
  [/sk-[A-Za-z0-9]{32,}/, 'OpenAI/ElevenLabs tipi anahtar'],
  [/gsk_[A-Za-z0-9]{20,}/, 'Groq anahtarı'],
  [/AIza[0-9A-Za-z_-]{35}/, 'Google anahtarı'],
  [/s2_[A-Za-z0-9]{20,}/, 'Abacus anahtarı'],
  [/xi-api-key\s*[:=]\s*['"][A-Za-z0-9]{20,}/i, 'ElevenLabs anahtarı'],
  [/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, 'Özel anahtar'],
  [/(password|şifre|secret|token)\s*[:=]\s*['"][^'"\s]{12,}['"]/i, 'Koda yazılmış şifre/gizli değer'],
];
let files;
try {
  files = execSync('git ls-files --cached --others --exclude-standard', { encoding: 'utf8' }).split('\n').filter(Boolean);
} catch {
  console.error('git deposu değil; tarama atlandı.');
  process.exit(0);
}
let bad = 0;
for (const f of files) {
  if (/\.(png|jpe?g|gif|ico|webp|mp3|wav|ttf|woff2?)$/i.test(f) || f.endsWith('check-secrets.mjs')) continue;
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  for (const [re, what] of PATTERNS) {
    const m = re.exec(text);
    if (m && !/örnek|example|placeholder|xxxx|<[^>]+>/i.test(text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40))) {
      console.error(`✗ ${f}: ${what} olabilir (satır ${text.slice(0, m.index).split('\n').length})`);
      bad++;
    }
  }
}
if (bad) { console.error(`\n${bad} şüpheli bulgu. Anahtarları .env / .dev.vars / wrangler secret'a taşıyın.`); process.exit(1); }
console.log(`✓ ${files.length} dosya tarandı, anahtar bulunmadı.`);
