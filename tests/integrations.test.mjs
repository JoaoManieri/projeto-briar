import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,realpath,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {GitHubActions,normalizePipeline,plainTail} from '../server/actions.mjs';
import {cleanHost,gitlabRemote,gitlabRepos} from '../server/gitlab.mjs';
import {linkedRepository,normalizeDeployment,vercelLogLines,vercelProjects} from '../server/vercel.mjs';
import {GitRepository,withGitLabToken} from '../server/git.mjs';
import {createApp} from '../server/index.mjs';
import {response,repository,run,sha} from './fixtures/actions.mjs';

// Respostas no formato das APIs oficiais, sem conta, token ou pedido de verdade.
const pipeline=(o={})=>({id:9001,iid:12,project_id:7,sha,ref:'main',status:'failed',source:'push',created_at:'2026-12-04T12:00:00Z',updated_at:'2026-12-04T12:03:00Z',started_at:'2026-12-04T12:00:05Z',finished_at:'2026-12-04T12:03:00Z',web_url:'https://gitlab.com/group/sub/app/-/pipelines/9001',user:{username:'dev'},...o});
const glJobs=[{id:31,name:'unit',stage:'test',status:'failed',started_at:'2026-12-04T12:01:00Z',finished_at:'2026-12-04T12:03:00Z',web_url:'https://gitlab.com/group/sub/app/-/jobs/31'},{id:30,name:'compile',stage:'build',status:'success',web_url:'https://evil.example/x'}];
const deployment=(o={})=>({uid:'dpl_AbC123xyz',name:'site',url:'site-git-main-team.vercel.app',created:Date.parse('2026-12-04T12:00:10Z'),buildingAt:Date.parse('2026-12-04T12:00:20Z'),ready:Date.parse('2026-12-04T12:02:00Z'),state:'ERROR',target:'production',inspectorUrl:'https://vercel.com/team/site/AbC123xyz',meta:{githubCommitSha:sha,githubCommitRef:'main',githubCommitAuthorLogin:'dev'},errorMessage:'Command "npm run build" exited with 1',...o});

test('GitLab: remotos do servidor conectado, com subgrupos, SSH e porta; outros servidores ficam de fora',()=>{
 assert.equal(gitlabRemote('https://gitlab.com/Group/Sub/App.git'),'group/sub/app');
 assert.equal(gitlabRemote('git@gitlab.com:group/app.git'),'group/app');
 assert.equal(gitlabRemote('ssh://git@gitlab.com:2222/group/app'),'group/app');
 assert.equal(gitlabRemote('https://github.com/group/app.git'),null);
 assert.equal(gitlabRemote('https://gitlab.com/app.git'),null,'projeto precisa de dono');
 assert.equal(gitlabRemote('https://gitlab.com.evil.example/group/app.git'),null);
 assert.equal(gitlabRemote('https://gitlab.com/group/../app.git'),null);
 assert.equal(gitlabRemote('https://git.corp.example:8443/team/app.git','git.corp.example:8443'),'team/app');
 assert.equal(gitlabRemote('git@git.corp.example:team/app.git','git.corp.example:8443'),'team/app');
 assert.equal(cleanHost(''),'gitlab.com');assert.equal(cleanHost(' https://Git.Corp.Example/ '),'git.corp.example');
 for(const bad of ['http://x','gitlab','a b.com','x.com/path','-x.com'])assert.throws(()=>cleanHost(bad),/inválido/);
});

test('GitLab CI: pipeline no formato de execução; estados mapeados; link só do servidor',()=>{
 const r=normalizePipeline(pipeline(),'group/sub/app');
 assert.deepEqual({provider:r.provider,id:r.id,attempt:r.attempt,status:r.status,conclusion:r.conclusion,workflow:r.workflow,actor:r.actor,branch:r.branch,url:r.url},{provider:'gitlab',id:9001,attempt:1,status:'completed',conclusion:'failure',workflow:'GitLab CI',actor:'dev',branch:'main',url:'https://gitlab.com/group/sub/app/-/pipelines/9001'});
 for(const [status,expected] of [['running',['in_progress',null]],['pending',['queued',null]],['success',['completed','success']],['canceled',['completed','cancelled']],['manual',['completed','action_required']],['skipped',['completed','skipped']]])
  {const x=normalizePipeline(pipeline({status}),'g/a');assert.deepEqual([x.status,x.conclusion],expected,status);}
 assert.equal(normalizePipeline(pipeline({web_url:'https://evil.example/p'}),'g/a').url,null);
 assert.equal(normalizePipeline(pipeline({name:'Release'}),'g/a').workflow,'Release');
});

