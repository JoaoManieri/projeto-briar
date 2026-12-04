import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';
import {GitRepository} from '../server/git.mjs';
import {ConflictRadar,RadarQueue,RADAR_DEFAULT,PAIR_LIMIT} from '../server/conflict-radar.mjs';
import {simulateMerge} from '../server/merge-tree.mjs';
import {createApp} from '../server/index.mjs';

const local=name=>'refs/heads/'+name;
const remote=name=>'refs/remotes/'+name;
const pair=(source=local('feature'),target=local('main'))=>({source,target});
const custom=(pairs=[pair()],extra={})=>({...RADAR_DEFAULT,mode:'pairs',pairs,...extra});

async function fixture(t,{empty=false}={}){
  // API headers must use the same canonical path as GitRepository.open on Windows.
  const dir=await realpath(await mkdtemp(path.join(os.tmpdir(),'briar-radar-')));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const repo=new GitRepository(dir);
  const git=(...args)=>repo.git(args);
  const write=(name,content)=>writeFile(path.join(dir,name),content);
  const sha=async ref=>(await git('rev-parse',ref)).trim();
  const commit=async message=>{await git('add','--all');await git('commit','-qm',message);return sha('HEAD');};
  await git('init','-q','-b','main');
  await git('config','user.name','Radar Tester');
  await git('config','user.email','radar@example.invalid');
  if(!empty){await write('shared.txt','original\n');await commit('base');}
  return {dir,repo,git,write,sha,commit};
}

async function divergent(f,{filename='shared.txt',source='source\n',target='target\n'}={}){
  if(filename!=='shared.txt'){await f.write(filename,'base\n');await f.commit('file baseline');}
  await f.git('switch','-qc','feature');
  await f.write(filename,source);await f.commit('feature change');
  await f.git('switch','-q','main');
  await f.write(filename,target);await f.commit('main change');
  return [await f.sha('feature'),await f.sha('main')];
}

async function until(read,predicate){
  const end=Date.now()+7000;
  while(Date.now()<end){
    const value=await read();
    if(predicate(value))return value;
    await sleep(15);
  }
  assert.fail('Radar did not reach the expected state: '+JSON.stringify(await read()));
}
const done=radar=>until(()=>radar.view(),view=>!view.busy&&!!view.lastChecked);
const gate=()=>Promise.withResolvers();
function track(f,hook){
  const git=f.repo.git.bind(f.repo);
  f.repo.git=async(args,options)=>{
    await hook(args,options);
    return git(args,options);
  };
}
function monitor(t,f,settings=custom(),queue=new RadarQueue()){
  const radar=new ConflictRadar(f.repo,settings,queue,{debounce:1});
  t.after(()=>radar.dispose());
  radar.schedule({manual:true});
  return radar;
}

test('clean, fast-forward, integrated and unrelated snapshots have distinct states and counts',async t=>{
  const f=await fixture(t);
  const base=await f.sha('HEAD');
  await f.git('switch','-qc','feature');
  await f.write('feature.txt','feature\n');
  const source=await f.commit('feature');
  assert.deepEqual(await simulateMerge(f.repo,source,base),{state:'fast-forward',incoming:1,outgoing:0,bases:[base],files:[],fileCount:0});
  assert.equal((await simulateMerge(f.repo,base,source)).state,'integrated');
  assert.equal((await simulateMerge(f.repo,base,base)).state,'integrated');
  await f.git('switch','-q','main');
  await f.write('main.txt','main\n');
  const target=await f.commit('main');
  const clean=await simulateMerge(f.repo,source,target);
  assert.deepEqual(clean,{state:'clean',incoming:1,outgoing:1,bases:[base],files:[],fileCount:0});
  await f.git('switch','-q','--orphan','separate');
  await f.write('unrelated.txt','other\n');
  const unrelated=await f.commit('unrelated');
  assert.equal((await simulateMerge(f.repo,source,unrelated)).state,'unrelated');
});

