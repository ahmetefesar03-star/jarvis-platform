import { describe, expect, it } from 'vitest';
import {
  clickRisk, DEFAULT_SETTINGS, MemoryActionLog, normalizeKey, runTurn, visualAllowed,
  type FocusInfo, type Host, type ToolCall, type UiElement, type VisualAccess,
} from '@jarvis/core';
import { createRegistry } from '../src/index.js';

const registry = createRegistry();
const signal = new AbortController().signal;
const ON = { ...DEFAULT_SETTINGS, skills: { 'gorsel-kontrol': true } };

function visualHost(o: { focus?: FocusInfo | null; elements?: UiElement[]; at?: { name: string; type: string } | null } = {}) {
  const actions: string[] = [];
  const visionReqs: { text: string; bytes: number }[] = [];
  let at = o.at === undefined ? { name: 'Ara', type: 'metin kutusu' } : o.at;
  const visual: VisualAccess = {
    async ready() { actions.push('hazirla'); },
    async snapshot() {
      return { image: new Uint8Array(1000), mime: 'image/jpeg', width: 1000, height: 500, scale: 0.5,
        elements: o.elements ?? [{ name: 'Ara', type: 'metin kutusu', x: 100, y: 100, w: 200, h: 40 }, { name: 'Gönder', type: 'düğme', x: 800, y: 600, w: 100, h: 40 }],
        app: 'chrome', title: 'Örnek' };
    },
    async elementAt() { return at; },
    async click(x, y, b) { actions.push(`tik ${x},${y}${b.double ? ' cift' : ''}`); },
    async scroll(_x, _y, n) { actions.push(`kaydir ${n}`); },
    async key(k) { actions.push(`tus ${k}`); },
  };
  const host: Host = {
    platform: 'masaustu', storage: { get: async () => null, set: async () => {} }, visual,
    focusInfo: o.focus === null ? undefined : async () => o.focus ?? { app: 'chrome', title: 'Örnek', url: 'https://ornek.com' },
    vision: async (req) => { visionReqs.push({ text: req.text, bytes: req.image.length }); return 'Ekranda arama kutusu (öğe 1) ve Gönder düğmesi (öğe 2) var.'; },
  };
  return { host, actions, visionReqs, setAt: (v: typeof at) => { at = v; } };
}

const call = (name: string, args: object = {}): ToolCall => ({ id: name + Math.random(), type: 'function', function: { name, arguments: JSON.stringify(args) } });

async function turn(host: Host, steps: ToolCall[][], o: { fullAccess?: boolean; answer?: boolean } = {}) {
  const script = [...steps.map((tc) => ({ text: '', toolCalls: tc })), { text: 'tamam', toolCalls: [] }];
  const asked: string[] = [];
  const log = new MemoryActionLog();
  const sent: unknown[] = [];
  await runTurn({
    userText: 'yap', system: '', registry, host, settings: { ...ON, fullAccess: o.fullAccess ?? false },
    proxy: { chat: async (req) => { sent.push(req.messages.at(-1)); return script.shift()!; } },
    confirm: async (q) => { asked.push(q.title); return o.answer ?? true; }, log, signal,
  });
  return { asked, log: log.entries, sent };
}