test('log sem marcadores do GitHub: tira cores e seções do GitLab e para em "ERROR: Job failed"',()=>{
 const text=['\x1b[0Ksection_start:1700000000:step_script\r\x1b[0K\x1b[32;1mExecuting "step_script"\x1b[0;m','$ npm test','✔ ok one','\x1b[31m✖ stash keeps files\x1b[0m','  AssertionError: expected 2 to equal 3','      at tests/git.test.mjs:412:14','npm warn deprecated x','section_end:1700000010:step_script\r\x1b[0K','\x1b[31;1mERROR: Job failed: exit code 1\x1b[0;m','Cleaning up'].join('\n');
 const lines=plainTail(text.split('\n'));
 assert.equal(lines.at(-1).text,'ERROR: Job failed: exit code 1');assert.equal(lines.at(-1).kind,'error');
 assert.ok(!lines.some(l=>/section_|\x1b|Cleaning up/.test(l.text)));
 assert.deepEqual(lines.find(l=>l.text.includes('stash')).kind,'error');assert.equal(lines.find(l=>l.text.includes('warn')).kind,'warning');assert.equal(lines.find(l=>l.text.includes(' at ')).kind,'dim');
 assert.equal(plainTail(Array.from({length:40},(_,i)=>'line '+i)).length,14);
});

test('Vercel: projeto ligado ao repositório, deploy no formato de execução e log do build',()=>{
 assert.deepEqual(linkedRepository({type:'github',org:'Fixture',repo:'Briar'}),{provider:'github',host:'github.com',repository:'fixture/briar'});
 assert.deepEqual(linkedRepository({type:'gitlab',projectUrl:'https://gitlab.com/Group/Sub/App'}),{provider:'gitlab',host:'gitlab.com',repository:'group/sub/app'});
 assert.equal(linkedRepository({type:'bitbucket'}),null);
 const r=normalizeDeployment(deployment(),{id:'prj_1',name:'site',teamId:'team_1'},'fixture/briar');
 assert.deepEqual({provider:r.provider,id:r.id,status:r.status,conclusion:r.conclusion,event:r.event,sha:r.sha,branch:r.branch,site:r.site,url:r.url,workflow:r.workflow,team:r.team},
  {provider:'vercel',id:'dpl_AbC123xyz',status:'completed',conclusion:'failure',event:'production',sha,branch:'main',site:'https://site-git-main-team.vercel.app',url:'https://vercel.com/team/site/AbC123xyz',workflow:'Vercel · site',team:'team_1'});
 assert.equal(normalizeDeployment(deployment({state:'BUILDING',target:null,inspectorUrl:'https://evil.example/'}),{id:'p',name:'s'},'f/b').status,'in_progress');
 assert.equal(normalizeDeployment(deployment({inspectorUrl:'https://evil.example/',url:'evil.example/x'}),{id:'p',name:'s'},'f/b').url,null);
 assert.equal(normalizeDeployment(deployment({url:'a/b'}),{id:'p',name:'s'},'f/b').site,null);
 const lines=vercelLogLines([{type:'stdout',created:3,text:'Build failed'},{type:'command',created:1,text:'npm run build'},{type:'stderr',created:2,text:'warn x'},{type:'delimiter',created:4,text:'ignored'},{type:'fatal',created:5,payload:{text:'Error: exited with 1'}}]);
 assert.deepEqual(lines.map(l=>l.text),['npm run build','warn x','Build failed','Error: exited with 1']);assert.deepEqual(lines.map(l=>l.error),[false,false,false,true]);
});

