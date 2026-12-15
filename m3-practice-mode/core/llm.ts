/**
 * Small LLM client for the live practice mode. Gemini by default; "offline" means no model at all.
 *
 * The key is read from a .env file (never from the code):
 *   m3-practice-mode/.env, then the current folder, then ../m2-backend/llm_wording_engine/.env
 * Only public information is ever sent to the model: names, roles, the terms on the table and the
 * chat itself. Walk-away points, hidden priorities and limits never leave the engine.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface LLMCall {
  purpose: string;           // "understand human" | "voice Vendor" | ...
  provider: string;
  model: string;
  ms: number;
  ok: boolean;
  error?: string;
}

export interface LLM {
  provider: 'gemini' | 'mock';
  model: string;
  /** returns the model's text (JSON when json=true). Throws LLMError on failure. */
  complete(system: string, user: string, opts?: { json?: boolean; purpose?: string; temperature?: number }): Promise<string>;
}

export class LLMError extends Error {}

const here = dirname(fileURLToPath(import.meta.url));

/** Load KEY=value lines from the first .env found. Existing environment variables win. */
export function loadEnv(): string | null {
  const candidates = [
    join(here, '..', '.env'),
    resolve(process.cwd(), '.env'),
    join(here, '..', '..', 'm2-backend', 'llm_wording_engine', '.env'),
    join(here, '..', '..', 'backend', 'llm_wording_engine', '.env'),
  ];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    for (const raw of readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = raw.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m || raw.trim().startsWith('#')) continue;
      const v = m[2].replace(/^["']|["']$/g, '');
      if (v && !process.env[m[1]]) process.env[m[1]] = v;
    }
    return p;
  }
  return null;
}

type Listener = (c: LLMCall) => void;
const listeners = new Set<Listener>();
/** Subscribe to every model call (used by the live log). Returns an unsubscribe function. */
export function onLLMCall(fn: Listener): () => void { listeners.add(fn); return () => listeners.delete(fn); }
const emit = (c: LLMCall) => listeners.forEach(l => { try { l(c); } catch { /* ignore */ } });

export class GeminiLLM implements LLM {
  provider = 'gemini' as const;
  model: string;
  private key: string;
  private noThinking = false;
  /** after a rate limit the model is skipped for a short time so the session never stalls */
  private coolUntil = 0;
  static BASE = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';

  constructor(key?: string, model?: string) {
    const k = key || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!k) throw new LLMError('GEMINI_API_KEY is not set. Put it in m3-practice-mode/.env');
    this.key = k;
    this.model = model || process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
  }

  private thinking() {
    const v = this.model.match(/gemini-(\d+)/);
    const major = v ? Number(v[1]) : 0;
    if (major >= 3) return { thinkingLevel: 'low' };
    if (this.model.includes('2.5')) return { thinkingBudget: 0 };
    return null;
  }

  async complete(system: string, user: string, opts: { json?: boolean; purpose?: string; temperature?: number } = {}) {
    const t0 = Date.now();
    const purpose = opts.purpose ?? 'call';
    if (Date.now() < this.coolUntil) {
      const e = 'rate limited a moment ago, skipping the model for a few seconds';
      emit({ purpose, provider: this.provider, model: this.model, ms: 0, ok: false, error: e });
      throw new LLMError(e);
    }
    const body: any = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: opts.temperature ?? 0.7, maxOutputTokens: 400, ...(opts.json ? { responseMimeType: 'application/json' } : {}) },
    };
    const tc = this.noThinking ? null : this.thinking();
    if (tc) body.generationConfig.thinkingConfig = tc;
    try {
      let r = await this.post(body);
      if (r.status === 400 && tc) {                 // this model does not accept the thinking setting
        this.noThinking = true; delete body.generationConfig.thinkingConfig;
        r = await this.post(body);
      }
      if (r.status === 429) { this.coolUntil = Date.now() + 20000; throw new LLMError('rate limited by Gemini (429), using offline wording for 20 s'); }
      if (!r.ok) throw new LLMError(`Gemini HTTP ${r.status}: ${(await r.text()).slice(0, 160)}`);
      const data: any = await r.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      if (!parts) throw new LLMError('Gemini returned no text (possibly blocked by its safety filter)');
      const text = parts.filter((p: any) => !p.thought).map((p: any) => p.text || '').join('').trim();
      emit({ purpose, provider: this.provider, model: this.model, ms: Date.now() - t0, ok: true });
      return text;
    } catch (e: any) {
      const msg = e?.name === 'AbortError' || e?.name === 'TimeoutError' ? 'Gemini timed out after 15 s' : String(e?.message || e);
      emit({ purpose, provider: this.provider, model: this.model, ms: Date.now() - t0, ok: false, error: msg });
      throw e instanceof LLMError ? e : new LLMError(msg);
    }
  }

  private post(body: unknown) {
    return fetch(`${GeminiLLM.BASE}/models/${this.model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  }
}

/** A stand-in model for tests: answers with whatever the handler returns. */
export class MockLLM implements LLM {
  provider = 'mock' as const;
  model = 'mock';
  calls: { system: string; user: string; purpose?: string }[] = [];
  constructor(private handler: (system: string, user: string, purpose?: string) => string | Promise<string>) {}
  async complete(system: string, user: string, opts: { purpose?: string } = {}) {
    this.calls.push({ system, user, purpose: opts.purpose });
    const t0 = Date.now();
    try {
      const out = await this.handler(system, user, opts.purpose);
      emit({ purpose: opts.purpose ?? 'call', provider: 'mock', model: 'mock', ms: Date.now() - t0, ok: true });
      return out;
    } catch (e: any) {
      emit({ purpose: opts.purpose ?? 'call', provider: 'mock', model: 'mock', ms: Date.now() - t0, ok: false, error: String(e?.message || e) });
      throw new LLMError(String(e?.message || e));
    }
  }
}

/** "gemini" or "offline" (also accepts "auto": Gemini when a key is present). */
export function makeLLM(provider: string = 'auto'): LLM | null {
  loadEnv();
  if (provider === 'offline') return null;
  const hasKey = !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
  if (provider === 'auto' && !hasKey) return null;
  return new GeminiLLM();
}

/** Pull the first JSON object out of a model reply (models sometimes wrap it in ``` fences). */
export function parseJSON(text: string): any {
  const s = text.replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(s); } catch { /* fall through */ }
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* fall through */ } }
  throw new LLMError('model did not return valid JSON');
}
