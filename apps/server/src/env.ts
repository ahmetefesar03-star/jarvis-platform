/** Workers KV'nin kullandığımız kısmı (testte bellek içi sahtesiyle değiştirilir). */
export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts?: { prefix?: string }): Promise<{ keys: { name: string }[] }>;
}

export interface Env {
  DEVICES: KV;
  /** Telefon ↔ bilgisayar rölesi (Durable Object). Yoksa /v1/relay 503 döner. */
  RELAY?: { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request): Promise<Response> } };
  // Gizli değerler (wrangler secret put)
  PAIRING_CODE?: string;
  ABACUS_KEY?: string;
  GROQ_KEY?: string;
  ELEVENLABS_KEY?: string;
  // Gizli olmayan ayarlar (wrangler.toml [vars])
  CHAT_MODEL?: string;
  VISION_MODEL?: string;
  GROQ_MODEL?: string;
  STT_MODEL?: string;
  TTS_MODEL?: string;
  ALLOWED_ORIGINS?: string;
  // Yalnızca testler için: dış servis adresleri
  ABACUS_URL?: string;
  GROQ_URL?: string;
  ELEVENLABS_URL?: string;
}
