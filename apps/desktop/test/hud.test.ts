import { describe, expect, it } from 'vitest';
import { rates, weather, weatherText } from '../src/main/hud.js';

const fake = (routes: Record<string, unknown>) => (async (u: string) => {
  const k = Object.keys(routes).find((p) => String(u).includes(p));
  return k ? Response.json(routes[k]) : new Response('yok', { status: 404 });
}) as unknown as typeof fetch;

describe('ekran verileri', () => {
  it('hava kodunu Türkçeye çevirir', () => {
    expect(weatherText(0)).toBe('Açık');
    expect(weatherText(63)).toBe('Yağmurlu');
    expect(weatherText(95)).toBe('Fırtına');
  });
  it('şehri bulup havayı getirir', async () => {
    const w = await weather('Ankara', fake({
      '/v1/search': { results: [{ name: 'Ankara', latitude: 39.9, longitude: 32.8 }] },
      '/v1/forecast': { current: { temperature_2m: 4.4, weather_code: 3, wind_speed_10m: 3.2, relative_humidity_2m: 84 }, daily: { temperature_2m_max: [8.1], temperature_2m_min: [-1.2] } },
    }));
    expect(w).toEqual({ city: 'Ankara', temp: 4, min: -1, max: 8, desc: 'Kapalı', wind: 3, humidity: 84 });
  });
  it('olmayan şehirde anlaşılır hata verir', async () => {
    await expect(weather('Xyzabc', fake({ '/v1/search': { results: [] } }))).rejects.toThrow('"Xyzabc" bulunamadı');
  });
  it('kurları TL olarak verir', async () => {
    const r = await rates(fake({ '/v1/latest': { date: '2026-12-18', rates: { USD: 0.02, EUR: 0.0181, GBP: 0.0152 } }, '..': { rates: { '2026-12-17': { TRY: 51 }, '2026-12-18': { TRY: 51.4 } } } }));
    expect(r.rates.map((x) => [x.ad, x.tl])).toEqual([['DOLAR', 50], ['EURO', 55.25], ['STERLİN', 65.79]]);
    expect(r.usdSeries).toEqual([51, 51.4]);
  });
});