describe('görsel kontrol', () => {
  it('varsayılan kapalı; açılınca yalnızca masaüstünde ve imkân varsa görünür', () => {
    const { host } = visualHost();
    expect(registry.toolSchemas('masaustu', DEFAULT_SETTINGS, host).map((t) => t.function.name)).not.toContain('ekrana_bak');
    const names = registry.toolSchemas('masaustu', ON, host).map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining(['ekrana_bak', 'tikla', 'kaydir', 'tus_bas']));
    expect(registry.toolSchemas('masaustu', ON, { ...host, visual: undefined }).map((t) => t.function.name)).not.toContain('tikla');
    expect(registry.toolSchemas('mobil', ON).map((t) => t.function.name)).not.toContain('ekrana_bak');
  });

  it('bakar, öğe listesini görsel modele verir, sıradan öğeye sormadan tıklar (fiziksel piksel)', async () => {
    const v = visualHost();
    const r = await turn(v.host, [[call('ekrana_bak', { soru: 'arama kutusu nerede' })], [call('tikla', { no: 1 })]]);
    expect(v.visionReqs[0]!.text).toContain('1. [metin kutusu] "Ara" @(100,60)');
    expect(v.visionReqs[0]!.bytes).toBe(1000);
    expect(r.asked).toEqual([]);
    expect(v.actions).toContain('tik 200,120');
  });

  it('"Gönder" gibi öğeler tam yetkide bile sorulur; hayır denirse tıklanmaz', async () => {
    const v = visualHost({ at: { name: 'Gönder', type: 'düğme' } });
    const r = await turn(v.host, [[call('ekrana_bak', { soru: 'gönder' })], [call('tikla', { no: 2 })]], { fullAccess: true, answer: false });
    expect(r.asked).toEqual(['Ekranda "Gönder" (düğme) tıklansın mı?']);
    expect(v.actions.filter((a) => a.startsWith('tik'))).toEqual([]);
  });

  it('risk, yapay zekânın verdiği koordinata değil o noktadaki gerçek öğeye göre belirlenir', async () => {
    const v = visualHost({ at: { name: 'Satın al', type: 'düğme' } });
    const r = await turn(v.host, [[call('ekrana_bak', { soru: 'x' })], [call('tikla', { x: 10, y: 10 })]]);
    expect(r.asked).toEqual(['Ekranda "Satın al" (düğme) tıklansın mı?']);
  });

  it('ekran değişmişse (öğe adı uyuşmuyorsa) tıklamaz; tıklamadan sonra yeniden bakmadan ikinci tıklama yok', async () => {
    const v = visualHost({ at: { name: 'Başka bir şey', type: 'düğme' } });
    const r = await turn(v.host, [[call('ekrana_bak', { soru: 'x' })], [call('tikla', { no: 1 })]]);
    expect(v.actions.filter((a) => a.startsWith('tik'))).toEqual([]);
    expect(r.log.at(-1)).toMatchObject({ tool: 'tikla', decision: 'reddet' });
    const v2 = visualHost();
    await turn(v2.host, [[call('ekrana_bak', { soru: 'x' })], [call('tikla', { no: 1 })], [call('tikla', { no: 1 })]]);
    expect(v2.actions.filter((a) => a.startsWith('tik'))).toHaveLength(1);
  });

  it('bakmadan tıklamaz', async () => {
    const v = visualHost();
    await turn(v.host, [[call('tikla', { no: 1 })]]);
    expect(v.actions.filter((a) => a.startsWith('tik'))).toEqual([]);
  });

  it('banka/ödeme/şifre ekranında ekran görüntüsü bile gönderilmez; pencere denetlenemiyorsa da', async () => {
    for (const focus of [{ app: 'chrome', url: 'https://www.isbank.com.tr/bireysel' }, { app: 'chrome', url: 'https://magaza.com/checkout' }, { app: 'chrome', fieldIsPassword: true }, { app: 'x', title: 'İnternet Şubesi' }, null] as const) {
      const v = visualHost({ focus: focus as FocusInfo | null });
      const r = await turn(v.host, [[call('ekrana_bak', { soru: 'x' })], [call('tikla', { x: 1, y: 1 })], [call('tus_bas', { tus: 'tab' })]], { fullAccess: true });
      expect(v.visionReqs).toEqual([]);
      expect(v.actions.filter((a) => !a.startsWith('hazirla'))).toEqual([]);
      expect(r.log.every((e) => e.decision === 'reddet')).toBe(true);
    }
  });

  it('tuşlar: yalnızca izinli liste; Enter sorulur, Tab sorulmaz', async () => {
    expect(normalizeKey('Escape')).toBe('esc');
    expect(normalizeKey('alt+f4')).toBeNull();
    expect(normalizeKey('win+r')).toBeNull();
    const v = visualHost();
    const r = await turn(v.host, [[call('tus_bas', { tus: 'tab' })], [call('tus_bas', { tus: 'Enter' })], [call('tus_bas', { tus: 'alt+f4' })]]);
    expect(r.asked).toEqual(['"enter" tuşuna basılsın mı? (öndeki: chrome – Örnek)']);
    expect(v.actions.filter((a) => a.startsWith('tus'))).toEqual(['tus tab', 'tus enter']);
  });

  it('kural fonksiyonları', () => {
    expect(clickRisk(null)).toBe('onay');
    expect(clickRisk({ name: '', type: 'düğme' })).toBe('onay');
    expect(clickRisk({ name: 'Siparişi tamamla', type: 'düğme' })).toBe('onay');
    expect(clickRisk({ name: 'Delete', type: 'button' })).toBe('onay');
    expect(clickRisk({ name: 'Ara', type: 'metin kutusu' })).toBe('guvenli');
    expect(visualAllowed({ app: 'notepad', title: 'Not' }).ok).toBe(true);
    expect(visualAllowed(null).ok).toBe(false);
  });
});
