import { app, clipboard, desktopCapturer, screen, shell } from 'electron';
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  canOpenFile, canTrash,
  type AppControl, type AppEntry, type FocusInfo, type KeyboardAccess, type AudioControl, type ClipboardAccess, type FileAccess, type FileHit, type FolderKey,
  type RunningApp, type ScreenshotAccess, type WindowControl, type WindowInfo,
} from '@jarvis/core';
import { PsWorker } from './win/ps-worker.js';
import * as PS from './win/scripts.js';

const IS_WIN = process.platform === 'win32';
const KIND: Record<string, string> = { S: 'uygulama', L: 'kısayol', D: 'masaüstü', P: 'program', G: 'Steam oyunu', B: 'Windows aracı' };

/** Başlat menüsünde görünmeyebilen yerleşik Windows araçları. */
const BUILTIN: AppEntry[] = [
  ['Not Defteri', 'notepad.exe'], ['Notepad', 'notepad.exe'], ['Hesap Makinesi', 'calc.exe'], ['Calculator', 'calc.exe'], ['Paint', 'mspaint.exe'],
  ['Komut İstemi', 'cmd.exe'], ['Command Prompt', 'cmd.exe'], ['PowerShell', 'powershell.exe'], ['Görev Yöneticisi', 'taskmgr.exe'], ['Task Manager', 'taskmgr.exe'],
  ['Denetim Masası', 'control.exe'], ['Control Panel', 'control.exe'], ['Dosya Gezgini', 'explorer.exe'], ['File Explorer', 'explorer.exe'],
  ['Ayarlar', 'ms-settings:'], ['Settings', 'ms-settings:'], ['Ekran Alıntısı Aracı', 'ms-screenclip:'], ['Terminal', 'wt.exe'],
].map(([name, ref]) => ({ name: name!, kind: KIND.B!, ref: `B|${ref}` }));

export function parseIndex(text: string): AppEntry[] {
  const seen = new Set<string>();
  const out: AppEntry[] = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^([SLDPG])\|([^|]+)\|(.+)$/.exec(line.trim());
    if (!m) continue;
    const k = (m[1]! + m[2]! + m[3]!).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name: m[2]!.trim(), kind: KIND[m[1]!]!, ref: `${m[1]}|${m[3]!.trim()}` });
  }
  return out;
}

let worker: PsWorker | null = null;
function ps(): PsWorker {
  if (!worker) worker = new PsWorker(PS.PRELUDE);
  return worker;
}
export function warmPc() { if (IS_WIN) ps().warm(); }
export function disposePc() { worker?.dispose(); worker = null; }

function windowsApps(): AppControl {
  let cache: { at: number; list: AppEntry[] } | null = null;
  return {
    async index(signal, refresh) {
      if (!refresh && cache && Date.now() - cache.at < 10 * 60_000) return cache.list;
      const text = await ps().run<string>(PS.APP_INDEX, {}, { signal, timeoutMs: 60_000 });
      const list = [...parseIndex(text), ...BUILTIN];
      cache = { at: Date.now(), list };
      return list;
    },
    async launch(e) {
      const i = e.ref.indexOf('|');
      const t = e.ref.slice(0, i);
      const v = e.ref.slice(i + 1);
      const opts = { detached: true, stdio: 'ignore' as const, windowsHide: false };
      let child;
      if (t === 'S') child = spawn('explorer.exe', [`shell:AppsFolder\\${v}`], opts);
      else if (t === 'G') child = spawn('explorer.exe', [`steam://rungameid/${v.replace(/\D/g, '')}`], opts);
      else if (t === 'B' && /:$/.test(v)) child = spawn('explorer.exe', [v], opts);
      else if (t === 'B') child = spawn('cmd.exe', ['/d', '/c', 'start', '""', v], { ...opts, windowsHide: true });
      else if (t === 'P') child = spawn(v, [], { ...opts, cwd: dirname(v) });
      else child = spawn('explorer.exe', [v], opts); // kısayol / masaüstündeki klasör: Windows'un kendi açıcısı
      child.on('error', () => {});
      child.unref();
    },
    async running(signal) {
      const r = await ps().run<RunningApp[] | null>(PS.RUNNING, { self: process.pid }, { signal });
      return (r ?? []).map((x) => ({ pid: Number(x.pid), process: String(x.process), title: String(x.title ?? ''), product: x.product ? String(x.product) : undefined }));
    },
    async close(pids, signal) {
      const still = await ps().run<number[] | null>(PS.CLOSE, { pids }, { signal, timeoutMs: 10_000 });
      return { stillRunning: (still ?? []).map(Number) };
    },
    async kill(pids, signal) {
      if (pids.includes(process.pid)) throw new Error('JARVIS kendini kapatmaz.');
      await ps().run(PS.KILL, { pids }, { signal });
    },
  };
}

