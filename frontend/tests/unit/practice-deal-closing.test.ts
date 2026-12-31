/** Practice mode: whoever made the offer on the table has already agreed to it. */
import { it, expect } from 'vitest';
import { NegotiationEngine } from '@/engine/orchestrator';
import { getScenario } from '@/engine/scenarios';
async function setup(replies: any[]) {
  const sc: any = getScenario('vendor'); const e: any = new NegotiationEngine();
  const agents = sc.roles.map((r: any, i: number) => ({ ...r, seat: i+1, human: r.id==='buyer', color:'#fff', w: Object.fromEntries(Object.entries(r.prefs).map(([k,p]: any)=>[k,p.w])) }));
  e.init({ scenario:'vendor', mode:'practice', rounds:12, climate:'volatile', eventFreq:0, deadlockN:3, backdrop:'tradefloor', orchestrator:{roles:['timekeeper','enforcer'],autonomy:2}, scenarioDef:sc, agents }, { agentTurn: async()=>replies.shift() });
  return e;
}
const X=(price:number,delivery:number)=>({price,delivery,warranty:12,payment:45});
const run=async(e:any)=>{for(let i=0;i<8&&!e.state.waitingHuman&&e.state.status==='running';i++)await e.step()};
it('both accept human offer => deal', async()=>{
  const e=await setup([{decision:'open',offer:X(1250000,40),message:'a',reasoning:''},{decision:'counter',offer:X(1150000,40),message:'b',reasoning:''},{decision:'accept',offer:null,message:'c',reasoning:''},{decision:'accept',offer:null,message:'d',reasoning:''}]);
  await run(e); e.humanAct({type:'offer',x:X(1090000,28),text:''}); await run(e);
  expect(e.state.status).toBe('deal');
  expect(e.state.offers.filter((o:any)=>o.by==='buyer').length).toBe(1);
});
it('agent counter, human accept, others accept => deal ', async()=>{
  const e=await setup([{decision:'open',offer:X(1250000,40),message:'a',reasoning:''},{decision:'counter',offer:X(1100000,30),message:'b',reasoning:''},{decision:'accept',offer:null,message:'c',reasoning:''},{decision:'accept',offer:null,message:'d',reasoning:''}]);
  await run(e); expect(e.humanAct({type:'accept',text:'I accept these terms.'}).ok).toBe(true); await run(e);
  expect(e.state.status).toBe('deal');
});
const A={decision:'accept',offer:null,message:'c',reasoning:''};
it('closes in the same round when others accepted an agent offer', async()=>{
  const e=await setup([{decision:'open',offer:X(1100000,30),message:'a',reasoning:''},A]);
  await run(e); expect(e.state.status).toBe('running'); e.humanAct({type:'accept',text:''}); expect(e.state.status).toBe('deal');
});
it('does not close with only one acceptance', async()=>{
  const e=await setup([{decision:'open',offer:X(1250000,40),message:'a',reasoning:''},{decision:'counter',offer:X(1150000,40),message:'b',reasoning:''},A,{decision:'message',offer:null,message:'hmm',reasoning:''}]);
  await run(e); e.humanAct({type:'offer',x:X(1090000,28),text:''}); await run(e); expect(e.state.status).toBe('running');
});
it('a counteroffer clears earlier acceptances and the new terms can still close', async()=>{
  const e=await setup([{decision:'open',offer:X(1250000,40),message:'a',reasoning:''},{decision:'counter',offer:X(1150000,40),message:'b',reasoning:''},A,{decision:'counter',offer:X(1080000,29),message:'z',reasoning:''},A]);
  await run(e); e.humanAct({type:'offer',x:X(1090000,28),text:''}); await run(e); expect(e.state.status).toBe('running');
  e.humanAct({type:'accept',text:''}); await run(e); expect(e.state.status).toBe('deal'); expect(e.state.table.x.price).toBe(1080000);
  const r=e.report(); expect(r.deal).toBe(true); expect(r.per.find((p:any)=>p.human).offers).toBe(1);
});
it('mediator offer still needs all three', async()=>{
  const e=await setup([{decision:'open',offer:X(1250000,40),message:'a',reasoning:''},{decision:'counter',offer:X(1150000,40),message:'b',reasoning:''},A,A]);
  await run(e); e.state.table={by:'orchestrator',x:X(1100000,30),round:1,turn:2}; e.state.accepts=[];
  e.humanAct({type:'accept',text:''}); expect(e.state.status).toBe('running'); await run(e); expect(e.state.status).toBe('deal');
});
