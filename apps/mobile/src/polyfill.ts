// Şifreleme kütüphanesi güvenli rastgele sayı ister; React Native'de bunu expo-crypto (işletim sistemi) sağlar.
// Diğer modüllerden ÖNCE yüklenmelidir (index.ts'de ilk içe aktarma).
import { getRandomValues } from 'expo-crypto';

const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (!g.crypto) g.crypto = {};
if (typeof g.crypto.getRandomValues !== 'function') g.crypto.getRandomValues = getRandomValues;
