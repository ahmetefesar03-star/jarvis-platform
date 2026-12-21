// Ekran panelleri için veri (eski JARVIS'teki gibi): sistem, hava durumu, döviz.
// Anahtar gerekmez: hava için Open-Meteo, döviz için Frankfurter (Avrupa Merkez Bankası). Yalnızca şehir adı gönderilir.
import os from 'node:os';
import { statfs } from 'node:fs/promises';

const OPEN_METEO = process.env.JARVIS_TEST_METEO_URL || 'https://api.open-meteo.com';
const GEO = process.env.JARVIS_TEST_GEO_URL || 'https://geocoding-api.open-meteo.com';
const FX = process.env.JARVIS_TEST_FX_URL || 'https://api.frankfurter.dev';

type Fetch = typeof fetch;
const getJson = async (f: Fetch, url: string): Promise<any> => {
  const r = await f(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};

let prevCpu: { idle: number; total: number } | null = null;
function cpuSample() {
  let idle = 0, total = 0;
  for (const c of os.cpus()) { const t = c.times; idle += t.idle; total += t.user + t.nice + t.sys + t.idle + t.irq; }
  return { idle, total };
}

export interface SystemInfo { cpu: number | null; ramUsed: number; ramTotal: number; diskFree: number | null; diskTotal: number | null; os: string; uptimeH: number }

export async function systemInfo(): Promise<SystemInfo> {
  const now = cpuSample();
  const cpu = prevCpu && now.total > prevCpu.total ? Math.round(100 * (1 - (now.idle - prevCpu.idle) / (now.total - prevCpu.total))) : null;
  prevCpu = now;
  let diskFree: number | null = null, diskTotal: number | null = null;
  try {
    const s = await statfs(process.platform === 'win32' ? (process.env.SystemDrive || 'C:') + '\\' : '/');
    diskFree = s.bavail * s.bsize; diskTotal = s.blocks * s.bsize;
  } catch { /* disk bilgisi yok */ }
  const name = process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : 'LINUX';
  return { cpu, ramUsed: os.totalmem() - os.freemem(), ramTotal: os.totalmem(), diskFree, diskTotal, os: `${name} · ${os.arch().toUpperCase()}`, uptimeH: Math.floor(os.uptime() / 3600) };
}

/** WMO hava kodu → Türkçe */
export function weatherText(code: number): string {
  if (code === 0) return 'Açık';
  if (code <= 2) return 'Parçalı bulutlu';
  if (code === 3) return 'Kapalı';
  if (code === 45 || code === 48) return 'Sisli';
  if (code >= 51 && code <= 57) return 'Çisenti';
  if (code >= 61 && code <= 67) return 'Yağmurlu';
  if (code >= 71 && code <= 77) return 'Karlı';
  if (code >= 80 && code <= 82) return 'Sağanak';
  if (code >= 85 && code <= 86) return 'Kar sağanağı';
  if (code >= 95) return 'Fırtına';
  return '—';
}

export interface Weather { city: string; temp: number; min: number; max: number; desc: string; wind: number; humidity: number }
const geoCache = new Map<string, { name: string; lat: number; lon: number }>();

export async function weather(city: string, f: Fetch = fetch): Promise<Weather> {
  const q = city.trim().slice(0, 60) || 'İstanbul';
  let place = geoCache.get(q.toLocaleLowerCase('tr-TR'));
  if (!place) {
    const g = await getJson(f, `${GEO}/v1/search?name=${encodeURIComponent(q)}&count=1&language=tr&format=json`);
    const r = g?.results?.[0];
    if (!r) throw new Error(`"${q}" bulunamadı`);
    place = { name: String(r.name), lat: Number(r.latitude), lon: Number(r.longitude) };
    geoCache.set(q.toLocaleLowerCase('tr-TR'), place);
  }
  const w = await getJson(f, `${OPEN_METEO}/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`);
  return {
    city: place.name,
    temp: Math.round(w.current.temperature_2m),
    min: Math.round(w.daily.temperature_2m_min[0]),
    max: Math.round(w.daily.temperature_2m_max[0]),
    desc: weatherText(Number(w.current.weather_code)),
    wind: Math.round(w.current.wind_speed_10m),
    humidity: Math.round(w.current.relative_humidity_2m),
  };
}

export interface Rates { date: string; rates: { code: string; ad: string; tl: number }[]; usdSeries: number[] }

export async function rates(f: Fetch = fetch): Promise<Rates> {
  const latest = await getJson(f, `${FX}/v1/latest?base=TRY&symbols=USD,EUR,GBP`);
  const names: Record<string, string> = { USD: 'DOLAR', EUR: 'EURO', GBP: 'STERLİN' };
  const list = ['USD', 'EUR', 'GBP'].filter((c) => latest.rates?.[c]).map((c) => ({ code: c, ad: names[c]!, tl: Math.round((1 / latest.rates[c]) * 100) / 100 }));
  let usdSeries: number[] = [];
  try {
    const from = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
    const s = await getJson(f, `${FX}/v1/${from}..?base=USD&symbols=TRY`);
    usdSeries = Object.keys(s.rates ?? {}).sort().map((d) => Number(s.rates[d].TRY)).filter(Number.isFinite);
  } catch { /* grafik olmadan da olur */ }
  return { date: String(latest.date ?? ''), rates: list, usdSeries };
}
