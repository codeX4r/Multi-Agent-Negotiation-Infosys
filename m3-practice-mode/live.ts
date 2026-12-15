/**
 * Live practice mode in the terminal: type anything, Gemini reads it, the team's engine decides,
 * Gemini voices the agents, and every step is shown underneath.
 *
 *   npx tsx live.ts                               # vendor, Gemini if a key is in .env
 *   npx tsx live.ts --scenario job --seat recruiter
 *   npx tsx live.ts --provider offline            # no model, rules + engine wording
 *   npx tsx live.ts --quiet                       # hide the under-the-hood lines
 */
import * as readline from 'node:readline';
import { createLiveSession, type LiveEvent } from './core/live';
import { installSeed } from './core/rng';

const C = process.env.NO_COLOR ? { g: '', r: '', y: '', c: '', m: '', d: '', b: '', v: '', x: '' }
  : { g: '\x1b[92m', r: '\x1b[91m', y: '\x1b[93m', c: '\x1b[96m', m: '\x1b[95m', d: '\x1b[2m', b: '\x1b[1m', v: '\x1b[94m', x: '\x1b[0m' };
const arg = (n: string, d?: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const pos = process.argv.slice(2).filter(a => !a.startsWith('--') && !process.argv[process.argv.indexOf(a) - 1]?.startsWith('--'));
const scenario = (arg('scenario') ?? pos.find(a => ['vendor', 'job', 'budget'].includes(a)) ?? 'vendor') as 'vendor' | 'job' | 'budget';
const quiet = process.argv.includes('--quiet');
if (arg('seed')) installSeed(Number(arg('seed')));

export function printer(quietMode = false) {
  return (e: LiveEvent) => {
    const hood = (s: string) => { if (!quietMode) console.log(`${C.d}   · ${s}${C.x}`); };
    switch (e.type) {
      case 'understood': return hood(`read as ${C.c}${e.u.intent}${C.d} by ${e.u.source}${e.u.fallback ? ` (Gemini not used: ${e.u.fallback})` : ''}, ${e.turnUsed ? 'turn used' : 'turn kept'}${e.u.why ? ': ' + e.u.why : ''}`);
      case 'llm': return hood(`${e.call.ok ? C.g + 'gemini' : C.r + 'gemini failed'}${C.d} ${e.call.purpose}, ${e.call.ms} ms${e.call.ok ? '' : ': ' + e.call.error}`);
      case 'ai': {
        const col = e.decision === 'accept' ? C.g : e.decision === 'reject' ? C.r : C.y;
        console.log(`\n${C.b}${e.name}${C.x} ${col}${e.decision.toUpperCase()}${C.x}  ${C.d}${e.tone ?? ''}${C.x}\n  "${e.text}"`);
        if (e.terms) console.log(`  ${C.c}${e.terms}${C.x}`);
        if (e.voice) hood(e.voice.source === 'gemini' ? 'voiced by Gemini, numbers checked' : e.voice.fallback ? `${C.y}engine wording${C.d}, Gemini line not used: ${e.voice.fallback}` : 'engine wording');
        if (e.checks.length) hood(e.checks.map(c => `${c.pass ? C.g + '✓' : C.r + '✗'} ${c.label}${C.d}`).join('  '));
        return;
      }
      case 'reply':
        console.log(`\n${C.b}${e.name}${C.x} ${C.v}REPLY (turn kept)${C.x}\n  "${e.text}"`);
        return hood(e.voice.source === 'gemini' ? 'written by Gemini, checked' : e.voice.fallback ? `offline reply, Gemini line not used: ${e.voice.fallback}` : 'offline reply');
      case 'system': return console.log(`${/\(yes \/ no\)/.test(e.text) ? C.y : C.d}  [${e.text}]${C.x}`);
      case 'note': return console.log(`${C.y}  ${e.text}${C.x}`);
      case 'checks': return hood(e.checks.map(c => `${c.pass ? C.g + '✓' : C.r + '✗'} ${c.label}${C.d}`).join('  '));
      default: return;
    }
  };
}

const isMain = process.argv[1] && /live\.ts$/.test(process.argv[1]);
if (isMain) (async () => {
  const L = await createLiveSession({ scenario, seat: arg('seat'), provider: arg('provider', 'auto') });
  const st = L.snapshot();
  console.log(`${C.b}PRACTICE MODE, LIVE · ${st.scenario}${C.x}  ${st.provider === 'offline' ? C.y + 'offline (rules + engine wording)' : C.g + 'Gemini ' + st.model}${C.x}`);
  console.log(`You are ${C.b}${st.you.name}${C.x} (${st.you.title}). ${st.you.goal}`);
  console.log(`${C.d}${st.you.limits.join('; ')}${C.x}`);
  console.log(`${C.d}Type anything. Offers in words, questions, small talk, even nonsense. /quit to stop.${C.x}`);
  L.on(printer(quiet));
  await L.start();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  const prompt = () => { const t = L.snapshot().table; if (t) console.log(`\n${C.d}On the table (${t.byName}): ${t.terms}${C.x}`); rl.setPrompt(`${C.m}You> ${C.x}`); rl.prompt(); };
  let queue = Promise.resolve();
  rl.on('line', line => {
    queue = queue.then(async () => {
      if (line.trim() === '/quit') { finish(); return; }
      await L.say(line);
      if (L.snapshot().status !== 'running') { finish(); return; }
      prompt();
    });
  });
  rl.on('close', () => queue.then(finish));
  let finished = false;
  function finish() {
    if (finished) return; finished = true;
    const s = L.snapshot();
    console.log(`\n${C.b}${s.status === 'deal' ? C.g + 'Deal reached' : s.status === 'running' ? 'Stopped' : C.r + 'No deal'}${C.x}${s.table && s.status === 'deal' ? `: ${s.table.terms}` : ''}`);
    console.log(`Realism checks: ${C.g}${s.checks.pass} passed${C.x}, ${s.checks.fail ? C.r : ''}${s.checks.fail} failed${C.x}`);
    L.close(); process.exit(0);
  }
  prompt();
})();