test('Vercel: acha os projetos na conta pessoal e nos times; time sem acesso não derruba a lista',async()=>{
 const seen=[];
 const fetcher=async url=>{seen.push(url);
  if(url.includes('/v2/teams'))return response({teams:[{id:'team_1',name:'Team'},{id:'team_2',name:'Locked'}]});
  if(url.includes('team_2'))return response({error:{code:'forbidden'}},{status:403});
  if(url.includes('team_1'))return response({projects:[{id:'prj_2',name:'docs',link:{type:'gitlab',projectUrl:'https://gitlab.com/group/app'}}],pagination:{next:null}});
  return response({projects:[{id:'prj_1',name:'site',link:{type:'github',org:'fixture',repo:'briar'}},{id:'prj_x',name:'nolink'}],pagination:{next:null}});
 };
 const list=await vercelProjects('tok',{fetcher,api:'https://vercel.test'});
 assert.deepEqual(list.map(p=>[p.id,p.teamId,p.repository]),[['prj_1',null,'fixture/briar'],['prj_2','team_1','group/app']]);
 assert.ok(seen.every(u=>u.startsWith('https://vercel.test/')));
});

test('GitLab: lista de projetos com paginação pelo x-next-page',async()=>{
 const pages=[];
 const fetcher=async(url,opts)=>{pages.push(new URL(url).searchParams.get('page'));assert.equal(opts.headers.Authorization,'Bearer tok');
  const page=Number(new URL(url).searchParams.get('page'));
  return response([{path_with_namespace:`group/p${page}`,visibility:page===1?'public':'private',description:'d',http_url_to_repo:`https://gitlab.com/group/p${page}.git`,ssh_url_to_repo:`git@gitlab.com:group/p${page}.git`,last_activity_at:'2026-12-01T00:00:00Z'}],{headers:page===1?{'x-next-page':'2'}:{}});};
 const repos=await gitlabRepos('tok',{fetcher});
 assert.deepEqual(pages,['1','2']);assert.deepEqual(repos.map(r=>[r.fullName,r.owner,r.name,r.private]),[['group/p1','group','p1',false],['group/p2','group','p2',true]]);
});

test('monitor com remoto do GitLab: pipelines, jobs sem passos e o fim do trace do job que falhou',async()=>{
 const remotes={origin:'git@gitlab.com:group/sub/app.git'};
 const repo=repository('gitlab',remotes);
 const calls=[];
 const fetcher=async(url,opts)=>{
  calls.push({url,auth:opts.headers?.Authorization||null});
  const u=new URL(url);
  if(u.pathname.endsWith('/trace'))return new Response('section_start:1:step\r\x1b[0K$ npm test\n✖ broken\nERROR: Job failed: exit code 1\n',{status:200});
  if(/\/jobs\/31$/.test(u.pathname))return response({id:31,status:'failed',pipeline:{id:9001}});
  if(u.pathname.endsWith('/pipelines/9001/jobs'))return response(glJobs);
  if(u.pathname.endsWith('/pipelines/9001'))return response(pipeline());
  if(u.pathname.endsWith('/pipelines'))return response([pipeline()]);
  throw new Error('rota inesperada '+url);
 };
 const monitor=new GitHubActions(repo,async()=>null,{}, {fetcher,gitlab:{token:async()=>'gl-token',host:()=>'gitlab.com'}});
 try{
  await monitor.open({visible:true});
  const view=monitor.view('pt');
  assert.equal(view.provider,'gitlab');assert.equal(view.repository,'group/sub/app');assert.equal(view.hasWorkflows,true);
  assert.equal(view.runs[0].provider,'gitlab');assert.equal(view.runs[0].conclusion,'failure');
  assert.ok(calls.every(c=>c.url.startsWith('https://gitlab.com/api/v4/projects/group%2Fsub%2Fapp/')),JSON.stringify(calls));
  assert.ok(calls.every(c=>c.auth==='Bearer gl-token'));
  const jobs=await monitor.jobs({repository:'group/sub/app',id:9001,attempt:1},new AbortController().signal);
  assert.deepEqual(jobs.jobs.map(j=>[j.id,j.name,j.conclusion,j.url,j.steps.length]),[[30,'build › compile','success',null,0],[31,'test › unit','failure','https://gitlab.com/group/sub/app/-/jobs/31',0]]);
  const log=await monitor.jobLog({repository:'group/sub/app',id:9001,attempt:1,job:31},new AbortController().signal);
  assert.equal(log.pending,false);assert.deepEqual(log.lines.map(l=>l.text),['$ npm test','✖ broken','ERROR: Job failed: exit code 1']);
  await assert.rejects(()=>monitor.jobs({repository:'group/sub/app',id:1234,attempt:1},new AbortController().signal),/cache/);
 }finally{monitor.dispose();}
});

