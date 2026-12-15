/**
 * Live practice backend: serves the browser demo and runs real sessions on the team's engine.
 *
 *   npx tsx server/server.ts                 # Gemini if a key is in .env, otherwise offline
 *   npx tsx server/server.ts --provider offline
 *   npx tsx server/server.ts --port 9000
 *
 * API (JSON):
 *   GET  /api/info                      provider, model, whether a key was found
 *   POST /api/sessions                  { scenario, seat, provider }  ->  { id }
 *   GET  /api/sessions/:id/events       live event stream (Server-Sent Events)
 *   POST /api/sessions/:id/say          { text }
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createLiveSession, type LiveEvent, type LiveSession } from '../core/live';
import { loadEnv } from '../core/llm';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (n: string, d?: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg('port', process.env.PORT || '8787'));
const DEFAULT_PROVIDER = arg('provider', 'auto')!;
const envPath = loadEnv();
const keyFound = !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
const model = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';

const C = process.stdout.isTTY && !process.env.NO_COLOR
  ? { d: '\x1b[2m', g: '\x1b[92m', y: '\x1b[93m', r: '\x1b[91m', c: '\x1b[96m', m: '\x1b[95m', b: '\x1b[1m', x: '\x1b[0m' }
  : { d: '', g: '', y: '', r: '', c: '', m: '', b: '', x: '' };

interface Entry { live: LiveSession; log: LiveEvent[]; clients: Set<ServerResponse>; at: number }
const sessions = new Map<string, Entry>();

function logToTerminal(id: string, e: LiveEvent) {
  const t = new Date().toTimeString().slice(0, 8), tag = `${C.d}${t} ${id.slice(0, 4)}${C.x}`;
  switch (e.type) {
    case 'human': return console.log(`${tag} ${C.m}HUMAN${C.x}    ${e.text}`);
    case 'understood': return console.log(`${tag} ${C.c}READ AS${C.x}  ${e.u.intent} (${e.u.source}${e.u.fallback ? ', model fallback: ' + e.u.fallback : ''}) ${e.turnUsed ? 'turn used' : 'turn kept'}`);
    case 'ai': return console.log(`${tag} ${C.y}${e.name.toUpperCase()}${C.x} ${e.decision}: ${e.text} ${C.d}[${e.voice?.source ?? 'engine'}${e.voice?.fallback ? ': ' + e.voice.fallback : ''}]${C.x}`);
    case 'reply': return console.log(`${tag} ${C.y}${e.name.toUpperCase()}${C.x} (off-script, ${e.intent}): ${e.text} ${C.d}[${e.voice.source}${e.voice.fallback ? ': ' + e.voice.fallback : ''}]${C.x}`);
    case 'llm': return console.log(`${tag} ${e.call.ok ? C.g : C.r}GEMINI${C.x}   ${e.call.purpose}, ${e.call.ms} ms${e.call.ok ? '' : ', failed: ' + e.call.error}`);
    case 'checks': return console.log(`${tag} CHECKS   ${e.checks.map(c => (c.pass ? C.g + 'pass ' : C.r + 'FAIL ') + c.label + C.x).join(', ')}`);
    case 'system': return console.log(`${tag} ${C.d}SYSTEM   ${e.text}${C.x}`);
    default: return;
  }
}

function send(res: ServerResponse, code: number, body: unknown, type = 'application/json') {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
async function body(req: IncomingMessage): Promise<any> {
  let s = '';
  for await (const ch of req) { s += ch; if (s.length > 20000) break; }
  try { return JSON.parse(s || '{}'); } catch { return {}; }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const p = url.pathname;
    if (req.method === 'GET' && (p === '/' || p === '/index.html'))
      return send(res, 200, readFileSync(join(here, 'public', 'index.html'), 'utf8'), 'text/html; charset=utf-8');
    if (req.method === 'GET' && p === '/api/info')
      return send(res, 200, { keyFound, model, defaultProvider: DEFAULT_PROVIDER === 'auto' ? (keyFound ? 'gemini' : 'offline') : DEFAULT_PROVIDER });

    if (req.method === 'POST' && p === '/api/sessions') {
      const b = await body(req);
      const scenario = ['vendor', 'job', 'budget'].includes(b.scenario) ? b.scenario : 'vendor';
      let provider = b.provider === 'offline' ? 'offline' : b.provider === 'gemini' ? 'gemini' : DEFAULT_PROVIDER;
      if (provider === 'gemini' && !keyFound) provider = 'offline';
      const live = await createLiveSession({ scenario, seat: b.seat || undefined, provider });
      const id = randomUUID();
      const entry: Entry = { live, log: [], clients: new Set(), at: Date.now() };
      sessions.set(id, entry);
      live.on(e => {
        entry.log.push(e); entry.at = Date.now();
        logToTerminal(id, e);
        for (const c of entry.clients) c.write(`data: ${JSON.stringify(e)}\n\n`);
      });
      console.log(`${C.b}New session${C.x} ${id.slice(0, 4)}: ${scenario}, seat ${b.seat || 'default'}, ${live.llm ? 'Gemini ' + live.llm.model : 'offline'}`);
      live.start();
      return send(res, 200, { id });
    }

    const m = p.match(/^\/api\/sessions\/([\w-]+)\/(events|say)$/);
    if (m) {
      const entry = sessions.get(m[1]);
      if (!entry) return send(res, 404, { error: 'session not found, start a new one' });
      if (m[2] === 'events' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        for (const e of entry.log) res.write(`data: ${JSON.stringify(e)}\n\n`);     // replay what happened before connecting
        entry.clients.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 15000);
        req.on('close', () => { clearInterval(ping); entry.clients.delete(res); });
        return;
      }
      if (m[2] === 'say' && req.method === 'POST') {
        const b = await body(req);
        const text = String(b.text ?? '').slice(0, 1000);
        entry.live.say(text).catch(err => console.error(err));
        return send(res, 202, { ok: true });
      }
    }
    send(res, 404, { error: 'not found' });
  } catch (err: any) {
    console.error(err);
    send(res, 500, { error: String(err?.message || err) });
  }
});

setInterval(() => {                              // forget sessions idle for an hour
  for (const [id, e] of sessions) if (Date.now() - e.at > 3600_000) { e.live.close(); sessions.delete(id); }
}, 60_000).unref();

server.listen(PORT, () => {
  console.log(`\n${C.b}Practice Mode, live${C.x}  ->  ${C.c}http://localhost:${PORT}${C.x}`);
  console.log(keyFound ? `${C.g}Gemini key found${C.x} (${envPath ?? 'from the environment'}), model ${model}` : `${C.y}No Gemini key found${C.x}: running offline (rules + engine wording). Put GEMINI_API_KEY in m3-practice-mode/.env to use Gemini.`);
  console.log(`${C.d}Every message and model call is logged here as it happens. Ctrl+C to stop.${C.x}\n`);
});
