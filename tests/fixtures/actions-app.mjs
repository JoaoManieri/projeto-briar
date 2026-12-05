// Manual UI fixture: npm run build && node tests/fixtures/actions-app.mjs
// Creates disposable local repos and serves the real app; every Actions HTTP response is simulated.
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../../server/index.mjs';
import {run,response,prSha} from './actions.mjs';
const exec=promisify(execFile),dir=await mkdtemp(path.join(tmpdir(),'briar-actions-ui-'));
const git=async(root,...args)=>(await exec('git',['-C',root,...args],{env:{...process.env,GIT_CONFIG_GLOBAL:path.join(dir,'global'),GIT_CONFIG_NOSYSTEM:'1'}})).stdout.trim();
async function fixture(name,owner){
 const root=path.join(dir,name);await exec('git',['init','-b','main',root]);
 await git(root,'config','user.name','Briar Fixture');await git(root,'config','user.email','fixture@example.invalid');
 await writeFile(path.join(root,'README.md'),'Actions UI fixture\n');await git(root,'add','.');await git(root,'commit','-m','Test GitHub Actions UI with fixtures');
 const sha=await git(root,'rev-parse','HEAD');await git(root,'remote','add','origin',`https://github.com/${owner}/briar.git`);
 await git(root,'remote','add','upstream','git@github.com:upstream/briar.git');await git(root,'update-ref','refs/remotes/origin/main',sha);await git(root,'update-ref','refs/remotes/upstream/main',sha);
 await git(root,'config','branch.main.remote','origin');await git(root,'config','branch.main.merge','refs/heads/main');
 return {root,sha};
}
const a=await fixture('actions-fixture','fixture'),b=await fixture('other-fixture','other');
const configPath=path.join(dir,'settings.json');await writeFile(configPath,JSON.stringify({tabs:[a.root,b.root],active:a.root,setupDone:true,prefs:{autoFetch:0,lang:'pt',settingsSeen:true}}));
const phase=process.env.BRIAR_FIXTURE_PHASE||'failure';
const fetcher=async url=>{
 if(!url.startsWith('https://api.github.com/repos/'))throw new Error('Fixture: unexpected HTTP target');
 const upstream=url.includes('/upstream/'),other=url.includes('/other/');
 const sha=other?b.sha:a.sha;
 const runs=upstream||(other&&process.env.BRIAR_FIXTURE_EMPTY_RUNS==='1')?[]:[run({head_sha:sha,run_attempt:2,status:phase==='running'?'in_progress':'completed',conclusion:phase==='running'?null:phase==='success'?'success':'failure'}),run({id:102,name:'Lint',head_sha:sha,conclusion:'success'}),run({id:103,name:'PR checks',head_sha:prSha,head_branch:'feature/pr',event:'pull_request',conclusion:'success'})].map(item=>({...item,html_url:`https://github.com/${other?'other':'fixture'}/briar/actions/runs/${item.id}`}));
 const query=new URL(url).searchParams;
 const filtered=runs.filter(r=>(!query.get('branch')||r.head_branch===query.get('branch'))&&(!query.get('head_sha')||r.head_sha===query.get('head_sha')));
 if(url.includes('/actions/workflows?'))return response({workflows:upstream?[]:[{id:1,state:'active',name:'CI'}]});
 const requested=Number(/\/runs\/(\d+)/.exec(url)?.[1]);
 if(url.includes('/jobs?')){
  const names=requested===102?['Lint']:other?['Verify','Package','Publish']:['Tests','Build','Deploy'];
  return response({jobs:names.map((name,index)=>{
   const status=requested===102||phase!=='running'||index===0?'completed':index===1?'in_progress':'queued';
   const conclusion=requested===102||phase==='success'?'success':phase==='failure'?index===0?'failure':'skipped':index===0?'success':null;
   return {id:500+index,name,status,conclusion,html_url:`https://github.com/${other?'other':'fixture'}/briar/actions/runs/${requested}/job/${500+index}`,steps:status==='queued'?[]:[{number:1,name:index===0?'npm test':name,status,conclusion}]};
  })});
 }
 if(requested)return response(runs.find(r=>r.id===requested)||runs[0]);
 return response({workflow_runs:filtered});
};
const port=Number(process.env.BRIAR_FIXTURE_PORT)||4317;
const app=await createApp({port,configPath,oauth:{clientId:''},actionsOptions:{fetcher}});
await new Promise(resolve=>app.server.listen(port,'127.0.0.1',resolve));
console.log(`Actions UI fixture: http://127.0.0.1:${port} (${dir})`);
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>app.server.close(async()=>{await rm(dir,{recursive:true,force:true});process.exit(0);}));