test('monitor com Vercel: deploys junto do Actions, espera depois do push e aviso quando o deploy termina',async()=>{
 let state='BUILDING';
 const seen=[];
 const fetcher=async(url,opts)=>{
  seen.push(url);
  if(url.startsWith('https://api.github.com/')){
   assert.equal(opts.headers.Authorization,undefined,'o token da Vercel não vai para o GitHub');
   if(url.includes('/actions/workflows?'))return response({workflows:[]});
   return response({workflow_runs:[]});
  }
  assert.ok(url.startsWith('https://api.vercel.com/'),url);assert.equal(opts.headers.Authorization,'Bearer vc-token');
  const u=new URL(url);
  if(u.pathname==='/v2/teams')return response({teams:[]});
  if(u.pathname==='/v10/projects')return response({projects:[{id:'prj_1',name:'site',link:{type:'github',org:'fixture',repo:'briar'}},{id:'prj_9',name:'other',link:{type:'github',org:'someone',repo:'else'}}],pagination:{next:null}});
  if(u.pathname==='/v7/deployments'){assert.equal(u.searchParams.get('projectId'),'prj_1');return response({deployments:[deployment({state,ready:state==='BUILDING'?undefined:Date.now()})]});}
  if(u.pathname==='/v13/deployments/dpl_AbC123xyz')return response(deployment({state,ready:state==='BUILDING'?undefined:Date.now()}));
  if(u.pathname==='/v3/deployments/dpl_AbC123xyz/events')return response([{type:'command',created:1,text:'npm run build'},{type:'stderr',created:2,text:'Error: Cannot find module x'},{type:'stdout',created:3,text:'Error: Command "npm run build" exited with 1'}]);
  throw new Error('rota inesperada '+url);
 };
 const monitor=new GitHubActions(repository(),async()=>null,{}, {fetcher,vercel:{token:async()=>'vc-token'}});
 try{
  await monitor.open({visible:true});
  let view=monitor.view('pt');
  assert.equal(view.provider,'github');assert.equal(view.hasWorkflows,true,'projeto da Vercel ligado conta como CI');assert.equal(view.hasPipelines,false);
  assert.deepEqual(view.deploys,[{name:'site',team:null}]);
  assert.equal(view.runs[0].provider,'vercel');assert.equal(view.runs[0].status,'in_progress');assert.deepEqual(view.listed,['fixture/briar/dpl_AbC123xyz/1']);
  await monitor.pushed({remote:'origin',url:'https://github.com/fixture/briar.git',ref:'refs/heads/main',sha});
  await monitor.refresh({force:true});
  assert.equal(monitor.view().watches[0].waiting,false,'o deploy do commit encerra a espera');
  state='ERROR';await monitor.refresh({force:true});
  view=monitor.view('pt');
  assert.equal(view.runs[0].conclusion,'failure');assert.equal(monitor.notices.length,1);assert.equal(monitor.notices[0].run.provider,'vercel');
  const jobs=await monitor.jobs({repository:'fixture/briar',id:'dpl_AbC123xyz',attempt:1},new AbortController().signal);
  assert.deepEqual(jobs.jobs.map(j=>[j.id,j.name,j.conclusion,j.steps.length]),[[1,'Build','failure',0]]);
  const log=await monitor.jobLog({repository:'fixture/briar',id:'dpl_AbC123xyz',attempt:1,job:1},new AbortController().signal);
  assert.equal(log.lines.at(-1).text,'Error: Command "npm run build" exited with 1');assert.equal(log.lines.at(-1).kind,'error');
  await assert.rejects(()=>monitor.jobs({repository:'fixture/briar',id:'dpl_../../x',attempt:1},new AbortController().signal),/cache/);
  assert.ok(!seen.some(u=>u.includes('prj_9')));
 }finally{monitor.dispose();}
});

