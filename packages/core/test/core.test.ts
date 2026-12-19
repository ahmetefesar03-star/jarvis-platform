import { describe, expect, it } from 'vitest';
import {
  canType, decide, defineSkill, findSensitiveText, isBankHost, MemoryActionLog, parseSettings, readSse, redact,
  runTurn, SkillRegistry, StateMachine, StopController, DEFAULT_SETTINGS, type Host, type ChatResult, type ChatRequest,
} from '../src/index.js';
import { ALL_SKILLS, createRegistry } from '../../skills/src/index.js';

const memHost = (platform: Host['platform'] = 'masaustu', extra: Partial<Host> = {}): Host => {
  const m = new Map<string, string>();
  return { platform, storage: { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }, ...extra };
};

describe('güvenlik kuralları (değişmez)', () => {
  it('kart, IBAN, TC kimlik, şifre ve anahtarı bulur', () => {
    expect(findSensitiveText('Kart: 4111 1111 1111 1111')).toContain('kart numarası');
    expect(findSensitiveText('IBAN TR33 0006 1005 1978 6457 8413 26')).toContain('IBAN');
    expect(findSensitiveText('TC 10000000146')).toContain('TC kimlik no');
    expect(findSensitiveText('Şifre: gizli123')).toContain('şifre');
    expect(findSensitiveText('CVV 123')).toContain('CVV');
    expect(findSensitiveText('anahtar ' + 'sk-' + 'ant-abcdefghijklmnopqrstuv')).toContain('anahtar');
  });
  it('sıradan metni hassas saymaz', () => {
    expect(findSensitiveText('Sipariş no 12345678, telefon 0532 123 45 67, şifremi unuttum')).toEqual([]);
    expect(findSensitiveText('1234 5678 9012 3456')).toEqual([]); // Luhn tutmuyor
  });
  it('banka sitelerini tanır', () => {
    expect(isBankHost('https://www.isbank.com.tr/giris')).toBe(true);
    expect(isBankHost('internetsube.garantibbva.com.tr')).toBe(true);
    expect(isBankHost('https://ornekbank.com')).toBe(true);
    expect(isBankHost('https://youtube.com/watch?v=x')).toBe(false);
    expect(isBankHost('https://bankalar-hakkinda-blog.com')).toBe(false);
  });
  it('şifre alanına, banka/ödeme sayfasına ve kart formuna yazmayı reddeder', () => {
    expect(canType({ fieldIsPassword: true }, 'merhaba').ok).toBe(false);
    expect(canType({ url: 'https://www.akbank.com/' }, 'merhaba').ok).toBe(false);
    expect(canType({ url: 'https://magaza.com/checkout?step=2' }, 'merhaba').ok).toBe(false);
    expect(canType({ title: 'İnternet Şubesi - Giriş' }, 'merhaba').ok).toBe(false);
    expect(canType({ screenText: 'Kart numarası  Son kullanma  CVV' }, 'merhaba').ok).toBe(false);
    expect(canType(null, '4111 1111 1111 1111').ok).toBe(false);
    expect(canType({ url: 'https://docs.google.com/document/d/1', title: 'Rapor - Google Dokümanlar' }, 'merhaba dünya').ok).toBe(true);
  });
  it('kayıtlarda hassas bilgiyi maskeler', () => {
    expect(redact('kart 4111 1111 1111 1111 şifre: abc123')).toBe('kart [KART]şifre: [GİZLİ]');
  });
});

describe('risk politikası', () => {
  it('yasak her zaman reddedilir, tam yetkide bile', () => {
    expect(decide('yasak', { fullAccess: true }, false)).toBe('reddet');
  });
  it('onay: normalde sorulur; tam yetkide sorulmaz; dış içerik varsa yine sorulur', () => {
    expect(decide('onay', { fullAccess: false }, false)).toBe('onay');
    expect(decide('onay', { fullAccess: true }, false)).toBe('calistir');
    expect(decide('onay', { fullAccess: true }, true)).toBe('onay');
    expect(decide('guvenli', { fullAccess: false }, true)).toBe('calistir');
  });
});

describe('yetenek sistemi', () => {
  it('platforma ve ayara göre filtreler', () => {
    const reg = createRegistry();
    const mob = reg.toolSchemas('mobil', DEFAULT_SETTINGS).map((t) => t.function.name);
    const pc = reg.toolSchemas('masaustu', DEFAULT_SETTINGS).map((t) => t.function.name);
    expect(mob).not.toContain('komut_calistir');
    expect(pc).toContain('komut_calistir');
    const off = parseSettings({ skills: { notlar: false } });
    expect(reg.toolSchemas('masaustu', off).map((t) => t.function.name)).not.toContain('not_ekle');
  });
  it('hatalı tanımları ve çakışmaları reddeder', () => {
    expect(() => defineSkill({ id: 'Kötü Ad', ad: '', aciklama: '', platformlar: ['mobil'], risk: 'guvenli', araclar: [] })).toThrow();
    expect(() => new SkillRegistry([...ALL_SKILLS, ALL_SKILLS[0]!])).toThrow(/iki kez/);
  });
  it('yasak araçlar yapay zekâya gösterilmez', () => {
    const s = defineSkill({ id: 'tehlike', ad: 'T', aciklama: '', platformlar: ['masaustu'], risk: 'yasak', araclar: [
      { name: 'diski_sil', description: '', parameters: { type: 'object', properties: {} }, run: async () => ({ ok: true, result: 1 }) }] });
    expect(new SkillRegistry([s]).toolSchemas('masaustu', DEFAULT_SETTINGS)).toEqual([]);
  });
});

