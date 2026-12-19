import type { ChatMessage, Risk } from './types.js';

const RANK: Record<Risk, number> = { guvenli: 0, onay: 1, yasak: 2 };
import type { Settings } from './settings.js';
import { hostSupports, type Host, type Prepared, type SkillRegistry, type ToolResult } from './skills.js';
import type { ProxyClient } from './proxy.js';
import { decide } from './policy.js';
import { canType } from './safety.js';
import { summarizeArgs, type ActionLog } from './actionlog.js';

export interface ConfirmRequest {
  /** Kullanıcıya okunacak/gösterilecek soru: "Masaüstündeki rapor.docx silinsin mi?" */
  title: string;
  detail: string;
  skill: string;
  tool: string;
}

export interface TurnOptions {
  userText: string;
  system: string;
  history?: ChatMessage[];
  registry: SkillRegistry;
  host: Host;
  settings: Settings;
  proxy: Pick<ProxyClient, 'chat'>;
  /** Sesli ya da tıklamalı onay. false → işlem yapılmaz. */
  confirm(req: ConfirmRequest): Promise<boolean>;
  log: ActionLog;
  signal: AbortSignal;
  onText?(delta: string): void;
  /** Bu tur internetten okunan içerik ya da ekran görüntüsü içeriyor mu (gizli talimat riski). */
  tainted?: boolean;
  maxSteps?: number;
  /** Tek bir aracın en uzun süresi. */
  toolTimeoutMs?: number;
  /** Testler için saat ve saat dilimi. */
  now?(): Date;
  timeZone?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Yapay zekâya bugünün tarihini ve saatini söyler ("yarın 15:00" gibi istekler için). */
export function nowLine(d: Date, timeZone?: string): string {
  let parts: Record<string, string> = {};
  try {
    for (const p of new Intl.DateTimeFormat('tr-TR', { timeZone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d)) parts[p.type] = p.value;
  } catch { parts = {}; }
  const iso = localIso(d, timeZone);
  const human = parts.day ? `${parts.day} ${parts.month} ${parts.year} ${parts.weekday}, saat ${parts.hour}:${parts.minute}` : iso;
  return `Şu an: ${human} (yerel saat ${iso}${timeZone ? `, ${timeZone}` : ''}).`;
}

/** Yerel tarih-saat: YYYY-AA-GGTSS:DD (saat dilimi verilirse o dilimde). */
export function localIso(d: Date, timeZone?: string): string {
  try {
    const o: Record<string, string> = {};
    for (const p of new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d)) o[p.type] = p.value;
    if (o.year && o.month && o.day) return `${o.year}-${o.month}-${o.day}T${o.hour === '24' ? '00' : o.hour}:${o.minute}`;
  } catch { /* Intl yoksa yerel saat */ }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface TurnResult { text: string; messages: ChatMessage[]; steps: number }

export class StoppedError extends Error {
  constructor() { super('Durduruldu'); this.name = 'AbortError'; }
}

/**
 * Bir konuşma turu: yapay zekâya sorar, istediği araçları risk kuralına göre çalıştırır
 * (gerekirse onay ister), sonucu geri verir; araç kalmayınca son cevabı döndürür.
 */
export async function runTurn(o: TurnOptions): Promise<TurnResult> {
  const maxSteps = o.maxSteps ?? 8;
  const tools = o.registry.toolSchemas(o.host.platform, o.settings, o.host);
  const messages: ChatMessage[] = [{ role: 'system', content: `${o.system}\n- ${nowLine(o.now?.() ?? new Date(), o.timeZone)}` }, ...(o.history ?? []), { role: 'user', content: o.userText }];
  let tainted = Boolean(o.tainted);
  const check = () => { if (o.signal.aborted) throw new StoppedError(); };

  for (let step = 1; step <= maxSteps; step++) {
    check();
    const res = await o.proxy.chat({ messages, tools: tools.length ? tools : undefined, signal: o.signal }, o.onText);
    check();
    if (!res.toolCalls.length) {
      messages.push({ role: 'assistant', content: res.text });
      return { text: res.text, messages: messages.slice(1), steps: step };
    }
    messages.push({ role: 'assistant', content: res.text || null, tool_calls: res.toolCalls });

    for (const call of res.toolCalls) {
      check();
      const out = await runOne(call.function.name, call.function.arguments);
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out.ok ? { sonuc: out.result } : { hata: out.error }).slice(0, 8000) });
    }
  }
  const text = 'Bu iş çok fazla adım sürdü, burada durdum.';
  messages.push({ role: 'assistant', content: text });
  return { text, messages: messages.slice(1), steps: maxSteps };

  function typingAllowed(fn: (a: any) => string, args: unknown) { return typingAllowedFor(o.host, fn, args); }

  async function runOne(name: string, rawArgs: string): Promise<ToolResult> {
    const ts = new Date().toISOString();
    const found = o.registry.find(name);
    let args: Record<string, unknown> = {};
    try { args = rawArgs ? JSON.parse(rawArgs) : {}; } catch { return { ok: false, error: 'Araç parametreleri okunamadı (geçersiz JSON).' }; }
    if (!found || !found.skill.platformlar.includes(o.host.platform) || !hostSupports(found.skill, o.host) || !o.registry.isEnabled(found.skill, o.settings)) {
      return { ok: false, error: `"${name}" bu cihazda kullanılamıyor ya da kapalı.` };
    }
    const base = { ts, skill: found.skill.id, tool: name, args: summarizeArgs(args) };
    let risk = found.risk;
    let preparedTitle: string | undefined;
    let preparedDetail: string | undefined;
    let always = Boolean(found.tool.herZamanSor);
    if (found.tool.prepare) {
      let p: Prepared;
      try { p = await found.tool.prepare(args, { host: o.host, settings: o.settings, signal: o.signal }); }
      catch (err) { p = { refuse: String((err as Error)?.message ?? err) }; }
      check();
      if (p.refuse) {
        await o.log.append({ ...base, decision: 'reddet', ok: false, result: summarizeArgs(p.refuse, 200) });
        return { ok: false, error: p.refuse };
      }
      if (p.risk && RANK[p.risk] > RANK[risk]) risk = p.risk;
      preparedTitle = p.title;
      preparedDetail = p.detail;
      if (p.herZamanSor) always = true;
    }
    let decision = decide(risk, o.settings, tainted);
    if (always && decision === 'calistir') decision = 'onay';
    if (decision === 'reddet') {
      await o.log.append({ ...base, decision, ok: false, result: 'yasak' });
      return { ok: false, error: 'Bu işlem güvenlik kuralları gereği yasak; yapılmadı.' };
    }
    let approved: boolean | undefined;
    if (decision === 'onay') {
      const title = preparedTitle ? preparedTitle.slice(0, 200) : found.tool.describe ? safeDescribe(found.tool.describe, args) : `${found.skill.ad}: ${name} çalıştırılsın mı?`;
      approved = await o.confirm({ title, detail: preparedDetail !== undefined ? preparedDetail.slice(0, 1500) : summarizeArgs(args, 600), skill: found.skill.id, tool: name });
      check();
      if (!approved) {
        await o.log.append({ ...base, decision, approved: false, ok: false, result: 'kullanıcı onaylamadı' });
        return { ok: false, error: 'Kullanıcı bu işlemi onaylamadı; yapılmadı. Başka yoldan deneme.' };
      }
    }
    // Sabit kural: şifre, kart ve banka sayfalarında asla yazma. Onaydan SONRA (kullanıcı bu arada pencere değiştirmiş olabilir) denetlenir.
    if (found.tool.typesText) {
      const verdict = await typingAllowed(found.tool.typesText, args);
      if (!verdict.ok) {
        await o.log.append({ ...base, decision: 'reddet', ...(approved !== undefined ? { approved } : {}), ok: false, result: `yazma kuralı: ${verdict.reason}` });
        return { ok: false, error: `Güvenlik kuralı: ${verdict.reason} Bu yüzden yazı yazılmadı. Kullanıcıya söyle; başka yoldan deneme.` };
      }
    }
    const t0 = Date.now();
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    o.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ac.abort(), found.tool.timeoutMs ?? o.toolTimeoutMs ?? 60_000);
    let out: ToolResult;
    try {
      out = await found.tool.run(args, { host: o.host, settings: o.settings, signal: ac.signal });
    } catch (err) {
      out = { ok: false, error: o.signal.aborted ? 'Durduruldu.' : ac.signal.aborted ? 'Zaman aşımı.' : String((err as Error)?.message ?? err) };
    } finally {
      clearTimeout(timer);
      o.signal.removeEventListener('abort', onAbort);
    }
    if (found.tool.taints) tainted = true; // dış içerik okundu: bundan sonraki riskli işler sorulur
    await o.log.append({
      ...base, decision: o.signal.aborted ? 'durduruldu' : decision, ...(approved !== undefined ? { approved } : {}),
      ok: out.ok, result: summarizeArgs(out.ok ? out.result : out.error, 200), ms: Date.now() - t0,
    });
    check();
    return out;
  }
}

