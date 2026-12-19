import type { AssistantState } from './types.js';

const ALLOWED: Record<AssistantState, readonly AssistantState[]> = {
  uyku: ['dinliyor', 'konusuyor'],
  dinliyor: ['uyku', 'dusunuyor', 'konusuyor'],
  dusunuyor: ['konusuyor', 'dinliyor', 'uyku'],
  konusuyor: ['dinliyor', 'uyku', 'dusunuyor'],
};

/** Asistan durum makinesi: geçersiz geçişleri yok sayar, dinleyicilere haber verir (küre, durum yazısı). */
export class StateMachine {
  private current: AssistantState = 'uyku';
  private readonly listeners = new Set<(s: AssistantState, prev: AssistantState) => void>();

  get state(): AssistantState { return this.current; }

  set(next: AssistantState): boolean {
    if (next === this.current) return false;
    if (!ALLOWED[this.current].includes(next)) return false;
    const prev = this.current;
    this.current = next;
    for (const l of this.listeners) l(next, prev);
    return true;
  }

  /** Acil durdurma ve hatalar için: her durumdan uykuya. */
  reset(): void {
    if (this.current === 'uyku') return;
    const prev = this.current;
    this.current = 'uyku';
    for (const l of this.listeners) l('uyku', prev);
  }

  on(fn: (s: AssistantState, prev: AssistantState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
