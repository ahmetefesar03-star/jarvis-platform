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
  /** Google OAuth istemcisi (Adım 8). Sır yenileme jetonunu şifrelemekte de kullanılır. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  // Gizli olmayan ayarlar (wrangler.toml [vars])
  CHAT_MODEL?: string;
  VISION_MODEL?: string;
  GROQ_MODEL?: string;
  STT_MODEL?: string;
  /** ElevenLabs konuşma tanıma modeli (boşsa scribe_v1, olmazsa scribe_v2). */
  STT_XI_MODEL?: string;
  TTS_MODEL?: string;
  ALLOWED_ORIGINS?: string;
  /** Sunucunun herkese açık adresi (Google yönlendirme adresi için); boşsa isteğin adresi kullanılır. */
  PUBLIC_URL?: string;
  // Yalnızca testler için: dış servis adresleri
  ABACUS_URL?: string;
  GROQ_URL?: string;
  ELEVENLABS_URL?: string;
  GOOGLE_OAUTH_URL?: string;
  GOOGLE_API_URL?: string;
  GOOGLE_AUTH_URL?: string;
}