test('content conflict preserves unusual paths, worktree, index, HEAD and refs while inspecting',async t=>{
  const f=await fixture(t);
  // Windows forbids control characters in filenames; keep whitespace/special-character coverage there.
  const filename=process.platform==='win32'?'sub file [ç] # separator.txt':'sub file\twith\nseparator.txt';
  const [source,target]=await divergent(f,{filename});
  await f.write('staged.txt','staged\n');await f.git('add','staged.txt');
  await f.write('shared.txt','dirty\n');
  await f.write('untracked.txt','untracked\n');
  const repositoryState=async()=>Promise.all([
    f.git('symbolic-ref','HEAD'),f.sha('HEAD'),f.git('show-ref'),
    readFile(path.join(f.dir,'.git','index')),readFile(path.join(f.dir,'shared.txt')),
    readFile(path.join(f.dir,'staged.txt')),readFile(path.join(f.dir,'untracked.txt')),
  ]);
  const before=await repositoryState();
  const radar=monitor(t,f);
  const {analyses:[row]}=await done(radar);
  assert.equal(row.state,'conflict');assert.equal(row.fileCount,1);
  assert.equal(row.sourceSha,source);assert.equal(row.targetSha,target);
  const request={id:row.id,revision:row.revision};
  const signal=new AbortController().signal;
  const {files}=await radar.inspect({...request,kind:'files'},signal);
  assert.equal(files[0].path,filename);
  assert.ok(files[0].types.some(type=>/^CONFLICT \(contents?\)$/.test(type)));
  const {source:sourceCommits,target:targetCommits}=await radar.inspect({...request,kind:'commits'},signal);
  assert.deepEqual(sourceCommits.map(c=>[c.sha,c.author,c.subject]),[[source,'Radar Tester','feature change']]);
  assert.equal(targetCommits[0].sha,target);
  const file=await radar.inspect({...request,kind:'file',path:filename},signal);
  assert.match(file.diff,/-target\n\+source/);
  assert.equal(file.source[0].author,'Radar Tester');
  assert.equal(file.target[0].sha,target);
  assert.match((await radar.inspect({...request,kind:'base-source',path:filename},signal)).diff,/-base\n\+source/);
  assert.match((await radar.inspect({...request,kind:'compare'},signal)).diff,/-target\n\+source/);
  await assert.rejects(radar.inspect({...request,kind:'file',path:'../staged.txt'},signal),{status:400});
  await assert.rejects(radar.inspect({...request,kind:'compare',revision:'0'.repeat(64)},signal),{status:409});
  assert.deepEqual(await repositoryState(),before);
});

test('modify/delete, rename/delete and binary notices come from real merges',async t=>{
  const f=await fixture(t);
  const text='some common content\n'.repeat(25);
  await f.write('modify.txt',text);await f.write('rename.txt',text);await f.write('binary',Buffer.from([0,1,2]));
  await f.commit('files');
  await f.git('switch','-qc','feature');
  await f.git('mv','rename.txt','renamed.txt');
  await f.write('modify.txt','modified\n');await f.write('binary',Buffer.from([0,3,4]));
  const source=await f.commit('modify, rename, binary');
  await f.git('switch','-q','main');
  await f.git('rm','-q','modify.txt','rename.txt');
  await f.write('binary',Buffer.from([0,5,6]));
  const target=await f.commit('delete and edit binary');
  const result=await simulateMerge(f.repo,source,target);
  assert.equal(result.state,'conflict');
  const files=new Map(result.files.map(f=>[f.path,f]));
  assert.ok(files.get('modify.txt').types.includes('CONFLICT (modify/delete)'));
  assert.ok(files.get('renamed.txt').types.includes('CONFLICT (rename/delete)'));
  assert.ok(files.get('renamed.txt').related.includes('rename.txt'));
  assert.ok(files.get('binary').types.includes('CONFLICT (binary)'));
});

test('empty repository, detached HEAD, symbolic remote default and remote pairs',async t=>{
  const f=await fixture(t,{empty:true});
  const radar=monitor(t,f,RADAR_DEFAULT);
  assert.equal((await done(radar)).issue,'empty');
  await f.write('shared.txt','base\n');await f.commit('base');
  await divergent(f);
  await f.git('branch','trunk','main');
  await f.git('update-ref',remote('origin/trunk'),await f.sha('trunk'));
  await f.git('update-ref',remote('origin/feature'),await f.sha('feature'));
  await f.git('symbolic-ref',remote('origin/HEAD'),remote('origin/trunk'));
  await f.git('switch','-q','--detach','main');
  radar.schedule({manual:true});
  assert.equal((await done(radar)).issue,'detached');
  radar.configure({...RADAR_DEFAULT,mode:'remotes',remotes:[remote('origin/feature')]});
  const view=await done(radar);
  assert.equal(view.automaticTarget,local('trunk'));
  assert.equal(view.analyses[0].source,remote('origin/feature'));
  assert.equal(view.analyses[0].state,'conflict');
});

