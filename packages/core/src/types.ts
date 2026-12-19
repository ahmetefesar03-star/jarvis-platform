/** Uygulamanın çalıştığı yer. */
export type Platform = 'mobil' | 'masaustu';

/** Risk seviyesi: güvenli → doğrudan çalışır, onay → kullanıcıya sorulur, yasak → asla çalışmaz. */
export type Risk = 'guvenli' | 'onay' | 'yasak';

/** Asistanın görünen durumu (küre bu duruma göre renk/hareket değiştirir). */
export type AssistantState = 'uyku' | 'dinliyor' | 'dusunuyor' | 'konusuyor';

/** JSON Schema (araç parametreleri için, OpenAI uyumlu). */
export interface JsonSchema {
  type: 'object';
  properties: Record<string, { type: string; description?: string; enum?: readonly string[]; items?: unknown; minimum?: number; maximum?: number }>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
