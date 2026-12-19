import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

/**
 * Tek bir PowerShell süreci açık tutulur; her istek satır olarak gider, cevap satır olarak gelir.
 * Böylece her işlemde PowerShell'i yeniden başlatmanın ~0,5 sn gecikmesi olmaz.
 * Betikler ve argümanlar base64 ile gider: tırnak/enjeksiyon sorunu olmaz.
 * Takılan ya da durdurulan istekte süreç öldürülür, sonraki istekte yeniden açılır.
 */
const LOOP = String.raw`
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Console]::InputEncoding = [Text.Encoding]::UTF8
function J($s) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s)) }
function B($s) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$s)) }
__PRELUDE__
[Console]::Out.WriteLine('READY'); [Console]::Out.Flush()
while (($l = [Console]::In.ReadLine()) -ne $null) {
  $p = $l.Split(' ')
  if ($p.Length -lt 3) { continue }
  $id = $p[0]
  try {
    $ErrorActionPreference = 'Stop'
    $A = (J $p[2]) | ConvertFrom-Json
    $r = & ([ScriptBlock]::Create((J $p[1])))
    $j = if ($null -eq $r) { 'null' } else { ConvertTo-Json -InputObject $r -Compress -Depth 6 }
    [Console]::Out.WriteLine("$id ok " + (B $j))
  } catch {
    [Console]::Out.WriteLine("$id err " + (B $_.Exception.Message))
  }
  [Console]::Out.Flush()
}
`;

type Pending = { resolve(v: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout };

export class PsWorker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private buf = '';
  private seq = 0;
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly prelude: string, private readonly exe = process.env.JARVIS_TEST_PWSH || 'powershell.exe') {}

  /** Uygulama açılınca çağrılır: C# türleri önceden derlenir, ilk komut beklemez. */
  warm(): void { void this.start().catch(() => {}); }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const script = LOOP.replace('__PRELUDE__', this.prelude);
    const enc = Buffer.from(script, 'utf16le').toString('base64');
    const p = spawn(this.exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], { windowsHide: true });
    this.proc = p;
    this.buf = '';
    this.ready = new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => { reject(new Error('PowerShell başlatılamadı (zaman aşımı).')); this.reset(); }, 30_000);
      const onLine = (line: string) => {
        if (line === 'READY') { clearTimeout(t); resolve(); return; }
        const [id, kind, data] = line.split(' ');
        const pend = id ? this.pending.get(id) : undefined;
        if (!pend) return;
        this.pending.delete(id!);
        clearTimeout(pend.timer);
        const text = Buffer.from(data ?? '', 'base64').toString('utf8');
        if (kind === 'ok') { try { pend.resolve(JSON.parse(text)); } catch { pend.resolve(text); } } else pend.reject(new Error(text || 'PowerShell hatası'));
      };
      p.stdout.setEncoding('utf8');
      p.stdout.on('data', (d: string) => {
        this.buf += d;
        let i: number;
        while ((i = this.buf.indexOf('\n')) >= 0) { const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (line) onLine(line); }
      });
      p.stderr.on('data', () => { /* yok say: hatalar satır olarak gelir */ });
      // Eski (öldürülmüş) sürecin olayları yeni süreci etkilemesin
      p.on('error', (e) => { clearTimeout(t); reject(e); if (this.proc === p) this.reset(e); });
      p.on('exit', () => { clearTimeout(t); reject(new Error('PowerShell kapandı.')); if (this.proc === p) this.reset(); });
    });
    return this.ready;
  }

  private reset(err: Error = new Error('PowerShell yeniden başlatıldı.')) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
    const proc = this.proc;
    this.proc = null;
    this.ready = null;
    if (proc && proc.exitCode === null) { try { proc.kill(); } catch { /* zaten kapalı */ } }
  }

  /** Betiği çalıştırır; betik $A ile argümanlara erişir ve tek bir değer döndürür. */
  async run<T = unknown>(script: string, args: unknown = {}, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
    if (opts.signal?.aborted) throw abortError();
    await this.start();
    const id = String(++this.seq);
    const line = `${id} ${Buffer.from(script, 'utf8').toString('base64')} ${Buffer.from(JSON.stringify(args ?? {}), 'utf8').toString('base64')}\n`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('İşlem zaman aşımına uğradı.')); this.reset(); }, opts.timeoutMs ?? 15_000);
      timer.unref?.();
      const onAbort = () => { if (this.pending.has(id)) { this.pending.delete(id); clearTimeout(timer); reject(abortError()); this.reset(); } };
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (v) => { opts.signal?.removeEventListener('abort', onAbort); resolve(v as T); },
        reject: (e) => { opts.signal?.removeEventListener('abort', onAbort); reject(e); },
        timer,
      });
      this.proc!.stdin.write(line);
    });
  }

  dispose() { this.reset(); }
}

function abortError() { const e = new Error('Durduruldu'); e.name = 'AbortError'; return e; }