test('default monitoring checks incoming branches against the current branch and separates local and remote tips',async t=>{
  const f=await fixture(t);
  await divergent(f);
  await f.git('switch','-qc','refreshed');
  await f.write('shared.txt','updated on the remote\n');
  const remoteTip=await f.commit('fresh remote change');
  await f.git('update-ref',remote('origin/feature'),remoteTip);
  await f.git('switch','-q','main');
  await f.git('branch','-D','refreshed');

  const radar=monitor(t,f,null);
  const onMain=await done(radar);
  assert.equal(onMain.target,local('main'));
  assert.deepEqual(onMain.analyses.map(row=>[row.source,row.state,row.fileCount]),[
    [local('feature'),'conflict',1],
    [remote('origin/feature'),'fast-forward',0],
  ]);

  await f.git('switch','-q','feature');
  radar.schedule();
  const onFeature=await done(radar);
  assert.equal(onFeature.target,local('feature'));
  assert.ok(onFeature.analyses.every(row=>row.target===local('feature')));
  assert.equal(onFeature.analyses.find(row=>row.source===local('main')).state,'conflict');

  radar.configure({...RADAR_DEFAULT,mode:'current'});
  const currentIntoMain=await done(radar);
  assert.deepEqual(currentIntoMain.analyses.map(row=>[row.source,row.target]),[[local('feature'),local('main')]]);
});

test('cache is directional, shared across equivalent refs, and invalidates changed tips selectively',async t=>{
  const f=await fixture(t);
  await divergent(f);
  await f.git('branch','same-feature','feature');
  const pairs=[pair(),pair(local('same-feature')),pair(local('main'),local('feature'))];
  let count=0;
  track(f,args=>{if(args[0]==='merge-tree')count++;});
  const radar=monitor(t,f,custom(pairs));
  await done(radar);
  assert.equal(count,2);
  radar.schedule({manual:true});
  await done(radar);
  assert.equal(count,2);
  await f.git('switch','-q','feature');await f.write('extra','new\n');const source=await f.commit('tip changes');
  radar.schedule({manual:true});
  const after=await done(radar);
  assert.equal(count,4);assert.equal(after.analyses[0].sourceSha,source);
  assert.equal(after.notices.length,0,'known conflict in the same file does not notify again');
  await f.git('config','merge.renames','false');
  radar.schedule({manual:true});await done(radar);
  assert.equal(count,7,'changes in relevant Git configuration invalidate the simulation');
});

test('bulk mode bounds pair count and prioritizes the current branch',async t=>{
  const f=await fixture(t);
  for(let i=0;i<PAIR_LIMIT+2;i++)await f.git('branch',`b-${i}`);
  await f.git('switch','-qc','z-priority');
  const radar=monitor(t,f,{...RADAR_DEFAULT,mode:'locals'});
  const view=await done(radar);
  assert.equal(view.analyses.length,PAIR_LIMIT);
  assert.equal(view.omitted,3);
  assert.equal(view.analyses[0].source,local('z-priority'));
});

test('ref updates and deletion during simulation discard the obsolete results',async t=>{
  const f=await fixture(t);
  await divergent(f);
  const waiting=gate(),release=gate(),waitingAgain=gate(),releaseAgain=gate();
  let count=0;
  track(f,async args=>{
    if(args[0]!=='merge-tree')return;
    if(++count===1){waiting.resolve();await release.promise;}
    else{waitingAgain.resolve();await releaseAgain.promise;}
  });
  const radar=monitor(t,f);
  await waiting.promise;
  await f.git('switch','-q','feature');await f.write('extra','extra\n');
  const latest=await f.commit('new tip');await f.git('switch','-q','main');
  release.resolve();
  await waitingAgain.promise;
  assert.equal(radar.view().lastChecked,null);
  assert.notEqual(radar.view().analyses[0].state,'conflict');
  assert.equal(radar.view().analyses[0].sourceSha,latest);
  await f.git('branch','-D','feature');releaseAgain.resolve();
  const final=await done(radar);
  assert.equal(final.analyses[0].state,'unavailable');
  assert.equal(final.analyses[0].reason,'missing-ref');
  assert.equal(final.notices.length,0);
});

test('a superseded verification is cancelled and does not block another repository',async t=>{
  const a=await fixture(t),b=await fixture(t);
  await divergent(a);await divergent(b);
  const entered=gate(),aborted=gate();
  let first=true;
  track(a,async(args,options)=>{
    if(args[0]!=='merge-tree'||!first)return;
    first=false;entered.resolve();
    await new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>{
      aborted.resolve();reject(options.signal.reason);
    },{once:true}));
  });
  const queue=new RadarQueue(2);
  const slow=monitor(t,a,custom(),queue);await entered.promise;
  const other=monitor(t,b,custom(),queue);
  assert.equal((await done(other)).analyses[0].state,'conflict');
  assert.equal(slow.view().busy,true);
  slow.schedule({manual:true});
  await aborted.promise;
  assert.equal((await done(slow)).analyses[0].state,'conflict');
});

