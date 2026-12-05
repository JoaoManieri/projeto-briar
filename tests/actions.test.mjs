import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GitHubActions,ActionsClient,githubRemote,normalizeRun,runKey,runsForCommit,cleanActionsSettings,githubLog,logTail} from '../server/actions.mjs';
import {githubRead} from '../server/github.mjs';
import {run,jobs,response,repository,sha,otherSha,prSha} from './fixtures/actions.mjs';

const make=(fetcher,options={})=>new GitHubActions(repository(),async()=>null,{}, {fetcher:(url,opts)=>url.includes('/actions/workflows?')?response({workflows:[{id:1,state:'active'}]}):fetcher(url,opts),...options});

test('GitHub remote identity: HTTPS, SCP and SSH; fork is distinct; reject lookalike hosts',async()=>{
 for(const url of ['https://github.com/Fixture/Briar.git','git@github.com:Fixture/Briar.git','ssh://git@github.com/Fixture/Briar.git'])assert.equal(githubRemote(url),'fixture/briar');
 for(const url of ['https://evilgithub.com/a/b','https://github.com.evil/a/b','https://evil/a/github.com/x/y','file:///github.com/a/b','https://gitlab.com/a/b'])assert.equal(githubRemote(url),null);
 const monitor=make(async()=>response({workflow_runs:[]}));
 try{
  await monitor.open();assert.equal(monitor.repository,'fixture/briar');assert.equal(monitor.filter,'main');
  assert.equal(monitor.remotes.length,2);assert.notEqual(monitor.remotes[0].repository,monitor.remotes[1].repository);
  await monitor.configure({remote:'upstream',notifications:false});assert.equal(monitor.repository,'upstream/briar');
  assert.equal(monitor.view('en').settings.notifications,false);
  await assert.rejects(()=>monitor.configure({remote:'unknown'}),/inválido/);
  assert.deepEqual(cleanActionsSettings({notifications:'no',remote:42}),{remote:null,notifications:true});
 }finally{monitor.dispose();}
});

test('exact repository + head_sha mapping, multiple workflows, and PR SHAs outside graph remain in panel',async()=>{
 const monitor=make(async()=>response({workflow_runs:[run(),run({id:102,name:'Lint',conclusion:'success'}),run({id:103,head_sha:otherSha}),run({id:104,event:'pull_request',head_sha:prSha})]}));
 try{
  await monitor.open();const runs=monitor.view('pt').runs;
  assert.equal(runsForCommit(runs,'fixture/briar',sha).length,2);
  assert.equal(runsForCommit(runs,'upstream/briar',sha).length,0);
  assert.equal(runsForCommit(runs,'fixture/briar','d'.repeat(40)).length,0);
  assert.equal(runsForCommit(runs,'fixture/briar',otherSha)[0].id,103);
  assert.ok(runs.some(r=>r.event==='pull_request'&&r.sha===prSha));
  assert.equal(monitor.notices.length,0,'initial historical completions do not notify');
 }finally{monitor.dispose();}
});

test('attempt-specific job endpoint, steps flag failed job, pagination, no jobs mixed across reruns',async()=>{
 const seen=[];const monitor=make(async url=>{seen.push(url);return response(url.includes('/jobs?')?jobs(url.includes('/attempts/2/')?2:1):{workflow_runs:[run()]});});
 try{
  await monitor.open();monitor.accept([run({run_attempt:2})],'fixture/briar');
  assert.notEqual(runKey(normalizeRun(run(),'fixture/briar')),runKey(normalizeRun(run({run_attempt:2}),'fixture/briar')));
  const ctrl=new AbortController();
  for(const attempt of [1,2]){
   const data=await monitor.jobs({repository:'fixture/briar',id:101,attempt},ctrl.signal);
   assert.equal(data.jobs[0].name,`Build (attempt ${attempt})`);assert.equal(data.jobs[0].conclusion,'failure');assert.equal(data.jobs[0].steps[1].conclusion,'failure');
  }
  assert.ok(seen.some(u=>u.endsWith('/runs/101/attempts/1/jobs?per_page=50&page=1')));
  assert.ok(seen.some(u=>u.endsWith('/runs/101/attempts/2/jobs?per_page=50&page=1')));
  await assert.rejects(()=>monitor.jobs({repository:'upstream/briar',id:101,attempt:1},ctrl.signal),/cache/);
 }finally{monitor.dispose();}
});