function windowsWindows(): WindowControl {
  return {
    async list(signal) {
      const r = await ps().run<WindowInfo[] | null>(PS.WINDOWS_LIST, {}, { signal });
      const list = (r ?? []).filter((w) => Number(w.pid) !== process.pid).map((w) => ({ ...w, pid: Number(w.pid), process: String(w.process ?? '') }));
      const top = list.find((w) => w.state !== 'kucuk');
      if (top) top.top = true;
      return list;
    },
    async act(id, op, signal) {
      if (!/^\d{1,20}$/.test(id)) throw new Error('Geçersiz pencere.');
      await ps().run(PS.WINDOW_ACT, { id, op }, { signal });
    },
    async showDesktop(signal) { await ps().run(PS.SHOW_DESKTOP, {}, { signal }); },
  };
}

function windowsAudio(): AudioControl {
  return {
    get: (signal) => ps().run(PS.VOLUME_GET, {}, { signal }),
    set: (v, signal) => ps().run(PS.VOLUME_SET, v, { signal }),
    async media(key, signal) { await ps().run(PS.MEDIA_KEY, { vk: PS.MEDIA_VK[key] }, { signal }); },
  };
}

/** SendKeys'te özel anlamı olan karakterleri kaçışlar; satır sonu Enter olur. */
export function escapeSendKeys(t: string): string {
  return t.replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`).replace(/\r?\n/g, '{ENTER}');
}

export async function windowsFocus(signal?: AbortSignal): Promise<FocusInfo & { self: boolean }> {
  const r = await ps().run<{ app: string; title: string; url: string; password: boolean; self: boolean }>(PS.FOCUS, { self: process.pid }, { signal, timeoutMs: 8000 });
  return { app: r.app || undefined, title: r.title || undefined, url: r.url || undefined, fieldIsPassword: r.password === true, self: r.self === true };
}

function windowsKeyboard(): KeyboardAccess {
  return {
    async type(text, opts, signal) {
      await ps().run(PS.TYPE_TEXT, { self: process.pid, t: escapeSendKeys(text), enter: opts.enter === true }, { signal, timeoutMs: 30_000 });
    },
  };
}

/* ---------- Dosyalar (her platformda) ---------- */

const SKIP_DIR = /^(\.|node_modules$|appdata$|\$recycle\.bin$|system volume information$|library$|__pycache__$|venv$|\.venv$|cache$|caches$|temp$|tmp$)/i;

function folderRoots(key: FolderKey): string[] {
  const get = (n: Parameters<typeof app.getPath>[0]) => { try { return app.getPath(n); } catch { return null; } };
  const map: Record<Exclude<FolderKey, 'hepsi'>, (string | null)[]> = {
    masaustu: [get('desktop')],
    belgeler: [get('documents')],
    indirilenler: [get('downloads')],
    resimler: [get('pictures')],
    muzik: [get('music')],
    videolar: [get('videos')],
  };
  const all = key === 'hepsi' ? [...Object.values(map).flat(), join(homedir(), 'OneDrive')] : map[key];
  return [...new Set(all.filter((x): x is string => Boolean(x)))];
}

let walkCache: { key: FolderKey; at: number; hits: FileHit[] } | null = null;

async function walk(folder: FolderKey, signal: AbortSignal, opts: { maxEntries?: number; maxMs?: number } = {}): Promise<FileHit[]> {
  if (walkCache && walkCache.key === folder && Date.now() - walkCache.at < 60_000) return walkCache.hits;
  const maxEntries = opts.maxEntries ?? 30_000;
  const deadline = Date.now() + (opts.maxMs ?? 5000);
  const hits: FileHit[] = [];
  const seen = new Set<string>();
  const queue: { dir: string; depth: number }[] = folderRoots(folder).map((dir) => ({ dir, depth: 0 }));
  while (queue.length && hits.length < maxEntries && Date.now() < deadline) {
    if (signal.aborted) throw Object.assign(new Error('Durduruldu'), { name: 'AbortError' });
    const { dir, depth } = queue.shift()!;
    if (seen.has(dir.toLowerCase())) continue;
    seen.add(dir.toLowerCase());
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIR.test(e.name)) continue;
        hits.push({ path: p, name: e.name, dir: true });
        if (depth < 6) queue.push({ dir: p, depth: depth + 1 });
      } else if (e.isFile() && !e.name.startsWith('~$') && !/^desktop\.ini$|^thumbs\.db$/i.test(e.name)) {
        hits.push({ path: p, name: e.name, dir: false });
      }
    }
  }
  // Tarih/boyut: en çok 8000 kayıt için (sıralama ve "en son" aramaları)
  const batch = hits.slice(0, 8000);
  for (let i = 0; i < batch.length; i += 64) {
    await Promise.all(batch.slice(i, i + 64).map(async (h) => {
      try { const s = await stat(h.path); h.modified = s.mtime.toISOString(); if (!h.dir) h.size = s.size; } catch { /* erişilemedi */ }
    }));
  }
  walkCache = { key: folder, at: Date.now(), hits };
  return hits;
}

export function createFileAccess(): FileAccess {
  const home = homedir();
  return {
    home,
    walk,
    async open(path) {
      const v = canOpenFile(path);
      if (!v.ok) throw new Error(v.reason);
      const err = await shell.openPath(path);
      if (err) throw new Error(err);
    },
    async trash(path) {
      const v = canTrash(path, home);
      if (!v.ok) throw new Error(v.reason);
      await shell.trashItem(path);
      walkCache = null;
    },
  };
}

export const clipboardAccess: ClipboardAccess = {
  async read() { return clipboard.readText(); },
  async write(t) { clipboard.writeText(t); },
};

export const screenshotAccess: ScreenshotAccess = {
  async capture() {
    const d = screen.getPrimaryDisplay();
    const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error('Ekran görüntüsü alınamadı.');
    const dir = join(app.getPath('pictures'), 'JARVIS');
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
    const path = join(dir, `ekran-${stamp}.png`);
    writeFileSync(path, src.thumbnail.toPNG());
    const s = src.thumbnail.getSize();
    return { path, width: s.width, height: s.height };
  },
};

/** Yalnızca test (Linux'ta Windows yok): öndeki pencere bir dosyadan okunur, yazılanlar dosyaya eklenir. */
function testHooks() {
  const focusFile = process.env.JARVIS_TEST_FOCUS;
  const typeFile = process.env.JARVIS_TEST_KEYBOARD;
  if (!focusFile || !typeFile || IS_WIN) return {};
  return {
    focusInfo: async (): Promise<FocusInfo> => JSON.parse(readFileSync(focusFile, 'utf8')) as FocusInfo,
    keyboard: { async type(text: string, opts: { enter?: boolean }) { appendFileSync(typeFile, text + (opts.enter ? '⏎' : '') + '\n'); } } as KeyboardAccess,
  };
}

export function createPcHost() {
  return {
    ...testHooks(),
    apps: IS_WIN ? windowsApps() : undefined,
    windows: IS_WIN ? windowsWindows() : undefined,
    audio: IS_WIN ? windowsAudio() : undefined,
    ...(IS_WIN ? { keyboard: windowsKeyboard(), focusInfo: () => windowsFocus() } : {}),
    files: createFileAccess(),
    clipboard: clipboardAccess,
    screenshot: screenshotAccess,
  };
}
