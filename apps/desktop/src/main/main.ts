import { app, BrowserWindow, globalShortcut, ipcMain, net, protocol, session, shell, Menu, type IpcMainInvokeEvent } from 'electron';
import { join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { hostSupports, ProxyClient, ProxyError, type ConfirmRequest } from '@jarvis/core';
import { Store, FileActionLog } from './store.js';
import { Assistant } from './assistant.js';
import { disposePc, warmPc } from './pc.js';
import { RemoteLink } from './remote.js';
import { speakText } from './voice.js';
import { rates, systemInfo, weather } from './hud.js';

const ORIGIN = 'app://jarvis';
const RENDERER_DIR = join(__dirname, 'renderer');
/** Acil durdurma: her işlemi anında keser (Ctrl+Shift+Esc Windows Görev Yöneticisi olduğu için kullanılmaz). */
export const STOP_SHORTCUT = 'CommandOrControl+Alt+End';

// Veriler (sunucu eşleşmesi, ayarlar) her zaman aynı klasörde: kurulum adı "JARVIS Yeni" olsa da önceki eşleşme korunur.
if (process.env.JARVIS_DATA_DIR) app.setPath('userData', process.env.JARVIS_DATA_DIR);
else app.setPath('userData', join(app.getPath('appData'), 'JARVIS'));
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
// Yalnızca test: anahtarlığı olmayan Linux'ta Electron'un düz "basic" deposunu kullan (gerçek kurulumda kullanılmaz).
if (process.platform === 'linux' && process.env.JARVIS_TEST_INSECURE_STORAGE === '1') app.commandLine.appendSwitch('password-store', 'basic');
if (!app.requestSingleInstanceLock()) app.quit();

let win: BrowserWindow | null = null;
const store = new Store();
const log = new FileActionLog();
const assistant = new Assistant(store, log);
const pendingConfirms = new Map<string, (ok: boolean) => void>();
const remote = new RemoteLink(store, assistant, log, { send: (c, p) => send(c, p) }, () => stopEverything('telefon'));

function send(channel: string, payload?: unknown) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/** Yalnızca kendi arayüzümüzden gelen IPC isteklerini kabul et. */
function trusted(e: IpcMainInvokeEvent): boolean {
  return Boolean(e.senderFrame && e.senderFrame.url.startsWith(ORIGIN + '/'));
}
function handle<T>(channel: string, fn: (arg: any) => Promise<T> | T) {
  ipcMain.handle(channel, async (e, arg) => {
    if (!trusted(e)) return { error: 'izin yok' };
    try { return await fn(arg); } catch (err) {
      if ((err as Error)?.name === 'AbortError') return { error: 'durduruldu', stopped: true };
      return { error: err instanceof ProxyError ? err.message : String((err as Error)?.message ?? err), kind: (err as ProxyError).kind };
    }
  });
}

function validProxyUrl(s: unknown): string | null {
  try {
    const u = new URL(String(s));
    if (u.protocol === 'https:' || (u.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(u.hostname))) return u.origin;
  } catch { /* geçersiz */ }
  return null;
}

/** Görsel kontrol sırasında JARVIS penceresi ekranı kapatmasın: küçültülür; iş bitince ya da onay gerekince geri gelir (odak çalmadan). */
let hiddenForVisual = false;
assistant.beforeVisual = async () => {
  if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return;
  hiddenForVisual = true;
  win.minimize();
  await new Promise((r) => setTimeout(r, 400)); // pencere animasyonu bitsin, arkadaki pencere öne gelsin
};
function restoreAfterVisual() {
  if (hiddenForVisual && win && !win.isDestroyed()) win.showInactive();
  hiddenForVisual = false;
}

function confirmFromUi(req: ConfirmRequest): Promise<boolean> {
  if (hiddenForVisual && win && !win.isDestroyed() && win.isMinimized()) win.showInactive(); // onay penceresi görünsün
  return new Promise((resolve) => {
    const id = randomUUID();
    const done = (ok: boolean) => { clearTimeout(timer); pendingConfirms.delete(id); send('onay-kapat', { id }); resolve(ok); };
    const timer = setTimeout(() => done(false), 60_000); // cevap yoksa: hayır
    pendingConfirms.set(id, done);
    send('onay', { id, title: req.title, detail: req.detail });
    assistant.stop.signal.addEventListener('abort', () => done(false), { once: true });
  });
}

function stopEverything(source: string) {
  assistant.stop.stopAll();
  for (const done of [...pendingConfirms.values()]) done(false);
  log.append({ ts: new Date().toISOString(), skill: 'sistem', tool: 'acil_durdurma', args: source, decision: 'durduruldu', ok: true });
  send('durduruldu', { source });
}

function registerIpc() {
  handle('durum', () => ({
    paired: Boolean(store.proxyUrl && store.token),
    proxyUrl: store.proxyUrl,
    settings: store.settings,
    stopShortcut: 'Ctrl+Alt+End',
    skills: assistant.registry.skills.filter((s) => s.platformlar.includes('masaustu') && hostSupports(s, assistant.host)).map((s) => ({
      id: s.id, ad: s.ad, aciklama: s.aciklama, risk: s.risk, acik: assistant.registry.isEnabled(s, store.settings),
    })),
  }));
  handle('eslestir', async (a: { url?: string; code?: string }) => {
    const url = validProxyUrl(a?.url);
    if (!url) return { error: 'Sunucu adresi https:// ile başlamalı.' };
    const code = String(a?.code ?? '');
    if (code.length < 16 || code.length > 200) return { error: 'Eşleştirme kodu en az 16 karakter olmalı.' };
    const token = await ProxyClient.pair(url, code, `Masaüstü (${process.platform === 'win32' ? 'Windows' : process.platform})`);
    store.proxyUrl = url;
    store.setToken(token);
    remote.restart();
    return { ok: true };
  });
  handle('eslesmeyi-kaldir', () => { store.setToken(null); remote.restart(); return { ok: true }; });
  handle('telefon-durum', () => remote.status());
  handle('telefon-ekle', () => remote.startPairing());
  handle('telefon-onay', (a: { ok?: boolean }) => { remote.answerPair(a?.ok === true); return { ok: true }; });
  handle('telefon-kaldir', (a: { id?: string }) => { remote.remove(String(a?.id ?? '')); return { ok: true }; });
  handle('google-durum', async () => (store.proxyUrl && store.token ? assistant.proxy().googleStatus() : { bagli: false, esli: false }));
  handle('google-baglan', async () => {
    const url = await assistant.proxy().googleConnectUrl(); // yalnızca https://accounts.google.com kabul edilir
    await shell.openExternal(url);
    log.append({ ts: new Date().toISOString(), skill: 'sistem', tool: 'google_baglan', args: 'tarayıcıda Google izin sayfası açıldı', decision: 'calistir', ok: true });
    return { ok: true };
  });
  handle('google-kes', async () => {
    await assistant.proxy().googleDisconnect();
    log.append({ ts: new Date().toISOString(), skill: 'sistem', tool: 'google_kes', args: 'Google bağlantısı kaldırıldı', decision: 'calistir', ok: true });
    return { ok: true };
  });
  handle('hud-sistem', () => systemInfo());
  handle('hud-hava', async (a: { city?: string }) => weather(String(a?.city ?? '')));
  handle('hud-doviz', () => rates());
  handle('ayar-kaydet', (s: unknown) => ({ settings: store.saveSettings(s) }));
  handle('sor', async (a: { text?: string }) => {
    const text = String(a?.text ?? '').trim().slice(0, 4000);
    if (!text) return { error: 'boş' };
    try {
      const answer = await assistant.ask(text, { text: (d) => send('metin', d), confirm: confirmFromUi });
      return { text: answer };
    } finally { restoreAfterVisual(); }
  });
  handle('ses', async (a: { text?: string }) => {
    const text = String(a?.text ?? '').trim().slice(0, 2500);
    if (!text) return { error: 'boş' };
    const r = await speakText(text, {
      provider: store.settings.voiceProvider,
      signal: assistant.stop.signal,
      server: async (t, signal) => new Uint8Array(await (await assistant.proxy().tts(t, store.settings.voiceId, signal, store.settings.voiceProvider)).arrayBuffer()),
    });
    return { audio: r.audio, engine: r.engine };
  });
  handle('yaziya-cevir', async (a: { audio?: Uint8Array; mime?: string }) => {
    if (!(a?.audio instanceof Uint8Array) || a.audio.byteLength < 200 || a.audio.byteLength > 10_000_000) return { error: 'Ses kaydı geçersiz.' };
    const mime = /^audio\/(webm|ogg|wav)$/.test(String(a.mime).split(';')[0] ?? '') ? String(a.mime).split(';')[0]! : 'audio/webm';
    return { text: await assistant.proxy().stt(a.audio, mime, assistant.stop.signal) };
  });
  handle('onay-cevap', (a: { id?: string; ok?: boolean }) => { pendingConfirms.get(String(a?.id))?.(a?.ok === true); return { ok: true }; });
  handle('durdur', () => { stopEverything('arayüz'); return { ok: true }; });
  handle('unut', () => { assistant.forget(); return { ok: true }; });
  handle('gecmis', () => ({ entries: log.recent(500) }));
  handle('gecmis-klasoru', () => { shell.showItemInFolder(log.file); return { ok: true }; });
}

function serveRenderer() {
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    if (u.host !== 'jarvis') return new Response('yok', { status: 404 });
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname);
    const file = normalize(join(RENDERER_DIR, rel));
    if (!file.startsWith(RENDERER_DIR + sep)) return new Response('yok', { status: 404 }); // klasör dışına çıkma
    return net.fetch(pathToFileURL(file).toString());
  });
}

