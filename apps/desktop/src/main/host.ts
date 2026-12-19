import { shell } from 'electron';
import { spawn } from 'node:child_process';
import type { Host } from '@jarvis/core';
import { FileKV } from './store.js';
import { createPcHost } from './pc.js';

const IS_WIN = process.platform === 'win32';

/** Masaüstünün yeteneklere sunduğu imkânlar. Uygulama/pencere/ses yalnızca Windows'ta (Mac: sonra). */
export function createDesktopHost(opts: { vision?: Host['vision']; beforeVisual?: () => Promise<void> } = {}): Host {
  return {
    platform: 'masaustu',
    storage: new FileKV(),
    async openUrl(url: string) {
      const u = new URL(url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Yalnızca http/https adresleri açılır.');
      await shell.openExternal(u.href);
    },
    runCommand: IS_WIN ? runPowerShell : undefined,
    ...createPcHost({ beforeVisual: opts.beforeVisual }),
    vision: opts.vision,
  };
}

/** PowerShell'i kabuk olmadan, komutu kodlanmış olarak çalıştırır (tırnak/enjeksiyon sorunu olmaz). */
function runPowerShell(command: string, signal: AbortSignal): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const enc = Buffer.from(`$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}`, 'utf16le').toString('base64');
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => { if (out.length < 200_000) out += d; });
    p.stderr.on('data', (d) => { if (err.length < 50_000) err += d; });
    const kill = () => { try { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }); } catch { p.kill(); } };
    signal.addEventListener('abort', kill, { once: true });
    p.on('error', reject);
    p.on('close', (code) => { signal.removeEventListener('abort', kill); resolve({ stdout: out, stderr: err, code: code ?? -1 }); });
  });
}