/** Odak bilinemiyorsa yazmaz (kural "asla" olduğu için güvenli taraf seçilir). */
async function typingAllowedFor(host: Host, fn: (a: any) => string, args: unknown): Promise<{ ok: boolean; reason?: string }> {
  let text: string;
  try { text = String(fn(args) ?? ''); } catch { return { ok: false, reason: 'Yazılacak metin okunamadı.' }; }
  if (!host.focusInfo) return { ok: false, reason: 'Öndeki pencere denetlenemiyor.' };
  let focus;
  try { focus = await host.focusInfo(); } catch { return { ok: false, reason: 'Öndeki pencere denetlenemedi.' }; }
  return canType(focus, text);
}

function safeDescribe(fn: (a: any) => string, args: unknown): string {
  try { return String(fn(args)).slice(0, 200); } catch { return 'Bu işlem yapılsın mı?'; }
}

/** Acil durdurma: her tur bu denetleyiciden sinyal alır; stopAll() hepsini anında keser. */
export class StopController {
  private ac = new AbortController();
  get signal(): AbortSignal { return this.ac.signal; }
  /** Yeni bir iş başlarken çağrılır (önceki durdurulmuşsa temiz sinyal verir). */
  begin(): AbortSignal {
    if (this.ac.signal.aborted) this.ac = new AbortController();
    return this.ac.signal;
  }
  stopAll(): void { this.ac.abort(); this.ac = new AbortController(); }
}