test('push watches exact SHA/ref/remote, delayed run discovery, notifications once and bounded waiting for no workflow',async()=>{
 let found=false,completed=false;const seen=[];
 const monitor=make(async url=>{seen.push(url);return response(url.includes('/runs/101')?run({status:completed?'completed':'in_progress',conclusion:completed?'success':null,updated_at:new Date().toISOString()}):{workflow_runs:found?[run({status:completed?'completed':'queued',conclusion:completed?'success':null,updated_at:new Date().toISOString()})]:[]});});
 try{
  await monitor.open();await monitor.pushed({remote:'origin',url:'git@github.com:fixture/briar.git',ref:'refs/heads/main',sha});await monitor.refreshing;
  assert.equal(monitor.view().watches[0].waiting,true);assert.equal(monitor.notices.length,0);
  found=true;await monitor.refresh({force:true});assert.equal(monitor.view().watches[0].waiting,false);assert.equal(monitor.tracked.size,1);
  completed=true;await monitor.refresh({force:true});assert.equal(monitor.notices.length,1);assert.equal(monitor.notices[0].run.conclusion,'success');
  await monitor.refresh({force:true});assert.equal(monitor.notices.length,1);
  const target=seen.find(u=>u.includes('head_sha='));assert.equal(new URL(target).searchParams.get('head_sha'),sha);assert.equal(new URL(target).searchParams.get('branch'),'main');
  const noRun=make(async()=>response({workflow_runs:[]}));
  try{
   await noRun.open();await noRun.pushed({remote:'origin',url:'https://github.com/fixture/briar.git',ref:'refs/heads/main',sha});await noRun.refreshing;
   noRun.watches.values().next().value.until=Date.now()-1;await noRun.refresh();
   assert.equal(noRun.view().watches[0].waiting,false);assert.equal(noRun.view().following,false);assert.equal(noRun.timer,null);
  }finally{noRun.dispose();}
 }finally{monitor.dispose();}
});

test('first completed result after a push can notify, but old runs and disabled notifications cannot',async()=>{
 const monitor=make(async()=>response({workflow_runs:[]}));
 try{
  await monitor.open();await monitor.pushed({remote:'origin',url:'https://github.com/fixture/briar.git',ref:'refs/heads/main',sha});await monitor.refreshing;
  monitor.accept([run()],'fixture/briar');assert.equal(monitor.notices.length,0);
  monitor.accept([run({id:111,updated_at:new Date().toISOString()})],'fixture/briar');assert.equal(monitor.notices.length,1);
  await monitor.configure({notifications:false});monitor.accept([run({id:112,status:'in_progress',conclusion:null})],'fixture/briar');monitor.accept([run({id:112})],'fixture/briar');assert.equal(monitor.notices.length,0);
 }finally{monitor.dispose();}
});

test('conditional HTTP cache: ETag 304, deduplication, bounded size, auth never returned and token invalidation',async()=>{
 let token='private-token',count=0,etag;
 const client=new ActionsClient(async()=>token,{fetcher:async(url,opts)=>{count++;etag=opts.headers['If-None-Match'];assert.equal(opts.headers.Authorization,`Bearer ${token}`);return response({workflow_runs:[]},{status:etag?304:200,headers:{etag:'"one"'}});}});
 const ctrl=new AbortController();
 const [a,b]=await Promise.all([client.get('/same',ctrl.signal),client.get('/same',ctrl.signal)]);assert.equal(count,1);assert.deepEqual(a,b);
 await client.get('/same',ctrl.signal,{force:true});assert.equal(count,2);assert.equal(etag,'"one"');
 token='new-token';await client.get('/same',ctrl.signal);assert.equal(etag,undefined);
 for(let i=0;i<80;i++)await client.get('/'+i,ctrl.signal);assert.equal(client.cache.size,64);
 assert.ok(!JSON.stringify(a).includes('private-token'));
});