describe('ayarlar', () => {
  it('bozuk değerleri varsayılana döndürür', () => {
    const s = parseSettings({ wakeMethod: 'zil', clapSensitivity: 99, speechRate: 'hızlı', fullAccess: 'evet', skills: { 'Kötü!': true, notlar: false } });
    expect(s.wakeMethod).toBe('alkis');
    expect(s.clapSensitivity).toBe(10);
    expect(s.speechRate).toBe(DEFAULT_SETTINGS.speechRate);
    expect(s.fullAccess).toBe(false);
    expect(s.skills).toEqual({ notlar: false });
  });
});

describe('durum makinesi', () => {
  it('geçersiz geçişleri yok sayar', () => {
    const sm = new StateMachine();
    const seen: string[] = [];
    sm.on((s) => seen.push(s));
    expect(sm.set('dusunuyor')).toBe(false); // uykudan düşünmeye doğrudan geçilmez
    sm.set('dinliyor'); sm.set('dusunuyor'); sm.set('konusuyor'); sm.reset();
    expect(seen).toEqual(['dinliyor', 'dusunuyor', 'konusuyor', 'uyku']);
  });
});

const sse = (...events: object[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n').body!;

describe('SSE okuyucu', () => {
  it('metin parçalarını ve bölünmüş araç çağrılarını birleştirir', async () => {
    const parts: string[] = [];
    const r = await readSse(sse(
      { choices: [{ delta: { content: 'Mer' } }] }, { choices: [{ delta: { content: 'haba' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'not_', arguments: '{"me' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'ekle', arguments: 'tin":"süt al"}' } }] } }] },
    ), (d) => parts.push(d));
    expect(r.text).toBe('Merhaba');
    expect(parts).toEqual(['Mer', 'haba']);
    expect(r.toolCalls).toEqual([{ id: 'c1', type: 'function', function: { name: 'not_ekle', arguments: '{"metin":"süt al"}' } }]);
  });
});

/** Sahte beyin: sırayla verilen cevapları döndürür. */
const fakeProxy = (script: ChatResult[]) => {
  const calls: ChatRequest[] = [];
  return { calls, chat: async (req: ChatRequest) => { calls.push(JSON.parse(JSON.stringify(req))); return script.shift() ?? { text: 'bitti', toolCalls: [] }; } };
};
const call = (name: string, args: object, id = 'c1') => ({ id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } });

