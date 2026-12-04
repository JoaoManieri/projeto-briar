import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../server/index.mjs';
import {run,jobs,response} from './fixtures/actions.mjs';
const exec=promisify(execFile);

test('local Actions API: shared backend auth, repo header isolation, read-only routes, preferences persistence and close cancellation',async()=>{
 // Match the canonical repository roots used by createApp (Windows TEMP may use an 8.3 path).
 const dir=await realpath(await mkdtemp(path.join(tmpdir(),'briar-actions-api-')));
 const git=async(root,...args)=>(await exec('git',['-C',root,...args],{env:{...process.env,GIT_CONFIG_GLOBAL:path.join(dir,'global'),GIT_CONFIG_NOSYSTEM:'1'}})).stdout.trim();
 const roots=[];
 for(const name of ['one','two']){
  const root=path.join(dir,name);await mkdir(root);await git(root,'init','-b','main');await git(root,'config','user.name','Fixture');await git(root,'config','user.email','fixture@example.invalid');
  await writeFile(path.join(root,'file.txt'),'original\n');await git(root,'add','.');await git(root,'commit','-m','fixture');
  await git(root,'remote','add','origin',`https://github.com/${name}/repo.git`);await git(root,'remote','add','upstream','git@github.com:upstream/repo.git');
  await git(root,'update-ref','refs/remotes/origin/main',await git(root,'rev-parse','HEAD'));
  await git(root,'config','branch.main.remote','origin');await git(root,'config','branch.main.merge','refs/heads/main');
  roots.push(root);
 }
 const configPath=path.join(dir,'settings.json'),port=14336,token='fake-test-token';
 await writeFile(configPath,JSON.stringify({tabs:roots,active:roots[0],setupDone:true,github:{source:'token',token:'encrypted-fixture'}}));
 const seen=[];let blocking=false,blockedSignal;
 const options={port,configPath,oauth:{clientId:''},secrets:{available:()=>true,decrypt:value=>{assert.equal(value,'encrypted-fixture');return token;}},actionsOptions:{fetcher:async(url,opts)=>{
  seen.push({url,headers:opts.headers});assert.equal(opts.headers.Authorization,'Bearer '+token);assert.equal(opts.method,undefined,'only GET requests to GitHub');
  if(blocking&&url.includes('/one/')){blockedSignal=opts.signal;await new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(new Error('closed')),{once:true}));}
  if(url.includes('/actions/workflows?'))return response({workflows:[{id:1,state:'active'}]});
  return response(url.includes('/jobs?')?jobs(2):{workflow_runs:[run({run_attempt:2,id:url.includes('/one/')?101:202})]});
 }}};
 const app=await createApp(options);await new Promise(resolve=>app.server.listen(port,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${port}`,headers=root=>({'X-Pindorama-Client':'local','X-Briar-Repo':encodeURIComponent(root),'X-Briar-Lang':'en'});
 const get=async(root,route)=>(await fetch(base+'/api/'+route,{headers:headers(root)})).json();
 const post=async(root,route,body)=>{const r=await fetch(base+'/api/'+route,{method:'POST',headers:{...headers(root),'content-type':'application/json',origin:base},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const before=await Promise.all(roots.map(root=>git(root,'status','--porcelain=v1')));
 try{
  const [a,b]=await Promise.all(roots.map(root=>get(root,'actions?visible=1')));
  assert.ok(Array.isArray(a.runs),JSON.stringify(a));assert.ok(Array.isArray(b.runs),JSON.stringify(b));
  assert.equal(a.runs[0].repository,'one/repo');assert.equal(b.runs[0].repository,'two/repo');assert.equal(a.runs[0].id,101);assert.equal(b.runs[0].id,202);
  assert.ok(!JSON.stringify(a).includes(token));assert.ok(seen.every(r=>r.url.startsWith('https://api.github.com/repos/')));
  app.getRepository().push=async()=>({output:'simulated push',pushed:{remote:'origin',url:'https://github.com/one/repo.git',ref:'refs/heads/main',sha:'d'.repeat(40)}});
  const pushed=await post(roots[0],'push',{});assert.equal(pushed.status,200);assert.equal(pushed.data.output,'simulated push');
  const watch=(await get(roots[0],'actions')).watches[0];assert.equal(watch.repository,'one/repo');assert.equal(watch.ref,'refs/heads/main');assert.equal(watch.sha,'d'.repeat(40));
  const detail=await post(roots[0],'actions/jobs',{repository:'one/repo',id:101,attempt:2});assert.equal(detail.status,200);assert.equal(detail.data.jobs[0].steps[1].conclusion,'failure');
  assert.equal((await post(roots[1],'actions/jobs',{repository:'one/repo',id:101,attempt:2})).status,404);
  for(const action of ['run','cancel','approve','rerun'])assert.equal((await post(roots[0],'actions/'+action,{})).status,404);
  const saved=await post(roots[0],'actions/settings',{remote:'upstream',notifications:false});assert.equal(saved.status,200);assert.equal(saved.data.repository,'upstream/repo');assert.equal(saved.data.settings.notifications,false);
  assert.deepEqual(JSON.parse(await readFile(configPath,'utf8')).githubActions[roots[0]],{remote:'upstream',notifications:false});
  assert.equal((await get(roots[1],'actions')).settings.notifications,true);
  assert.deepEqual(await Promise.all(roots.map(root=>git(root,'status','--porcelain=v1'))),before);
  await post(roots[0],'actions/settings',{remote:'origin'});blocking=true;
  const pending=get(roots[0],'actions?refresh=1');while(!blockedSignal)await new Promise(resolve=>setImmediate(resolve));
  await post(roots[1],'workspace/close',{root:roots[0]});await pending;assert.equal(blockedSignal.aborted,true);
  assert.match((await get(roots[0],'actions')).error,/no longer open/);
 }finally{await new Promise(resolve=>app.server.close(resolve));}
 const again=await createApp({...options,actionsOptions:{fetcher:async()=>response({workflow_runs:[]})}});await new Promise(resolve=>again.server.listen(port,'127.0.0.1',resolve));
 try{
  const restored=JSON.parse(await readFile(configPath,'utf8'));assert.equal(restored.githubActions[roots[0]].notifications,false);
  await post(roots[1],'workspace/open',{path:roots[0]});assert.equal((await get(roots[0],'actions')).settings.notifications,false);
 }finally{await new Promise(resolve=>again.server.close(resolve));await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
