import { execFileSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import { PsWorker } from '../src/main/win/ps-worker.js';
import * as PS from '../src/main/win/scripts.js';

/** Windows betiklerini PowerShell 7 (pwsh) ile dener: Linux'ta da çalışır (GitHub'ın Ubuntu makinelerinde kurulu). */
const IS_WIN = process.platform === 'win32';
const exe = (() => {
  const cand = IS_WIN ? 'powershell.exe' : 'pwsh'; // Windows'ta gerçek kullanıcıdaki gibi Windows PowerShell 5.1
  try { execFileSync(cand, ['-NoProfile', '-c', '1'], { stdio: 'ignore' }); return cand; } catch { return null; }
})();

describe.skipIf(!exe)('PowerShell köprüsü', () => {
  const w = new PsWorker(PS.PRELUDE, exe!);
  afterAll(() => w.dispose());

  it('C# türleri derlenir ve betik değer döndürür', async () => {
    expect(await w.run('@{ a = 1; b = "x" }', {}, { timeoutMs: 60_000 })).toEqual({ a: 1, b: 'x' });
    expect(await w.run('[JW].Name + "," + [JA].Name')).toBe('JW,JA');
  }, 70_000);

  it('argümanlar Türkçe karakter ve tırnakla bozulmadan gider', async () => {
    const s = `Ödev "rapor" 'son' $(whoami); şğüçıö`;
    expect(await w.run('$A.s', { s })).toBe(s);
  });

  it('tek elemanlı diziler dizi kalır', async () => {
    expect(await w.run(',@($A.x | ForEach-Object { $_ * 2 })', { x: [21] })).toEqual([42]);
  });

  it('hata mesajı geri gelir, sonraki istek çalışır', async () => {
    await expect(w.run('throw "olmadı"')).rejects.toThrow('olmadı');
    expect(await w.run('2 + 2')).toBe(4);
  });

  it('durdurulan istek süreci keser; köprü yeniden açılır', async () => {
    const ac = new AbortController();
    const p = w.run('Start-Sleep -Seconds 20; 1', {}, { signal: ac.signal });
    setTimeout(() => ac.abort(), 200);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(await w.run('"tekrar"', {}, { timeoutMs: 60_000 })).toBe('tekrar');
  }, 70_000);

  it('takılan istek zaman aşımına uğrar', async () => {
    await expect(w.run('Start-Sleep -Seconds 20', {}, { timeoutMs: 500 })).rejects.toThrow('zaman aşımı');
    expect(await w.run('5', {}, { timeoutMs: 60_000 })).toBe(5);
  }, 70_000);

  it('bütün Windows betikleri sözdizimi hatasız', async () => {
    for (const [name, script] of Object.entries(PS)) {
      if (typeof script !== 'string') continue;
      const errs = await w.run<number>('$e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($A.s, [ref]$null, [ref]$e); $e.Count', { s: script });
      expect([name, errs]).toEqual([name, 0]);
    }
  });

  it('uygulama dizini betiği Windows dışında da hatasız biter', async () => {
    expect(typeof (await w.run(PS.APP_INDEX, {}, { timeoutMs: 60_000 }))).toBe('string');
  }, 70_000);

  it.runIf(IS_WIN)('Windows: pencere ve uygulama listesi, uygulama dizini', async () => {
    const wins = await w.run<unknown[]>(PS.WINDOWS_LIST, {}, { timeoutMs: 30_000 });
    expect(Array.isArray(wins)).toBe(true);
    const running = await w.run<unknown[] | null>(PS.RUNNING, { self: process.pid }, { timeoutMs: 30_000 });
    expect(running === null || Array.isArray(running)).toBe(true);
    const index = await w.run<string>(PS.APP_INDEX, {}, { timeoutMs: 90_000 });
    expect(index).toMatch(/^[SLDPG]\|/m);
    const focus = await w.run<{ app: string; password: boolean; self: boolean }>(PS.FOCUS, { self: process.pid }, { timeoutMs: 30_000 });
    expect(typeof focus.password).toBe('boolean');
  }, 120_000);

  it.runIf(IS_WIN)('Windows: görsel kontrol betikleri derlenir ve çalışır (fareye dokunmadan)', async () => {
    // Öndeki pencere CI'da olmayabilir: sözdizimi/tür hatası olmamalı, yalnızca "pencere yok/JARVIS" türü hatalar kabul
    const ok = (e: unknown) => !/ParserError|Unexpected token|Cannot find type|Unable to find type|MethodNotFound|does not contain a method/i.test(String((e as Error)?.message ?? e));
    const els = await w.run<{ elements: unknown[] | null }>(PS.UI_ELEMENTS, { self: -1 }, { timeoutMs: 30_000 }).catch((e) => { expect(ok(e)).toBe(true); return null; });
    if (els) expect(els.elements === null || Array.isArray(els.elements)).toBe(true);
    const at = await w.run<{ name: string; self: boolean } | null>(PS.ELEMENT_AT, { x: 5, y: 5, self: -1 }, { timeoutMs: 30_000 }).catch((e) => { expect(ok(e)).toBe(true); return null; });
    if (at) expect(typeof at.self).toBe('boolean');
  }, 90_000);
});
