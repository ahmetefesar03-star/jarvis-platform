/**
 * Windows betikleri. PRELUDE bir kez derlenir (C#: pencereler, tuşlar, ses seviyesi);
 * diğerleri her istekte çalışır ve $A ile argüman alır.
 */
export const PRELUDE = String.raw`
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;

public static class JW {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static long Fg() { return GetForegroundWindow().ToInt64(); }
  public static string Title(long h) { var p = new IntPtr(h); int n = GetWindowTextLength(p); var sb = new StringBuilder(n + 1); GetWindowText(p, sb, sb.Capacity); return sb.ToString(); }
  public static int Pid(long h) { uint pid; GetWindowThreadProcessId(new IntPtr(h), out pid); return (int)pid; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte sc, uint f, UIntPtr e);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT Monitor; public RECT Work; public uint Flags; }

  public static List<object[]> List() {
    var res = new List<object[]>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      int len = GetWindowTextLength(h); if (len == 0) return true;
      if (GetWindow(h, 4) != IntPtr.Zero) return true;            // sahipli (iletişim kutusu vb.)
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;       // araç penceresi
      int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true; // gizli UWP
      var sb = new StringBuilder(len + 1); GetWindowText(h, sb, sb.Capacity);
      var t = sb.ToString(); if (t == "Program Manager") return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      res.Add(new object[] { h.ToInt64().ToString(), t, (int)pid, IsIconic(h) ? "kucuk" : (IsZoomed(h) ? "buyuk" : "normal") });
      return true;
    }, IntPtr.Zero);
    return res;
  }
  public static void Key(byte vk) { keybd_event(vk, 0, 0, UIntPtr.Zero); keybd_event(vk, 0, 2, UIntPtr.Zero); }
  public static void Focus(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); // Alt: Windows'un öne getirme kısıtını aşar
    BringWindowToTop(h); SetForegroundWindow(h);
  }
  public static void Act(long id, string op) {
    var h = new IntPtr(id);
    switch (op) {
      case "one_getir": Focus(h); break;
      case "buyut": ShowWindow(h, 3); Focus(h); break;
      case "kucult": ShowWindow(h, 6); break;
      case "eski_haline": ShowWindow(h, 9); Focus(h); break;
      case "kapat": PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); break;
      case "tam_ekran": Focus(h); System.Threading.Thread.Sleep(150); Key(0x7A); break;
      case "sola_yasla": case "saga_yasla": {
        ShowWindow(h, 9);
        var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        GetMonitorInfo(MonitorFromWindow(h, 2), ref mi);
        int w = (mi.Work.R - mi.Work.L) / 2, hh = mi.Work.B - mi.Work.T;
        int x = op == "sola_yasla" ? mi.Work.L : mi.Work.L + w;
        SetWindowPos(h, IntPtr.Zero, x, mi.Work.T, w, hh, 0x0040 | 0x0004);
        Focus(h); break;
      }
      default: throw new ArgumentException("Bilinmeyen işlem: " + op);
    }
  }
  public static bool HasWindow(int pid) {
    foreach (var w in List()) if ((int)w[2] == pid) return true;
    return false;
  }
}

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float fLevel, Guid ctx);
  int j();
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int k(); int l(); int m(); int n();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid ctx);
  int GetMute(out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int clsCtx, int p, out IAudioEndpointVolume aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }

public static class JM {
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int dx, int dy, int data, UIntPtr e);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  // Fiziksel piksel: UI Automation, ekran görüntüsü ve fare aynı koordinatları kullansın
  public static void Dpi() { try { SetProcessDPIAware(); } catch {} }
  public static int PidAt(int x, int y) {
    var p = new POINT(); p.X = x; p.Y = y;
    var h = GetAncestor(WindowFromPoint(p), 2); uint pid; GetWindowThreadProcessId(h, out pid); return (int)pid;
  }
  public static void Click(int x, int y, bool right, bool dbl) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(60);
    uint d = right ? 0x0008u : 0x0002u, u = right ? 0x0010u : 0x0004u;
    for (int i = 0; i < (dbl ? 2 : 1); i++) { mouse_event(d, 0, 0, 0, UIntPtr.Zero); mouse_event(u, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(70); }
  }
  public static void Wheel(int x, int y, int notches) { SetCursorPos(x, y); System.Threading.Thread.Sleep(40); mouse_event(0x0800, 0, 0, -notches * 120, UIntPtr.Zero); }
}

public static class JA {
  static IAudioEndpointVolume Vol() {
    var en = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
    IMMDevice dev; Marshal.ThrowExceptionForHR(en.GetDefaultAudioEndpoint(0, 1, out dev));
    IAudioEndpointVolume v; var id = typeof(IAudioEndpointVolume).GUID;
    Marshal.ThrowExceptionForHR(dev.Activate(ref id, 23, 0, out v));
    return v;
  }
  public static float Get() { float f; Marshal.ThrowExceptionForHR(Vol().GetMasterVolumeLevelScalar(out f)); return f; }
  public static void Set(float f) { Marshal.ThrowExceptionForHR(Vol().SetMasterVolumeLevelScalar(f, Guid.Empty)); }
  public static bool Muted() { bool b; Marshal.ThrowExceptionForHR(Vol().GetMute(out b)); return b; }
  public static void Mute(bool b) { Marshal.ThrowExceptionForHR(Vol().SetMute(b, Guid.Empty)); }
}
"@
try { Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes } catch {}
try { Add-Type -AssemblyName System.Windows.Forms } catch {}
try { Add-Type -AssemblyName WindowsBase } catch {}
[JM]::Dpi()
`;

