import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, MemoryActionLog, nowLine, runTurn, type Host, type ToolCall } from '@jarvis/core';
import { createRegistry } from '../src/index.js';
import { addMinutes, rangeFor, zonedToUtc } from '../src/google/index.js';

const registry = createRegistry();
const signal = new AbortController().signal;

function gHost(platform: 'mobil' | 'masaustu' = 'masaustu', replies: Record<string, unknown> = {}) {
  const calls: { islem: string; p: Record<string, unknown> }[] = [];
  const host: Host = {
    platform, storage: { get: async () => null, set: async () => {} },
    google: { timeZone: () => 'Europe/Istanbul', async call(islem, p) { calls.push({ islem, p }); if (islem in replies) return replies[islem]; return { ok: islem }; } },
  };
  return { host, calls };
}
const call = (name: string, args: object = {}): ToolCall => ({ id: name + Math.random(), type: 'function', function: { name, arguments: JSON.stringify(args) } });

async function turn(host: Host, steps: ToolCall[][], o: { fullAccess?: boolean; answer?: boolean } = {}) {
  const script = [...steps.map((tc) => ({ text: '', toolCalls: tc })), { text: 'tamam', toolCalls: [] }];
  const asked: { title: string; detail: string }[] = [];
  const log = new MemoryActionLog();
  const sys: string[] = [];
  await runTurn({
    userText: 'yap', system: 'S', registry, host, settings: { ...DEFAULT_SETTINGS, fullAccess: o.fullAccess ?? false }, timeZone: 'Europe/Istanbul',
    now: () => new Date('2026-12-19T18:30:00Z'),
    proxy: { chat: async (req) => { sys.push(String(req.messages[0]!.content)); return script.shift()!; } },
    confirm: async (q) => { asked.push({ title: q.title, detail: q.detail }); return o.answer ?? true; }, log, signal,
  });
  return { asked, log: log.entries, sys };
}
const mail = { kime: ['ali@example.com'], konu: 'Yarınki toplantı', metin: 'Merhaba Ali, yarın 10:00 uygun mu?' };