test('Git errors and older merge-tree capability cannot produce a clean result',async t=>{
  const f=await fixture(t);
  const [source,target]=await divergent(f);
  const git=f.repo.git.bind(f.repo);
  f.repo.git=(args,options)=>git(args[0]==='merge-tree'?['merge-tree','--briar-unsupported-option']:args,options);
  const radar=monitor(t,f);
  let view=await done(radar);
  assert.equal(view.analyses[0].state,'unavailable');
  assert.equal(view.analyses[0].reason,'unsupported');
  await assert.rejects(simulateMerge(f.repo,source,target),/versão do Git/);
  f.repo.git=(args,options)=>git(args[0]==='merge-tree'?['merge-tree','--write-tree','unknown-ref',target]:args,options);
  radar.schedule({manual:true});
  view=await done(radar);
  assert.equal(view.analyses[0].state,'error');
  assert.equal(view.analyses[0].reason,'git');
  await assert.rejects(simulateMerge(f.repo,'a'.repeat(40),'a'.repeat(40)),{status:409});
});

test('custom merge drivers are never invoked by a radar simulation',async t=>{
  const f=await fixture(t);
  await f.write('.gitattributes','shared.txt merge=unsafe\n');await f.commit('attributes');
  const [source,target]=await divergent(f);
  await f.git('config','merge.unsafe.driver','touch driver-ran');
  await assert.rejects(simulateMerge(f.repo,source,target),{reason:'external-driver'});
  await assert.rejects(readFile(path.join(f.dir,'driver-ran')),{code:'ENOENT'});
});

test('local API schedules checks after auto-fetch and manual fetch, deduplicates notices and persists settings per repo',async t=>{
  const f=await fixture(t),other=await fixture(t),origin=await fixture(t);
  // Seed both clones with the same base. All fetch traffic stays on the local fixture filesystem.
  await origin.git('fetch',f.dir,'main');
  await origin.git('reset','-q','--hard','FETCH_HEAD');
  await origin.git('branch','feature');
  await f.git('remote','add','origin',origin.dir);
  const configPath=path.join(f.dir,'.git','briar-test-settings.json'),port=14327;
  const app=await createApp({repoPath:f.dir,port,configPath});
  await new Promise(resolve=>app.server.listen(port,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.server.close(resolve)));
  const base=`http://127.0.0.1:${port}`;
  async function call(route,body,repo=f.dir){
    const response=await fetch(base+'/api/'+route,{
      method:body?'POST':'GET',headers:{'X-Pindorama-Client':'local','X-Briar-Repo':encodeURIComponent(repo),
        'Content-Type':'application/json','Origin':base},...(body?{body:JSON.stringify(body)}:{}),
    });
    const data=await response.json();
    return {...data,httpStatus:response.status};
  }
  const a=custom([pair(remote('origin/feature'))]),b={...RADAR_DEFAULT,automatic:false};
  const get=()=>call('conflict-radar');
  await call('workspace/open',{path:other.dir});
  await call('conflict-radar/settings',b,other.dir);
  assert.equal((await call('conflict-radar/settings',a)).httpStatus,200);
  const invalid=custom([pair('--force')]);
  assert.equal((await call('conflict-radar/settings',invalid)).httpStatus,400);
  assert.equal((await call('auto-fetch',{})).output.fetched,true);
  await until(get,view=>view.analyses[0]?.state==='integrated');
  await f.write('shared.txt','local\n');
  await f.git('add','shared.txt');
  const {status}=await call('state');
  const committed=await call('commit',{message:'local diverged',expectedHead:status.head,expectedIndex:status.indexFingerprint});
  assert.equal(committed.httpStatus,200,committed.error);
  await until(get,view=>view.analyses[0]?.outgoing===1);
  await origin.git('switch','-q','feature');
  await origin.write('shared.txt','remote\n');await origin.commit('remote diverged');
  assert.equal((await call('fetch',{})).httpStatus,200);
  const conflict=await until(get,view=>view.analyses[0]?.state==='conflict');
  assert.equal(conflict.notices.length,1);assert.equal(conflict.notices[0].count,1);
  const analysis=conflict.analyses[0];
  assert.equal((await call('conflict-radar/inspect',{id:analysis.id,revision:analysis.revision,kind:'files'})).files[0].path,'shared.txt');
  await call('fetch',{});
  const checked=await until(get,view=>!view.busy&&view.lastChecked>conflict.lastChecked);
  assert.equal(checked.notices.length,1);
  assert.equal((await call('conflict-radar',undefined,other.dir)).settings.automatic,false);
  const saved=JSON.parse(await readFile(configPath,'utf8'));
  assert.deepEqual(saved.conflictRadar[f.dir],a);
  assert.deepEqual(saved.conflictRadar[other.dir],b);
});