function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 420, minHeight: 560, show: false, title: 'JARVIS', backgroundColor: '#05070d',
    icon: join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN + '/')) e.preventDefault(); });
  win.once('ready-to-show', () => { win?.maximize(); win?.show(); }); // eski JARVIS gibi tam ekran açılır
  win.on('closed', () => { win = null; });
  win.loadURL(ORIGIN + '/index.html');
}

app.whenReady().then(() => {
  // Yalnızca kendi arayüzümüz mikrofonu kullanabilir; başka hiçbir izin verilmez.
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(perm === 'media' && details.requestingUrl.startsWith(ORIGIN + '/') && (details as { mediaTypes?: string[] }).mediaTypes?.every((t) => t === 'audio') !== false));
  session.defaultSession.setPermissionCheckHandler((_wc, perm, origin) => perm === 'media' && origin.startsWith(ORIGIN));
  serveRenderer();
  registerIpc();
  createWindow();
  remote.restart();
  warmPc(); // Windows betikleri önceden derlensin: ilk komut beklemesin
  if (!globalShortcut.register(STOP_SHORTCUT, () => stopEverything('kısayol'))) console.error('Acil durdurma kısayolu kaydedilemedi:', STOP_SHORTCUT);
  if (app.isPackaged) import('electron-updater').then(({ autoUpdater }) => autoUpdater.checkForUpdatesAndNotify()).catch(() => {});
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('will-quit', () => { globalShortcut.unregisterAll(); disposePc(); remote.stop(); });
app.on('window-all-closed', () => app.quit());