test('auth, permission, repository access, secondary and primary rate limits: official HTTP statuses and backoff',async()=>{
 for(const status of [401,403,404,429]){
  const monitor=make(async()=>response({message:'denied'},{status,headers:status===429?{'retry-after':'90'}:{}}));
  try{
   await monitor.open();assert.equal(monitor.view('en').error.status,status);assert.ok(!monitor.view('en').error.message.includes('permissão'));
   if(status===429){const retry=monitor.client.retryAt;assert.ok(retry>=Date.now()+85000);assert.ok([...monitor.client.cache.keys()].every(route=>!route.includes('/actions/runs')));await monitor.refresh({force:true});assert.equal(monitor.client.retryAt,retry);}
  }finally{monitor.dispose();}
 }
 await assert.rejects(()=>githubRead(null,'/test',{fetcher:async()=>response({},{status:403,headers:{'x-ratelimit-remaining':'0','x-ratelimit-reset':String(Math.floor(Date.now()/1000)+120)}})}),e=>e.status===429&&e.retryAt>Date.now());
});

test('network failure keeps last results as stale, close aborts outstanding work, tabs and remotes stay isolated',async()=>{
 let fail=false,signal;
 const first=make(async()=>{if(fail)throw new Error('offline');return response({workflow_runs:[run()]});});
 const second=new GitHubActions(repository('other',{origin:'https://github.com/other/repo.git'}),async()=>null,{}, {fetcher:async()=>response({workflow_runs:[run({id:201,conclusion:'success'})]})});
 try{
  await Promise.all([first.open(),second.open()]);fail=true;await first.refresh({force:true});
  assert.equal(first.view('pt').error.status,502);assert.equal(first.view().runs[0].id,101);assert.equal(second.view().runs[0].id,201);assert.equal(second.view().error,null);
  await first.configure({remote:'upstream'});assert.equal(first.view().runs.length,0);assert.equal(second.repository,'other/repo');
  const pending=make(async(url,opts)=>{signal=opts.signal;await new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));});
  const opening=pending.open();while(!signal)await new Promise(resolve=>setImmediate(resolve));pending.dispose();await opening;assert.equal(signal.aborted,true);assert.equal(pending.runs.size,0);
 }finally{first.dispose();second.dispose();}
});

test('run pagination stays separate from graph cache and branch filters reset page',async()=>{
 const monitor=make(async url=>response({workflow_runs:[run({id:new URL(url).searchParams.get('page')==='2'?202:101})]},{headers:{link:'<https://api.github.com/next>; rel="next"'}}));
 try{
  await monitor.open();assert.equal(monitor.more,true);await monitor.open({page:2,branch:''});
  assert.equal(monitor.view().runs.length,2);assert.deepEqual(monitor.view().listed,['fixture/briar/202/1']);
  await monitor.open({branch:'topic'});assert.equal(monitor.page,1);assert.equal(monitor.filter,'topic');
 }finally{monitor.dispose();}
});

test('local snapshot reads do not postpone the background polling deadline',async()=>{
 const monitor=make(async()=>response({workflow_runs:[]}));
 try{
  await monitor.open({visible:true});const timer=monitor.timer;assert.ok(timer);
  await monitor.open({visible:true});assert.equal(monitor.timer,timer);
  await monitor.open({visible:false});assert.equal(monitor.timer,null);
 }finally{monitor.dispose();}
});

test('distinct push URLs stay selectable and cache sizes stay bounded',async()=>{
 const repo=repository();const original=repo.git;
 repo.git=async args=>args.includes('--push')&&args.at(-1)==='origin'?'git@github.com:fork/briar.git':original(args);
 const monitor=new GitHubActions(repo,async()=>null,{}, {fetcher:async()=>response({workflow_runs:[]})});
 try{
  await monitor.open();assert.equal(monitor.remotes.length,3);
  await monitor.configure({remote:'origin (push)'});assert.equal(monitor.repository,'fork/briar');
  monitor.accept(Array.from({length:350},(_,id)=>run({id:id+1,status:'in_progress',conclusion:null})),'fork/briar');
  assert.equal(monitor.runs.size,300);assert.equal(monitor.tracked.size,300);
 }finally{monitor.dispose();}
});

