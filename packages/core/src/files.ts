/** Dosya kuralları: hangi dosyalar açılabilir, hangileri silinebilir. Masaüstü ve testler aynı kuralı kullanır. */

/** Açılınca kod çalıştıran uzantılar: "dosya aç" bunları asla açmaz (uygulamalar uygulama_ac ile açılır). */
export const EXECUTABLE_EXT = new Set([
  'exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'msi', 'msp', 'mst', 'scr', 'pif', 'jar',
  'hta', 'reg', 'cpl', 'dll', 'sys', 'lnk', 'url', 'appref-ms', 'application', 'gadget', 'inf', 'msc', 'ocx', 'scf', 'sct', 'settingcontent-ms',
  'app', 'command', 'sh', 'pkg', 'dmg', 'appimage', 'deb', 'rpm', 'run', 'iso', 'img', 'vhd', 'vhdx', 'xll', 'library-ms', 'search-ms',
]);

export function extOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? '';
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** Sistem klasörleri: bunlardaki dosyalar silinmez. */
const SYSTEM_DIRS = /^([a-z]:)?\/(windows|program files|program files \(x86\)|programdata|system|library|usr|bin|sbin|etc|var|private|applications)(\/|$)/i;

export interface PathVerdict { ok: boolean; reason?: string }

export function canOpenFile(path: string): PathVerdict {
  if (!path || /[\0\n\r]/.test(path)) return { ok: false, reason: 'Geçersiz yol.' };
  if (/^\\\\|^\/\//.test(path)) return { ok: false, reason: 'Ağ yolları açılmaz.' };
  const ext = extOf(path);
  if (EXECUTABLE_EXT.has(ext)) return { ok: false, reason: `.${ext} dosyaları güvenlik için açılmaz; uygulamaları "uygulama aç" ile açabilirim.` };
  return { ok: true };
}

/** Silme yalnızca kullanıcının klasörlerinde, klasörün kendisi ve ana klasör değilse. */
export function canTrash(path: string, home: string): PathVerdict {
  if (!path || /[\0\n\r]/.test(path)) return { ok: false, reason: 'Geçersiz yol.' };
  const p = norm(path);
  const h = norm(home);
  const pNoDrive = p.replace(/^[a-z]:/, '');
  if (SYSTEM_DIRS.test(pNoDrive) && !p.startsWith(h + '/')) return { ok: false, reason: 'Sistem klasörlerinde silme yapılmaz.' };
  if (!p.startsWith(h + '/')) return { ok: false, reason: 'Yalnızca kendi klasörlerinizdeki dosyalar silinebilir.' };
  const rel = p.slice(h.length + 1);
  if (!rel || /^(desktop|documents|downloads|pictures|music|videos|onedrive|masaüstü|belgeler|indirilenler|resimler|müzik|videolar)$/.test(rel)) return { ok: false, reason: 'Ana kullanıcı klasörleri silinmez.' };
  if (/^(appdata|\.[^/]+|library)(\/|$)/.test(rel)) return { ok: false, reason: 'Uygulama ve ayar klasörlerinde silme yapılmaz.' };
  return { ok: true };
}

/** Uygulama kapatırken asla dokunulmayacak işlemler. */
export const PROTECTED_PROCESSES = /^(explorer|winlogon|csrss|lsass|svchost|system|smss|wininit|services|dwm|fontdrvhost|sihost|ctfmon|runtimebroker|searchhost|startmenuexperiencehost|shellexperiencehost|textinputhost|securityhealthsystray|msmpeng|jarvis|electron)$/i;