export const WINDOWS_LIST = String.raw`
$names = @{}
Get-Process | ForEach-Object { $names[[int]$_.Id] = $_.ProcessName }
,@([JW]::List() | ForEach-Object { @{ id = $_[0]; title = $_[1]; pid = $_[2]; state = $_[3]; process = $names[[int]$_[2]] } })
`;

export const WINDOW_ACT = String.raw`[JW]::Act([long]$A.id, [string]$A.op); $true`;

export const SHOW_DESKTOP = String.raw`(New-Object -ComObject Shell.Application).ToggleDesktop(); $true`;

export const VOLUME_GET = String.raw`@{ level = [math]::Round([JA]::Get() * 100); muted = [JA]::Muted() }`;

export const VOLUME_SET = String.raw`
if ($null -ne $A.level) { [JA]::Set([float]([math]::Max(0, [math]::Min(100, [double]$A.level)) / 100)) }
if ($null -ne $A.muted) { [JA]::Mute([bool]$A.muted) }
@{ level = [math]::Round([JA]::Get() * 100); muted = [JA]::Muted() }
`;

export const MEDIA_KEY = String.raw`[JW]::Key([byte][int]$A.vk); $true`;

export const RUNNING = String.raw`
,@(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Id -ne $A.self } | ForEach-Object {
  $d = $null; try { $d = $_.Description } catch {}
  @{ pid = $_.Id; process = $_.ProcessName; title = $_.MainWindowTitle; product = $d }
})
`;

/** Pencereleri düzgünce kapatır (WM_CLOSE), en çok 3 sn bekler; hâlâ penceresi olan pid'leri döndürür. */
export const CLOSE = String.raw`
$pids = @($A.pids | ForEach-Object { [int]$_ })
foreach ($w in [JW]::List()) { if ($pids -contains [int]$w[2]) { [JW]::Act([long]$w[0], 'kapat') } }
$deadline = (Get-Date).AddSeconds(3)
do { Start-Sleep -Milliseconds 250; $still = @($pids | Where-Object { [JW]::HasWindow($_) }) } while ($still.Count -gt 0 -and (Get-Date) -lt $deadline)
,$still
`;

export const KILL = String.raw`
foreach ($p in $A.pids) { & taskkill.exe /PID ([int]$p) /T /F 2>$null | Out-Null }
$true
`;