test('sem conta da Vercel, nenhum pedido sai para a Vercel; Actions segue como antes',async()=>{
 const seen=[];
 const monitor=new GitHubActions(repository(),async()=>null,{}, {fetcher:async url=>{seen.push(url);return response(url.includes('/actions/workflows?')?{workflows:[{id:1,state:'active'}]}:{workflow_runs:[run()]});},vercel:{token:async()=>null}});
 try{await monitor.open();const view=monitor.view();assert.deepEqual(view.deploys,[]);assert.equal(view.runs[0].provider,'github');assert.ok(seen.every(u=>u.startsWith('https://api.github.com/')));}finally{monitor.dispose();}
});

test('git: token do GitLab só como cabeçalho para o servidor conectado',async()=>{
 const env=withGitLabToken({},'gitlab.example.com','glpat-secret');
 assert.equal(env.GIT_CONFIG_KEY_0,'http.https://gitlab.example.com/.extraheader');
 assert.equal(env.GIT_CONFIG_VALUE_0,'AUTHORIZATION: basic '+Buffer.from('oauth2:glpat-secret').toString('base64'));
 const repo=new GitRepository('/tmp');repo.gitlabAuth=async()=>({host:'gitlab.com',token:'tok'});repo.githubToken=async()=>'ghtok';
 const fetchEnv=await repo.envFor(['fetch']);
 const pairs=Array.from({length:Number(fetchEnv.GIT_CONFIG_COUNT)},(_,i)=>fetchEnv[`GIT_CONFIG_KEY_${i}`]);
 assert.deepEqual(pairs,['http.https://github.com/.extraheader','http.https://gitlab.com/.extraheader']);
 assert.equal((await repo.envFor(['log'])).GIT_CONFIG_COUNT,undefined,'comando local não leva token');
});