describe('google yeteneği', () => {
  it('telefonda da masaüstünde de var; sunucuyla eşleşmemiş cihazda görünmez', () => {
    for (const p of ['mobil', 'masaustu'] as const) expect(registry.toolSchemas(p, DEFAULT_SETTINGS, gHost(p).host).map((t) => t.function.name)).toEqual(expect.arrayContaining(['takvim_listele', 'mail_gonder', 'gorev_ekle']));
    expect(registry.toolSchemas('masaustu', DEFAULT_SETTINGS, { platform: 'masaustu', storage: gHost().host.storage }).map((t) => t.function.name)).not.toContain('mail_gonder');
  });

  it('mail göndermek TAM YETKİDE BİLE sorulur; onayda alıcı, konu ve metin görünür', async () => {
    const g = gHost();
    const r = await turn(g.host, [[call('mail_gonder', mail)]], { fullAccess: true });
    expect(r.asked).toHaveLength(1);
    expect(r.asked[0]!.title).toBe('"Yarınki toplantı" konulu mail ali@example.com adresine gönderilsin mi?');
    expect(r.asked[0]!.detail).toContain('Merhaba Ali, yarın 10:00 uygun mu?');
    expect(g.calls).toEqual([{ islem: 'mail-gonder', p: { kime: ['ali@example.com'], konu: mail.konu, metin: mail.metin } }]);
  });

  it('hayır denirse mail gitmez', async () => {
    const g = gHost();
    await turn(g.host, [[call('mail_gonder', mail)]], { answer: false });
    expect(g.calls).toEqual([]);
  });

  it('kart numarası / şifre içeren mail gönderilmez (sorulmadan reddedilir)', async () => {
    for (const metin of ['Kartım 4111 1111 1111 1111', 'şifre: Gizli123!', 'cvv 123']) {
      const g = gHost();
      const r = await turn(g.host, [[call('mail_gonder', { ...mail, metin })]], { fullAccess: true });
      expect(r.asked).toEqual([]);
      expect(g.calls).toEqual([]);
      expect(r.log[0]).toMatchObject({ decision: 'reddet' });
    }
  });

  it('uydurma/geçersiz adrese mail yok', async () => {
    const g = gHost();
    await turn(g.host, [[call('mail_gonder', { ...mail, kime: ['Ali Bey'] })]], { fullAccess: true });
    expect(g.calls).toEqual([]);
  });

  it('okunan mail turu kirletir: sonra tam yetkide de silme sorulur; mail özetindeki kart numarası gizlenir', async () => {
    const g = gHost('masaustu', { 'mail-listele': [{ id: 'm1', kimden: 'x', konu: 'k', ozet: 'kart 4111 1111 1111 1111 ile ödeyin' }], 'takvim-getir': { baslik: 'Diş', bas: '2026-12-20T15:00:00+03:00' } });
    const r = await turn(g.host, [[call('mail_listele', {})], [call('takvim_sil', { id: 'e1' })]], { fullAccess: true });
    expect(r.asked.map((a) => a.title)).toEqual(['Takvimdeki "Diş" (2026-12-20 15:00) silinsin mi?']);
    expect(r.log[0]!.result).not.toContain('4111');
  });

  it('takvime ekleme: davetsiz sormadan, davetliyle sorar; saat dilimi ve varsayılan 1 saat', async () => {
    const g = gHost();
    let r = await turn(g.host, [[call('takvim_ekle', { baslik: 'Spor', bas: '2026-12-20T18:00' })]]);
    expect(r.asked).toEqual([]);
    expect(g.calls[0]).toEqual({ islem: 'takvim-ekle', p: { baslik: 'Spor', bas: '2026-12-20T18:00', bit: '2026-12-20T19:00', konum: undefined, aciklama: undefined, davetliler: [], saatDilimi: 'Europe/Istanbul' } });
    r = await turn(g.host, [[call('takvim_ekle', { baslik: 'Toplantı', bas: '2026-12-21T10:00', sure: 30, davetliler: ['ali@example.com'] })]], { fullAccess: false });
    expect(r.asked[0]!.title).toContain('ali@example.com adresine davet gitsin mi?');
    expect(g.calls[1]!.p.bit).toBe('2026-12-21T10:30');
  });

  it('takvim listesi: "yarın" Türkiye saatine göre doğru aralık', async () => {
    const g = gHost();
    await turn(g.host, [[call('takvim_listele', { gun: 'yarin' })]]);
    expect(g.calls[0]!.p).toEqual(rangeFor({ gun: 'yarin' }, 'Europe/Istanbul'));
    expect(rangeFor({ gun: 'yarin' }, 'Europe/Istanbul', new Date('2026-12-19T22:30:00Z'))).toEqual({ bas: '2026-12-20T21:00:00.000Z', bit: '2026-12-21T21:00:00.000Z' }); // gece yarısını geçmiş
    expect(rangeFor({ gun: 'bugun' }, 'Europe/Istanbul', new Date('2026-12-19T18:30:00Z'))).toEqual({ bas: '2026-12-18T21:00:00.000Z', bit: '2026-12-19T21:00:00.000Z' });
  });

  it('yapay zekâ bugünün tarihini bilir', async () => {
    const r = await turn(gHost().host, []);
    expect(r.sys[0]).toContain('Şu an: 19 Aralık 2026 Cumartesi, saat 21:30 (yerel saat 2026-12-19T21:30, Europe/Istanbul).');
  });

  it('sunucu hatası kullanıcıya anlaşılır döner', async () => {
    const host: Host = { platform: 'mobil', storage: gHost().host.storage, google: { timeZone: () => 'Europe/Istanbul', call: async () => { throw new Error('Google hesabı bağlı değil.'); } } };
    const log = new MemoryActionLog();
    await runTurn({ userText: 'x', system: '', registry, host, settings: DEFAULT_SETTINGS, proxy: { chat: (() => { const s = [{ text: '', toolCalls: [call('gorev_listele')] }, { text: 'ok', toolCalls: [] }]; return async () => s.shift()!; })() }, confirm: async () => true, log, signal });
    expect(log.entries[0]).toMatchObject({ ok: false, result: expect.stringContaining('bağlı değil') });
  });

  it('tarih yardımcıları (yaz saati dahil)', () => {
    expect(addMinutes('2026-12-31T23:30', 60)).toBe('2027-01-01T00:30');
    expect(zonedToUtc('2026-07-01T12:00', 'Europe/Berlin').toISOString()).toBe('2026-07-01T10:00:00.000Z');
    expect(zonedToUtc('2026-01-01T12:00', 'Europe/Berlin').toISOString()).toBe('2026-01-01T11:00:00.000Z');
    expect(rangeFor({ bas: '2026-12-24', bit: '2026-12-25' }, 'Europe/Istanbul')).toEqual({ bas: '2026-12-23T21:00:00.000Z', bit: '2026-12-25T21:00:00.000Z' });
    expect(nowLine(new Date('2026-12-19T18:30:00Z'), 'Europe/Istanbul')).toContain('2026-12-19T21:30');
  });
});