describe('konuşma turu', () => {
  it('güvenli aracı çalıştırır, sonucu yapay zekâya verir ve kaydeder', async () => {
    const proxy = fakeProxy([{ text: '', toolCalls: [call('not_ekle', { metin: 'süt al' })] }, { text: 'Not aldım.', toolCalls: [] }]);
    const log = new MemoryActionLog();
    const host = memHost();
    const r = await runTurn({ userText: 'not al: süt al', system: 'sen jarvis', registry: createRegistry(), host, settings: DEFAULT_SETTINGS, proxy, confirm: async () => { throw new Error('sorulmamalıydı'); }, log, signal: new AbortController().signal });
    expect(r.text).toBe('Not aldım.');
    expect(await host.storage.get('notlar.v1')).toContain('süt al');
    expect(log.entries[0]).toMatchObject({ skill: 'notlar', tool: 'not_ekle', decision: 'calistir', ok: true });
    expect(proxy.calls[1]!.messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
  });
  it('onaylı aracı sorar; reddedilirse çalıştırmaz', async () => {
    let ran = false;
    const host = memHost('masaustu', { runCommand: async () => { ran = true; return { stdout: '', stderr: '', code: 0 }; } });
    const asked: string[] = [];
    const proxy = fakeProxy([{ text: '', toolCalls: [call('komut_calistir', { komut: 'Remove-Item C:\\x', aciklama: 'x klasörü silinsin mi' })] }, { text: 'Peki, yapmadım.', toolCalls: [] }]);
    const log = new MemoryActionLog();
    await runTurn({ userText: 'x sil', system: '', registry: createRegistry(), host, settings: DEFAULT_SETTINGS, proxy, confirm: async (q) => { asked.push(q.title); return false; }, log, signal: new AbortController().signal });
    expect(asked).toEqual(['x klasörü silinsin mi?']);
    expect(ran).toBe(false);
    expect(log.entries[0]).toMatchObject({ decision: 'onay', approved: false, ok: false });
  });
  it('tam yetkide sormaz; dış içerikli turda yine sorar', async () => {
    const host = memHost('masaustu', { runCommand: async () => ({ stdout: 'tamam', stderr: '', code: 0 }) });
    const full = parseSettings({ fullAccess: true });
    let asked = 0;
    const run = (tainted: boolean) => runTurn({ userText: 'a', system: '', registry: createRegistry(), host, settings: full, tainted,
      proxy: fakeProxy([{ text: '', toolCalls: [call('komut_calistir', { komut: 'dir', aciklama: 'listele' })] }]),
      confirm: async () => { asked++; return true; }, log: new MemoryActionLog(), signal: new AbortController().signal });
    await run(false); expect(asked).toBe(0);
    await run(true); expect(asked).toBe(1);
  });
  it('mobilde masaüstü aracını çalıştırmaz', async () => {
    const log = new MemoryActionLog();
    const proxy = fakeProxy([{ text: '', toolCalls: [call('komut_calistir', { komut: 'dir', aciklama: '' })] }, { text: 'olmadı', toolCalls: [] }]);
    await runTurn({ userText: 'a', system: '', registry: createRegistry(), host: memHost('mobil'), settings: DEFAULT_SETTINGS, proxy, confirm: async () => true, log, signal: new AbortController().signal });
    expect(JSON.stringify(proxy.calls[1]!.messages.at(-1))).toContain('kullanılamıyor');
    expect(proxy.calls[0]!.tools!.map((t: any) => t.function.name)).not.toContain('komut_calistir');
  });
  it('acil durdurma çalışan aracı keser ve kaydeder', async () => {
    const stop = new StopController();
    const host = memHost('masaustu', { runCommand: (_c, signal) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('kesildi')))) });
    const log = new MemoryActionLog();
    const p = runTurn({ userText: 'a', system: '', registry: createRegistry(), host, settings: parseSettings({ fullAccess: true }),
      proxy: fakeProxy([{ text: '', toolCalls: [call('komut_calistir', { komut: 'uzun', aciklama: '' })] }]),
      confirm: async () => true, log, signal: stop.begin() });
    setTimeout(() => stop.stopAll(), 30);
    await expect(p).rejects.toThrow('Durduruldu');
    expect(log.entries[0]).toMatchObject({ decision: 'durduruldu', ok: false });
    expect(stop.begin().aborted).toBe(false); // sonraki iş temiz başlar
  });
  it('kayıtta hassas bilgiyi maskeler', async () => {
    const log = new MemoryActionLog();
    await runTurn({ userText: 'a', system: '', registry: createRegistry(), host: memHost(), settings: DEFAULT_SETTINGS,
      proxy: fakeProxy([{ text: '', toolCalls: [call('not_ekle', { metin: 'kartım 4111 1111 1111 1111' })] }]),
      confirm: async () => true, log, signal: new AbortController().signal });
    expect(log.entries[0]!.args).toContain('[KART]');
    expect(log.entries[0]!.args).not.toContain('4111');
  });
});

import { SentenceSplitter } from '../src/sentences.js';
describe('cümle bölücü', () => {
  it('akışı cümlelere böler, kısaltma ve sayılarda bölmez', () => {
    const s = new SentenceSplitter();
    const got = [...['Merhaba efen', 'dim. Dr. Ali ', 'geldi! Fiyat 3.', '5 TL oldu. Son'].flatMap((d) => s.push(d)), ...s.flush()];
    expect(got).toEqual(['Merhaba efendim.', 'Dr. Ali geldi!', 'Fiyat 3.5 TL oldu.', 'Son']);
  });
});

import { parseYesNo, canType as canType2 } from '../src/safety.js';
describe('sesli onay', () => {
  it('evet/hayır cevaplarını anlar, şartlı ya da karışık cevapta karar vermez', () => {
    for (const t of ['Evet.', 'evet yap', 'tamam', 'olur devam et', 'onaylıyorum', 'Aynen öyle']) expect([t, parseYesNo(t)]).toEqual([t, 'evet']);
    for (const t of ['Hayır.', 'yapma', 'vazgeç', 'iptal', 'istemiyorum', 'dur bekle', 'sakın']) expect([t, parseYesNo(t)]).toEqual([t, 'hayir']);
    for (const t of ['', 'evet ama önce kaydet', 'evet hayır', 'bilmiyorum', 'hava nasıl']) expect([t, parseYesNo(t)]).toEqual([t, null]);
  });
  it('yazma kuralı: banka sitesi, şifre kutusu, kart numarası', () => {
    expect(canType2({ app: 'chrome', url: 'https://www.isbank.com.tr/giris' }, 'merhaba').ok).toBe(false);
    expect(canType2({ app: 'notepad', fieldIsPassword: true }, 'merhaba').ok).toBe(false);
    expect(canType2({ app: 'notepad', title: 'Adsız - Not Defteri' }, '4111 1111 1111 1111').ok).toBe(false);
    expect(canType2({ app: 'notepad', title: 'Adsız - Not Defteri' }, 'alışveriş listesi').ok).toBe(true);
  });
});
