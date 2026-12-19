import { redact } from './safety.js';
import type { Decision } from './policy.js';

/** İşlem geçmişi kaydı: her araç çağrısı, kararı ve sonucu zaman damgasıyla. */
export interface ActionEntry {
  ts: string;
  skill: string;
  tool: string;
  args: string;
  decision: Decision | 'durduruldu';
  approved?: boolean;
  ok?: boolean;
  result?: string;
  ms?: number;
}

export interface ActionLog {
  append(entry: ActionEntry): void | Promise<void>;
}

/** Argümanları kısaltır ve hassas bilgileri maskeler. */
export function summarizeArgs(args: unknown, max = 300): string {
  let s: string;
  try { s = JSON.stringify(args) ?? ''; } catch { s = String(args); }
  s = redact(s);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

export class MemoryActionLog implements ActionLog {
  readonly entries: ActionEntry[] = [];
  append(e: ActionEntry) { this.entries.push(e); }
}