test('obsolete branch refreshes abort before accepting a response',async()=>{
 let blocked=false,signal;const monitor=make(async(url,opts)=>{
  if(blocked&&new URL(url).searchParams.get('branch')==='main'){
   signal=opts.signal;await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('obsolete')),{once:true}));
  }
  return response({workflow_runs:[run({id:new URL(url).searchParams.get('branch')==='topic'?222:101})]});
 });
 try{
  await monitor.open();blocked=true;const old=monitor.refresh({force:true});
  while(!signal)await new Promise(resolve=>setImmediate(resolve));
  await monitor.open({branch:'topic',visible:true});await old;
  assert.equal(signal.aborted,true);assert.equal(monitor.filter,'topic');assert.deepEqual(monitor.view().listed,['fixture/briar/222/1']);
 }finally{monitor.dispose();}
});

test('an inaccessible selected upstream does not prevent following a push to the fork',async()=>{
 const monitor=make(async url=>url.includes('/upstream/')?response({},{status:404}):response(url.includes('/runs/101')?run({status:'in_progress',conclusion:null}):{workflow_runs:[run({status:'queued',conclusion:null})]}));
 try{
  await monitor.open();await monitor.configure({remote:'upstream'});
  await monitor.pushed({remote:'origin',url:'https://github.com/fixture/briar.git',ref:'refs/heads/main',sha});await monitor.refreshing;
  assert.equal(monitor.error.status,404);assert.ok([...monitor.tracked.values()].some(r=>r.repository==='fixture/briar'));
  assert.equal(monitor.view().repository,'upstream/briar');assert.equal(monitor.view().runs.length,0);
 }finally{monitor.dispose();}
});

test('completed attempts do not regress from stale list responses or emit repeated completion notices',async()=>{
 const monitor=make(async()=>response({workflow_runs:[]}));
 try{
  await monitor.open();monitor.accept([run({status:'in_progress',conclusion:null})],'fixture/briar');monitor.accept([run()],'fixture/briar');
  assert.equal(monitor.notices.length,1);
  monitor.accept([run({status:'queued',conclusion:null})],'fixture/briar');monitor.accept([run()],'fixture/briar');
  assert.equal(monitor.notices.length,1);assert.equal(monitor.tracked.size,0);
  assert.equal(monitor.runs.values().next().value.status,'completed');
 }finally{monitor.dispose();}
});

test('push watches keep branch/tag refs separate even when they point to the same commit',async()=>{
 const urls=[];const monitor=make(async url=>{urls.push(url);return response({workflow_runs:[]});});
 try{
  await monitor.open();
  for(const ref of ['refs/heads/main','refs/tags/v1']){await monitor.pushed({remote:'origin',url:'https://github.com/fixture/briar.git',ref,sha});await monitor.refreshing;}
  assert.equal(monitor.watches.size,2);
  assert.ok(urls.some(url=>new URL(url).searchParams.get('head_sha')===sha&&!new URL(url).searchParams.has('branch')));
  monitor.accept([run({id:303,head_branch:'v1'})],'fixture/briar');await monitor.refresh();
  const watches=monitor.view().watches;assert.equal(watches.find(w=>w.ref==='refs/tags/v1').waiting,false);assert.equal(watches.find(w=>w.ref==='refs/heads/main').waiting,true);
 }finally{monitor.dispose();}
});

test('a repository with no GitHub remote can discover one later without a stuck refresh',async()=>{
 const remotes={};const monitor=new GitHubActions(repository('empty',remotes),async()=>null,null,{fetcher:async()=>response({workflow_runs:[run()]})});
 try{
  await monitor.open();assert.equal(monitor.refreshing,null);assert.equal(monitor.repository,null);
  remotes.origin='https://github.com/fixture/briar.git';await monitor.open();
  assert.equal(monitor.repository,'fixture/briar');assert.equal(monitor.view().runs.length,1);
 }finally{monitor.dispose();}
});

