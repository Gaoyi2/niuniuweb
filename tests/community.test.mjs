import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCosmosService } from '../cosmos.mjs';
import { AnalysisBusy } from '../analysis-control.mjs';

test('busy overview retains home without extending expiry, suppresses retries, never sends false offline', async t=>{
  const start=Date.parse('2026-12-19T12:00:00+08:00');
  t.mock.timers.enable({apis:['Date'],now:start});
  t.mock.method(globalThis,'fetch',async()=>{ throw Error('offline'); });
  const dataDir=mkdtempSync(join(tmpdir(),'nncm-test-'));
  t.after(()=>rmSync(dataDir,{recursive:true,force:true}));
  let calls=0, busy=false, validUntil=start+330000;
  const db={ qAll:async()=>[],qGet:async()=>({c:1,slug:'bangbang',room_id:'1'}),qRun:async()=>({}) };
  const svc=await createCosmosService({
    db,dataDir,log(){},checkRateLimit:()=>true,getClientIp:()=>'127.0.0.1',
    async getLiveOverviewToday(){
      calls++;
      if(busy) throw busy;
      return {generated_at:start,validUntil,rooms:[{room_id:'1',live_status:'ON'}],totals:{chats:42}};
    }
  });
  t.after(()=>svc.close());
  async function get(path='home'){
    const url=new URL('http://localhost/api/cosmos/'+path);
    let body;
    await svc.handleRequest({method:'GET',headers:{}},{},url,url.pathname,(_,code,data)=>{
      assert.equal(code,200);
      body=typeof data==='string'?JSON.parse(data):data;
    });
    await new Promise(resolve=>setImmediate(resolve));
    return body;
  }
  assert.equal((await get()).telemetry.chats,42);
  t.mock.timers.tick(9000);
  busy=new AnalysisBusy('full');
  assert.equal((await get()).telemetry.chats,42);
  assert.equal((await get()).generated_at,start);
  assert.equal(calls,2);
  await assert.rejects(get('star/bangbang'),AnalysisBusy);
  await assert.rejects(get('star/bangbang'),AnalysisBusy);
  assert.equal(calls,3);
  t.mock.timers.tick(171000);
  busy=Error('offline');
  await assert.rejects(get(),AnalysisBusy);
  busy=false;
  await assert.rejects(get(),AnalysisBusy);
  t.mock.timers.tick(3001);
  validUntil=Date.now();
  await assert.rejects(get(),AnalysisBusy);
  validUntil=start+330000;
  t.mock.timers.tick(3001);
  assert.equal((await get()).telemetry.chats,42);
  assert.equal((await get('star/bangbang')).star.slug,'bangbang');
});
