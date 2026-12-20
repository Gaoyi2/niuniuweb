import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtempSync, rmSync, copyFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { connection, db } from './scale-db.mjs';
import { now } from './fixture.mjs';
import { ingest } from './ingest.mjs';

const common = ['overview?range=today&compare=1','room/10188?range=today&compare=1',
  'digest','consumers?range=7d','cosmos/home','health'];
const burst = ['overview?range=30d&compare=1','overview?range=30d&compare=1',
  'overview?range=7d','consumers?range=30d','highlights?range=today','pk?a=10188&b=116864&range=today',
  ...['31442620','5','6','7','8','9','10'].map(id=>'room/'+id+'?range=7d'),'cosmos/home','health'];
const p95 = a=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*.95)-1];
const concurrency=process.argv[3]||'1';
assert(['1','2'].includes(concurrency));
async function trial(queueMs,round) {
  const tmp=mkdtempSync(resolve('node_modules/.nncm-scale-'));
  for(const f of [...readdirSync('.').filter(f=>f.endsWith('.mjs')),'config.example.json','lottery_catalog.json'])
    copyFileSync(f,resolve(tmp,f));
  const child=fork(new URL('./server-child.mjs',import.meta.url),[],{silent:true,env:{
    ...process.env, HOST:'127.0.0.1',PORT:'3219',DATA_DIR:tmp,FIXED_TIME:String(now),
    TEST_ENTRY:pathToFileURL(resolve(tmp,'server.mjs')).href,DATABASE_URL:connection,
    NNCM_ANALYSIS_QUEUE_MS:String(queueMs),NNCM_ANALYSIS_CONCURRENCY:concurrency,NNCM_ANALYSIS_CAPACITY:'8',PG_POOL_MAX:'20'
  }});
  child.stderr.pipe(process.stderr);
  child.stdout.on('data',b=>{if(process.env.VERBOSE)process.stdout.write(b)});
  const message=async()=> (await once(child,'message',{signal:AbortSignal.timeout(20000)}))[0];
  const stats=(advance=0)=>{child.send({snapshot:true,advance});return message()};
  const stamp=now+864000000;
  const audit=async()=>Promise.all(['chats','gifts'].map(async table=>
    (await db.qGet('SELECT COUNT(*) n FROM phase1_scale.'+table+' WHERE room_id=\'test\' AND ts=?',stamp)).n));
  const before=await audit();
  const writes=[];
  let stop=false,writer;
  try {
    assert((await message()).ready);
    let last=await stats();
    writer=(async()=>{
      do {
        const started=performance.now();
        writes.push(await ingest(db,tmp));
        await delay(Math.max(0,500-(performance.now()-started)));
      } while(!stop);
    })();
    const get=async route=>{
      const t=performance.now();
      const res=await fetch('http://127.0.0.1:3219/api/'+route,{signal:AbortSignal.timeout(35000)});
      const data=await res.json();
      if (res.status===503) assert(Number(res.headers.get('Retry-After'))>0 && data.error);
      else {
        assert.equal(res.status,200,route+' '+res.status);
        if(route==='health') assert(data.collector_ok);
        if(route==='cosmos/home') assert(data.telemetry.chats>0);
        if(route.startsWith('overview?')) assert(data.totals.chats>0);
      }
      return {route,ms:Math.round(performance.now()-t),status:res.status};
    };
    async function phase(name,paths,groups=1) {
      const responses=[];
      for(let i=0;i<groups;i++) responses.push(...await Promise.all(paths.map(async (path,index)=>{
        if(name==='mixed' && index) await delay(200);
        return get(path);
      })));
      const state=await stats(name==='mixed'?3001:0); // honor Retry-After on the frozen server clock
      const ok=responses.filter(r=>r.status===200);
      if(name==='recovery') assert.equal(ok.length,responses.length,'failed to recover');
      const metrics=state.runtime;
      console.log(JSON.stringify({round,concurrency,queueMs,name,n:responses.length,busy:responses.length-ok.length,
        p95:p95(responses.map(r=>r.ms)),okP95:p95(ok.map(r=>r.ms)),health:Math.max(0,...ok.filter(r=>r.route==='health').map(r=>r.ms)),
        reads:state.queries-last.queries,dbWait:metrics['db.wait']?.maxMs,wait:metrics['analysis.wait']?.maxMs,
        full:metrics['analysis.full']?.n||0,timeout:metrics['analysis.waitTimeout']?.n||0,
        sqlTimeout:metrics['analysis.sqlTimeout']?.n||0,cpuMs:Math.round((state.usec-last.usec)/1000),
        rss:Math.round(state.rss/1048576),memory:state.memory,
        ...(name==='hot'?{}:{details:responses.map(r=>r.status===200?r.ms:'busy')})}));
      last=state;
    }
    if (process.argv[4]==='mixed') {
      // Stay within queue capacity, but start the costly query first.
      await phase('mixed',[burst[0], ...common]);
    } else {
      await phase('cold',common);
      await phase('hot',common,10);
      await phase('burst',burst);
    }
    await phase('recovery',['health','room/116864?range=today','cosmos/home']);
    stop=true;
    await writer;
    const after=await audit();
    assert.deepEqual(after.map((v,i)=>v-before[i]),[100*writes.length,writes.length]);
    console.log(JSON.stringify({round,concurrency,queueMs,name:'writes',batches:writes.length,p95:p95(writes),max:Math.max(...writes)}));
  } finally {
    stop=true;
    if(child.exitCode===null){child.kill();await once(child,'exit')}
    rmSync(tmp,{recursive:true,force:true});
  }
}

try {
  assert.equal((await db.qGet('SELECT current_schema() AS s')).s,'phase1_scale');
  assert.equal((await db.qGet("SELECT count(*) n FROM phase1_scale.chats WHERE room_id <> 'test'")).n,11280000);
  const rounds=Number(process.argv[2]||1);
  assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=10);
  for(let r=1;r<=rounds;r++) for(const ms of r%2?[2000,5000]:[5000,2000]) await trial(ms,r);
} finally { await db.pool.end(); }