test('workflow availability distinguishes absent, disabled, and active workflows without requiring runs',async()=>{
 for(const [workflows,expected] of [[[],false],[[{id:1,state:'disabled_manually'}],false],[[{id:1,state:'active'}],true]]){
  const monitor=new GitHubActions(repository(),async()=>null,{}, {fetcher:async url=>response(url.includes('/actions/workflows?')?{workflows}:{workflow_runs:[]})});
  try{await monitor.open();assert.equal(monitor.view().hasWorkflows,expected);assert.equal(monitor.view().runs.length,0);}finally{monitor.dispose();}
 }
});

test('availability stays isolated by remote and handles later workflow removal and old run history',async()=>{
 let originActive=true;
 const monitor=new GitHubActions(repository(),async()=>null,{}, {fetcher:async url=>response(url.includes('/actions/workflows?')?{workflows:url.includes('/fixture/')&&originActive?[{id:1,state:'active'}]:[]}:{workflow_runs:[run()]})});
 try{
  await monitor.open();assert.equal(monitor.view().hasWorkflows,true);
  await monitor.configure({remote:'upstream'});assert.equal(monitor.view().hasWorkflows,null);
  await monitor.refresh();assert.equal(monitor.view().hasWorkflows,false);
  await monitor.configure({remote:'origin'});assert.equal(monitor.view().hasWorkflows,true);
  originActive=false;await monitor.refresh({force:true});assert.equal(monitor.view().hasWorkflows,false);
  assert.ok(monitor.view().runs.length,'history remains inspectable in the full panel');
 }finally{monitor.dispose();}
});

test('workflow discovery checks later pages and caches inventory between refreshes',async()=>{
 let requests=0;
 const monitor=new GitHubActions(repository(),async()=>null,{}, {fetcher:async url=>{
  if(!url.includes('/actions/workflows?'))return response({workflow_runs:[]});
  requests++;const first=new URL(url).searchParams.get('page')==='1';
  return response({workflows:[{id:first?1:2,state:first?'disabled_manually':'active'}]},{headers:first?{link:'<https://api.github.com/next>; rel="next"'}:{}});
 }});
 try{await monitor.open();assert.equal(monitor.view().hasWorkflows,true);assert.equal(requests,2);await monitor.refresh();assert.equal(requests,2);}finally{monitor.dispose();}
});

test('network failure preserves known availability; denied Actions access hides stale indicators',async()=>{
 let failure=0;
 const monitor=new GitHubActions(repository(),async()=>null,{}, {fetcher:async url=>{
  if(!url.includes('/actions/workflows?'))return response({workflow_runs:[]});
  if(failure===502)throw new Error('offline');
  if(failure)return response({},{status:failure});
  return response({workflows:[{id:1,state:'active'}]});
 }});
 try{
  await monitor.open();failure=502;await monitor.refresh({force:true});assert.equal(monitor.view().hasWorkflows,true);assert.equal(monitor.view().error.status,502);
  failure=403;await monitor.refresh({force:true});assert.equal(monitor.view().hasWorkflows,null);assert.equal(monitor.view().error.status,403);
 }finally{monitor.dispose();}
});

test('run keeps who triggered it; jobs keep job and step times',async()=>{
 assert.equal(normalizeRun(run({actor:{login:'dev'},triggering_actor:{login:'rerunner'}}),'fixture/briar').actor,'rerunner');
 assert.equal(normalizeRun(run(),'fixture/briar').actor,null);
 const timed={jobs:[{id:9,name:'Test',status:'completed',conclusion:'success',started_at:'2026-12-04T12:00:00Z',completed_at:'2026-12-04T12:01:00Z',steps:[{number:1,name:'Run',status:'completed',conclusion:'success',started_at:'2026-12-04T12:00:01Z',completed_at:'bogus'}]}]};
 const monitor=make(async url=>response(url.includes('/jobs?')?timed:{workflow_runs:[run()]}));
 try{
  await monitor.open();
  const data=await monitor.jobs({repository:'fixture/briar',id:101,attempt:1},new AbortController().signal);
  assert.equal(data.jobs[0].started,'2026-12-04T12:00:00Z');assert.equal(data.jobs[0].completed,'2026-12-04T12:01:00Z');
  assert.equal(data.jobs[0].steps[0].started,'2026-12-04T12:00:01Z');assert.equal(data.jobs[0].steps[0].completed,null);
 }finally{monitor.dispose();}
});