/** Kurulu uygulama dizini: Başlat menüsü, kısayollar, kayıtlı programlar, Steam, masaüstü. Satır: tür|ad|değer */
export const APP_INDEX = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$out = New-Object System.Collections.Generic.List[string]
function Add($t, $n, $v) { if ($n -and $v) { $out.Add($t + '|' + ($n -replace '[|\r\n]', ' ') + '|' + ($v -replace '[\r\n]', '')) } }
try { Get-StartApps | ForEach-Object { Add 'S' $_.Name $_.AppID } } catch {}
$desk = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory')) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
$menus = @([Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu')) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
foreach ($d in ($desk + $menus)) { Get-ChildItem -LiteralPath $d -Recurse -Depth 4 -File -Include *.lnk, *.url, *.appref-ms | ForEach-Object { Add 'L' $_.BaseName $_.FullName } }
foreach ($d in $desk) { Get-ChildItem -LiteralPath $d -Directory | ForEach-Object { Add 'D' $_.Name $_.FullName } }
foreach ($root in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths') {
  Get-ChildItem $root | ForEach-Object { $p = (Get-ItemProperty $_.PSPath).'(default)'; if ($p) { $p = $p.Trim('"'); if (Test-Path -LiteralPath $p) { Add 'P' ($_.PSChildName -replace '\.exe$', '') $p } } }
}
$steam = (Get-ItemProperty 'HKCU:\Software\Valve\Steam').SteamPath
if ($steam -and (Test-Path $steam)) {
  $libs = @($steam)
  $vdf = Join-Path $steam 'steamapps\libraryfolders.vdf'
  if (Test-Path $vdf) { Select-String -Path $vdf -Pattern '"path"\s+"([^"]+)"' | ForEach-Object { $libs += ($_.Matches[0].Groups[1].Value -replace '\\\\', '\') } }
  foreach ($l in ($libs | Select-Object -Unique)) {
    Get-ChildItem -LiteralPath (Join-Path $l 'steamapps') -Filter 'appmanifest_*.acf' | ForEach-Object {
      $txt = Get-Content -LiteralPath $_.FullName -Raw
      $id = [regex]::Match($txt, '"appid"\s+"(\d+)"').Groups[1].Value
      $nm = [regex]::Match($txt, '"name"\s+"([^"]+)"').Groups[1].Value
      if ($id -and $nm -and $nm -notmatch 'Steamworks|Redistributable|Proton|Runtime') { Add 'G' $nm $id }
    }
  }
}
$out -join [char]10
`;

/** Medya tuşlarının sanal tuş kodları. */
export const MEDIA_VK = { oynat_duraklat: 0xb3, sonraki: 0xb0, onceki: 0xb1, durdur: 0xb2 } as const;

/**
 * Öndeki pencere: program, başlık, (tarayıcıysa) adres çubuğu, odaktaki alan şifre kutusu mu.
 * Adres UI Automation ile okunur: ilk "Edit" denetimi tarayıcının adres çubuğudur.
 */
export const FOCUS = String.raw`
$h = [JW]::Fg()
$wpid = [JW]::Pid($h)
$name = ''; try { $name = (Get-Process -Id $wpid).ProcessName } catch {}
$url = ''
if (@('chrome','msedge','brave','opera','vivaldi','firefox','yandex') -contains $name.ToLower()) {
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$h)
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
    $e = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($e) { $url = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value }
  } catch {}
}
$pw = $false
try { $pw = [bool][System.Windows.Automation.AutomationElement]::FocusedElement.Current.IsPassword } catch {}
@{ app = $name; title = [JW]::Title($h); url = $url; password = $pw; self = ($wpid -eq [int]$A.self) }
`;

/** Yazmadan hemen önce son denetim (şifre kutusu, JARVIS'in kendisi), sonra SendKeys. $A.t önceden kaçışlanmış gelir. */
export const TYPE_TEXT = String.raw`
$h = [JW]::Fg()
if ([JW]::Pid($h) -eq [int]$A.self) { throw 'Öndeki pencere JARVIS; yazılacak pencereyi önce öne getirin.' }
$pw = $false
try { $pw = [bool][System.Windows.Automation.AutomationElement]::FocusedElement.Current.IsPassword } catch {}
if ($pw) { throw 'Odaktaki alan şifre kutusu; yazılmadı.' }
[System.Windows.Forms.SendKeys]::SendWait([string]$A.t)
if ($A.enter) { Start-Sleep -Milliseconds 120; [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
$true
`;

/* ---------- Görsel kontrol (Adım 7) ---------- */

/** Öndeki pencerenin görünür, tıklanabilir/yazılabilir öğeleri (UI Automation). Koordinatlar fiziksel piksel. */
export const UI_ELEMENTS = String.raw`
$h = [JW]::Fg()
$wpid = [JW]::Pid($h)
if ($wpid -eq [int]$A.self) { throw 'Öndeki pencere JARVIS.' }
$name = ''; try { $name = (Get-Process -Id $wpid).ProcessName } catch {}
$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$types = @($CT::Button, $CT::Hyperlink, $CT::Edit, $CT::ComboBox, $CT::CheckBox, $CT::RadioButton, $CT::MenuItem, $CT::TabItem, $CT::ListItem, $CT::SplitButton, $CT::TreeItem)
$conds = $types | ForEach-Object { New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $_) }
$or = [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]$conds)
$vis = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$cond = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@($or, $vis))
$root = $AE::FromHandle([IntPtr]$h)
$sw = [Diagnostics.Stopwatch]::StartNew()
$out = New-Object System.Collections.ArrayList
foreach ($e in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
  if ($out.Count -ge 200 -or $sw.ElapsedMilliseconds -gt 6000) { break }
  try {
    $c = $e.Current; $r = $c.BoundingRectangle
    if ($r.IsEmpty -or $r.Width -lt 4 -or $r.Height -lt 4) { continue }
    $n = $c.Name; if (-not $n) { $n = $c.HelpText }
    [void]$out.Add(@{ name = [string]$n; type = $c.ControlType.ProgrammaticName.Replace('ControlType.', ''); x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height })
  } catch {}
}
@{ app = $name; title = [JW]::Title($h); elements = $out }
`;

/** O noktadaki gerçek öğe: yapay zekânın iddiası değil, ekrandaki ad. */
export const ELEMENT_AT = String.raw`
$e = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point([double]$A.x, [double]$A.y)))
if (-not $e) { return $null }
$c = $e.Current
$n = $c.Name
# Metin parçasına denk geldiyse adı olan üst öğeye çık (ör. düğmenin içindeki yazı)
$w = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$p = $e; $i = 0
while ((-not $n) -and $p -and $i -lt 4) { $p = $w.GetParent($p); if ($p) { $n = $p.Current.Name }; $i++ }
@{ name = [string]$n; type = $c.ControlType.ProgrammaticName.Replace('ControlType.', ''); self = ([JM]::PidAt([int]$A.x, [int]$A.y) -eq [int]$A.self) }
`;

export const MOUSE_CLICK = String.raw`
if ([JM]::PidAt([int]$A.x, [int]$A.y) -eq [int]$A.self) { throw 'O noktada JARVIS penceresi var; tıklanmadı.' }
[JM]::Click([int]$A.x, [int]$A.y, [bool]$A.right, [bool]$A.dbl); $true
`;

export const MOUSE_WHEEL = String.raw`[JM]::Wheel([int]$A.x, [int]$A.y, [int]$A.n); $true`;

export const KEY_COMBO = String.raw`
if ([JW]::Pid([JW]::Fg()) -eq [int]$A.self) { throw 'Öndeki pencere JARVIS; tuşa basılmadı.' }
[System.Windows.Forms.SendKeys]::SendWait([string]$A.k); $true
`;

/** İzin verilen tuşların SendKeys karşılığı (core/visual.ts KEYS_ALL ile aynı liste). */
export const SENDKEYS: Record<string, string> = {
  enter: '{ENTER}', tab: '{TAB}', 'shift+tab': '+{TAB}', esc: '{ESC}', up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}',
  pageup: '{PGUP}', pagedown: '{PGDN}', home: '{HOME}', end: '{END}', backspace: '{BACKSPACE}', delete: '{DELETE}', space: ' ',
  'ctrl+a': '^a', 'ctrl+c': '^c', 'ctrl+v': '^v', 'ctrl+z': '^z', 'ctrl+f': '^f', 'ctrl+l': '^l', 'ctrl+t': '^t', 'ctrl+w': '^w', 'ctrl+s': '^s',
  'alt+left': '%{LEFT}', 'alt+right': '%{RIGHT}', f5: '{F5}',
};