test('API local: conectar GitLab e Vercel por token, guardar cifrado, status e desconectar',async()=>{
 const dir=await realpath(await mkdtemp(path.join(tmpdir(),'briar-integrations-')));
 const configPath=path.join(dir,'settings.json'),port=14351;
 await writeFile(configPath,JSON.stringify({setupDone:true}));
 const gitlabOptions={fetcher:async(url,opts)=>{assert.ok(url.startsWith('https://git.corp.example/api/v4/'),url);if(opts.headers.Authorization!=='Bearer glpat-1234567890abcdefghij')return response({},{status:401});return response({id:5,username:'dev',name:'Dev',avatar_url:'https://git.corp.example/a.png'});}};
 const vercelOptions={fetcher:async(url,opts)=>{assert.ok(url.startsWith('https://api.vercel.com/'),url);if(opts.headers.Authorization!=='Bearer vercel_token_1234567890')return response({error:{code:'forbidden'}},{status:401});return response({user:{id:'u1',username:'dev',name:'Dev'}});}};
 const secrets={available:()=>true,encrypt:v=>'enc:'+Buffer.from(v).toString('base64'),decrypt:v=>Buffer.from(v.slice(4),'base64').toString()};
 const app=await createApp({port,configPath,oauth:{clientId:''},secrets,gitlabOptions,vercelOptions});
 await new Promise(resolve=>app.server.listen(port,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${port}`,headers={'X-Pindorama-Client':'local','X-Briar-Lang':'en'};
 const get=async route=>(await fetch(base+'/api/'+route,{headers})).json();
 const post=async(route,body)=>{const r=await fetch(base+'/api/'+route,{method:'POST',headers:{...headers,'content-type':'application/json',origin:base},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 try{
  assert.equal((await get('gitlab')).connected,false);assert.equal((await get('vercel')).connected,false);
  const wrong=await post('gitlab/connect',{source:'token',host:'git.corp.example',token:'glpat-wrong-token-000000'});assert.equal(wrong.status,401);assert.match(wrong.data.error,/GitLab refused/);
  assert.equal((await post('gitlab/connect',{source:'token',host:'not a host',token:'glpat-1234567890abcdefghij'})).status,400);
  const gl=await post('gitlab/connect',{source:'token',host:'https://git.corp.example/',token:'glpat-1234567890abcdefghij'});
  assert.equal(gl.status,200,JSON.stringify(gl.data));assert.equal(gl.data.connected,true);assert.equal(gl.data.host,'git.corp.example');assert.equal(gl.data.user.login,'dev');
  const vc=await post('vercel/connect',{token:'vercel_token_1234567890'});assert.equal(vc.status,200);assert.equal(vc.data.user.login,'dev');
  const saved=JSON.parse(await readFile(configPath,'utf8'));
  assert.equal(saved.gitlab.source,'token');assert.equal(saved.gitlab.host,'git.corp.example');assert.ok(saved.gitlab.token.startsWith('enc:'));assert.ok(saved.vercel.token.startsWith('enc:'));
  assert.ok(!JSON.stringify(saved).includes('glpat-1234567890abcdefghij'));assert.ok(!JSON.stringify(saved).includes('vercel_token_1234567890'));
  assert.equal((await post('vercel/disconnect',{})).data.connected,false);assert.equal((await post('gitlab/disconnect',{})).data.connected,false);
  const after=JSON.parse(await readFile(configPath,'utf8'));assert.equal(after.gitlab,undefined);assert.equal(after.vercel,undefined);
 }finally{await new Promise(resolve=>app.server.close(resolve));await rm(dir,{recursive:true,force:true});}
});

test('API local: publicar no GitLab cria o projeto no grupo escolhido (id vindo do GitLab) e liga o origin',async()=>{
 const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');const exec=promisify(execFile);
 const dir=await realpath(await mkdtemp(path.join(tmpdir(),'briar-publish-gitlab-')));
 const root=path.join(dir,'app');await exec('git',['init','-b','main',root]);
 const configPath=path.join(dir,'settings.json'),port=14352;
 const secrets={available:()=>true,encrypt:v=>'enc:'+v,decrypt:v=>v.slice(4)};
 await writeFile(configPath,JSON.stringify({setupDone:true,tabs:[root],active:root,gitlab:{source:'token',host:'gitlab.com',token:'enc:glpat-1234567890abcdefghij'}}));
 const posts=[];
 const gitlabOptions={fetcher:async(url,opts)=>{
  assert.equal(opts.headers.Authorization,'Bearer glpat-1234567890abcdefghij');
  const u=new URL(url);
  if(u.pathname==='/api/v4/user')return response({id:5,username:'ana',name:'Ana'});
  if(u.pathname==='/api/v4/groups')return response([{id:42,full_path:'acme/web'}]);
  if(u.pathname==='/api/v4/projects'&&opts.method==='POST'){posts.push(JSON.parse(opts.body));return response({path_with_namespace:'acme/web/app',web_url:'https://gitlab.com/acme/web/app',http_url_to_repo:'https://gitlab.com/acme/web/app.git',ssh_url_to_repo:'git@gitlab.com:acme/web/app.git',visibility:'private'},{status:201});}
  throw new Error('rota inesperada '+url);
 }};
 const app=await createApp({port,configPath,oauth:{clientId:''},secrets,gitlabOptions});
 await new Promise(resolve=>app.server.listen(port,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${port}`,headers={'X-Pindorama-Client':'local','X-Briar-Lang':'en','X-Briar-Repo':encodeURIComponent(root)};
 const post=async(route,body)=>{const r=await fetch(base+'/api/'+route,{method:'POST',headers:{...headers,'content-type':'application/json',origin:base},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 try{
  const info=await (await fetch(base+'/api/publish/gitlab',{headers})).json();
  assert.equal(info.connected,true);assert.deepEqual(info.owners.map(o=>[o.login,o.org]),[['ana',false],['acme/web',true]]);assert.ok(info.owners.every(o=>!('id' in o)));
  assert.equal((await post('publish/gitlab',{owner:'someone/else',name:'app',private:true})).status,400);
  assert.equal(posts.length,0);
  const done=await post('publish/gitlab',{owner:'acme/web',name:'app',description:'Um app',private:true,protocol:'ssh'});
  assert.equal(done.status,200,JSON.stringify(done.data));assert.equal(done.data.output.fullName,'acme/web/app');assert.match(done.data.output.message,/created on GitLab/);
  assert.equal(posts[0].namespace_id,42);
  assert.equal((await exec('git',['-C',root,'remote','get-url','origin'])).stdout.trim(),'git@gitlab.com:acme/web/app.git');
  assert.equal((await post('publish/gitlab',{owner:'acme/web',name:'app2',private:true})).status,409,'com remoto, não publica de novo');
 }finally{await new Promise(resolve=>app.server.close(resolve));await rm(dir,{recursive:true,force:true});}
});