test('log tail: output of the failing step up to the first error, without timestamps or colors',()=>{
 const text=['2026-01-01T00:00:00.0000000Z ##[group]Run npm test','2026-01-01T00:00:00.1Z npm test','2026-01-01T00:00:00.2Z ##[endgroup]',
  '2026-01-01T00:00:01Z ✔ ok one','2026-01-01T00:00:01Z \x1b[31m✖ stash keeps files\x1b[0m','2026-01-01T00:00:01Z   AssertionError: expected 2 to equal 3',
  '2026-01-01T00:00:01Z       at tests/git.test.mjs:412:14','2026-01-01T00:00:02Z ##[error]Process completed with exit code 1.','2026-01-01T00:00:03Z ##[error]Later error','Post job cleanup.'].join('\n');
 const lines=logTail(text);
 assert.deepEqual(lines.map(l=>l.text),['✔ ok one','✖ stash keeps files','  AssertionError: expected 2 to equal 3','      at tests/git.test.mjs:412:14','Process completed with exit code 1.']);
 assert.deepEqual(lines.map(l=>l.kind),['normal','error','error','dim','error']);
 assert.equal(logTail(Array.from({length:40},(_,i)=>'line '+i).join('\n')).length,14);
});

test('job log: follows only GitHub log hosts without the token, keeps the tail, checks the job belongs to the run',async()=>{
 const calls=[];
 const fetcher=async(url,opts)=>{calls.push({url,auth:opts.headers?.Authorization||null,redirect:opts.redirect});
  if(url.endsWith('/logs'))return new Response(null,{status:302,headers:{location:'https://pipelines.actions.githubusercontent.com/log?sig=1'}});
  return new Response('a\nb\n##[error]boom',{status:200});};
 assert.equal(await githubLog('tok','/repos/o/r/actions/jobs/1/logs',{fetcher,api:'https://api.test'}),'a\nb\n##[error]boom');
 assert.equal(calls[0].auth,'Bearer tok');assert.equal(calls[0].redirect,'manual');assert.equal(calls[1].auth,null);assert.equal(calls[1].redirect,'error');
 for(const location of ['http://pipelines.actions.githubusercontent.com/x','https://evil.example/x','https://githubusercontent.com.evil.example/x','not a url'])
  await assert.rejects(githubLog('tok','/logs',{api:'https://api.test',fetcher:async()=>new Response(null,{status:302,headers:{location}})}),/inesperado/);
 const big=await githubLog(null,'/logs',{api:'https://api.test',limit:10,fetcher:async()=>new Response(new ReadableStream({start(c){for(let i=0;i<5;i++)c.enqueue(new TextEncoder().encode('chunk'+i+'\n'));c.close();}}))});
 assert.ok(big.endsWith('chunk4\n'));assert.ok(!big.includes('chunk0'));

 let job={id:7,run_id:101,run_attempt:1,status:'completed'};
 const monitor=make(async url=>{
  if(url.includes('/actions/jobs/7/logs'))return new Response(null,{status:302,headers:{location:'https://x.blob.core.windows.net/l'}});
  if(url.startsWith('https://x.blob.core.windows.net/'))return new Response('setup\nnpm test\n##[error]Process completed with exit code 1.');
  if(url.includes('/actions/jobs/7'))return response(job);
  return response({workflow_runs:[run()]});
 });
 try{
  await monitor.open();const signal=new AbortController().signal;
  const out=await monitor.jobLog({repository:'fixture/briar',id:101,attempt:1,job:7},signal);
  assert.equal(out.pending,false);assert.equal(out.lines.at(-1).text,'Process completed with exit code 1.');
  await assert.rejects(()=>monitor.jobLog({repository:'fixture/briar',id:999,attempt:1,job:7},signal),/cache/);
  monitor.logs.clear();monitor.client.cache.clear();job={...job,run_id:202};
  await assert.rejects(()=>monitor.jobLog({repository:'fixture/briar',id:101,attempt:1,job:7},signal),/pertence/);
 }finally{monitor.dispose();}
});
