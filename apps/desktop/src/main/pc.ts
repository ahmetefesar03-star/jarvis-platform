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
  type ScreenSnapshot, type UiElement, type VisualAccess,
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

/* ---------- Görsel kontrol (Adım 7) ---------- */

const UI_TYPE: Record<string, string> = {
  Button: 'düğme', SplitButton: 'düğme', Hyperlink: 'bağlantı', Edit: 'metin kutusu', ComboBox: 'açılır liste', CheckBox: 'onay kutusu',
  RadioButton: 'seçenek', MenuItem: 'menü', TabItem: 'sekme', ListItem: 'liste öğesi', TreeItem: 'ağaç öğesi', Text: 'yazı',
};
const MAX_IMG_W = 1366;

/** Birincil ekranın görüntüsü: fiziksel boyutta alınır, küçültülüp JPEG yapılır. Diske YAZILMAZ. */
async function captureForVision(): Promise<{ image: Uint8Array; width: number; height: number; scale: number; physW: number; physH: number }> {
  const d = screen.getPrimaryDisplay();
  const physW = Math.round(d.size.width * d.scaleFactor), physH = Math.round(d.size.height * d.scaleFactor);
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: physW, height: physH } });
  const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
  if (!src || src.thumbnail.isEmpty()) throw new Error('Ekran görüntüsü alınamadı.');
  let img = src.thumbnail;
  const real = img.getSize();
  if (real.width > MAX_IMG_W) img = img.resize({ width: MAX_IMG_W, quality: 'good' });
  const size = img.getSize();
  let jpg = img.toJPEG(70);
  if (jpg.length > 600_000) jpg = img.toJPEG(45); // sunucu istek sınırı (1 MB, base64 ile büyür)
  return { image: new Uint8Array(jpg), width: size.width, height: size.height, scale: size.width / physW, physW, physH };
}

export function toElements(raw: unknown, physW: number, physH: number): UiElement[] {
  const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: UiElement[] = [];
  for (const r of arr as Record<string, unknown>[]) {
    const x = Number(r.x), y = Number(r.y), w = Number(r.w), h = Number(r.h);
    if (![x, y, w, h].every(Number.isFinite) || w < 4 || h < 4) continue;
    const cx = x + w / 2, cy = y + h / 2;
    if (cx < 0 || cy < 0 || cx >= physW || cy >= physH) continue; // yalnızca birincil ekran
    const type = String(r.type ?? '');
    out.push({ name: String(r.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120), type: UI_TYPE[type] ?? type, x, y, w, h });
  }
  // Yukarıdan aşağı, soldan sağa
  return out.sort((a, b) => (Math.abs(a.y - b.y) < 8 ? a.x - b.x : a.y - b.y));
}

function windowsVisual(beforeVisual?: () => Promise<void>): VisualAccess {
  return {
    async ready() { await beforeVisual?.(); },
    async snapshot(signal) {
      const shot = await captureForVision();
      const r = await ps().run<{ app: string; title: string; elements: unknown }>(PS.UI_ELEMENTS, { self: process.pid }, { signal, timeoutMs: 15_000 });
      const snap: ScreenSnapshot = { image: shot.image, mime: 'image/jpeg', width: shot.width, height: shot.height, scale: shot.scale, elements: toElements(r.elements, shot.physW, shot.physH), app: r.app || undefined, title: r.title || undefined };
      return snap;
    },
    async elementAt(x, y, signal) {
      const r = await ps().run<{ name: string; type: string; self: boolean } | null>(PS.ELEMENT_AT, { x, y, self: process.pid }, { signal, timeoutMs: 8000 });
      if (!r) return null;
      if (r.self) return { name: 'JARVIS penceresi', type: 'pencere' };
      return { name: String(r.name ?? ''), type: UI_TYPE[r.type] ?? r.type };
    },
    async click(x, y, o, signal) { await ps().run(PS.MOUSE_CLICK, { x, y, right: o.button === 'sag', dbl: o.double, self: process.pid }, { signal, timeoutMs: 8000 }); },
    async scroll(x, y, n, signal) { await ps().run(PS.MOUSE_WHEEL, { x, y, n }, { signal, timeoutMs: 8000 }); },
    async key(k, signal) {
      const sk = PS.SENDKEYS[k];
      if (!sk) throw new Error('Bu tuşa izin yok.');
      await ps().run(PS.KEY_COMBO, { k: sk, self: process.pid }, { signal, timeoutMs: 8000 });
    },
  };
}

/** Yalnızca test: ekrandaki öğeler dosyadan okunur, fare/tuş işlemleri dosyaya yazılır (ekran görüntüsü gerçek). */
function testVisual(beforeVisual?: () => Promise<void>): VisualAccess | undefined {
  const uiFile = process.env.JARVIS_TEST_UI, logFile = process.env.JARVIS_TEST_MOUSE;
  if (!uiFile || !logFile || IS_WIN) return undefined;
  const ui = () => JSON.parse(readFileSync(uiFile, 'utf8')) as { app?: string; title?: string; elements: unknown[]; at?: { name: string; type: string } | null };
  return {
    async ready() { await beforeVisual?.(); },
    async snapshot() {
      const shot = await captureForVision();
      const u = ui();
      return { image: shot.image, mime: 'image/jpeg', width: shot.width, height: shot.height, scale: shot.scale, elements: toElements(u.elements, shot.physW, shot.physH), app: u.app, title: u.title };
    },
    async elementAt() { const a = ui().at; return a ? { name: a.name, type: UI_TYPE[a.type] ?? a.type } : null; },
    async click(x, y, o) { appendFileSync(logFile, `tik ${x},${y} ${o.button}${o.double ? ' cift' : ''}\n`); },
    async scroll(_x, _y, n) { appendFileSync(logFile, `kaydir ${n}\n`); },
    async key(k) { appendFileSync(logFile, `tus ${k}\n`); },
  };
}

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

export function createPcHost(opts: { beforeVisual?: () => Promise<void> } = {}) {
  return {
    visual: IS_WIN ? windowsVisual(opts.beforeVisual) : testVisual(opts.beforeVisual),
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
