import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,realpath,rm,chmod} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {GitRepository} from '../server/git.mjs';
import {createApp} from '../server/index.mjs';
import {protectedRejection,forgeOf,suggestPullRequest,titleFromBranch,compareUrl,pullRequestInfo,openPullRequest,protectedContext,protectionFor,pullRequestType,suggestedLabels,pullRequestOptions,openRequests,optionsFor} from '../server/pull-request.mjs';
const exec=promisify(execFile);
Object.assign(process.env,{GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.autocrlf',GIT_CONFIG_VALUE_0:'false',GIT_CONFIG_NOSYSTEM:'1'});
const git=async(p,...args)=>(await exec('git',['-C',p,...args],{encoding:'utf8'})).stdout.trim();
const response=(body,{status=200}={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});

// Clone com origin "no GitHub": a URL é a do GitHub, mas o push vai para um repositório bare local
// (pushInsteadOf). Tem main publicada e feature/login-social com dois commits só locais.
async function fixture(url='https://github.com/ana/proj.git'){
 const dir=await realpath(await mkdtemp(path.join(os.tmpdir(),'briar-pr-')));
 const bare=path.join(dir,'remote.git'),root=path.join(dir,'app');
 await exec('git',['init','--bare','-b','main',bare]);await exec('git',['init','-b','main',root]);
 await git(root,'config','user.name','T');await git(root,'config','user.email','t@example.invalid');
 await git(root,'remote','add','origin',url);await git(root,'config',`url.${bare}.pushInsteadOf`,url);
 await writeFile(path.join(root,'a.txt'),'a\n');await git(root,'add','.');await git(root,'commit','-m','primeiro');
 await git(root,'push','-u','origin','main');
 await git(root,'switch','-c','feature/login-social');
 await writeFile(path.join(root,'b.txt'),'b\n');await git(root,'add','.');await git(root,'commit','-m','feat(auth): login com Google');
 await writeFile(path.join(root,'c.txt'),'c\n');await git(root,'add','.');await git(root,'commit','-m','fix: botão de sair');
 return {dir,bare,root,repo:await GitRepository.open(root)};
}

test('reconhece push recusado por branch protegida (e não confunde com segredo no código)',()=>{
 assert.ok(protectedRejection('remote: error: GH006: Protected branch update failed for refs/heads/main.'));
 assert.ok(protectedRejection('remote: - Changes must be made through a pull request.\n ! [remote rejected] main -> main (push declined due to repository rule violations)'));
 assert.ok(protectedRejection('remote: GitLab: You are not allowed to push code to protected branches on this project.'));
 assert.ok(protectedRejection(' ! [remote rejected] main -> main (protected branch hook declined)'));
 assert.ok(!protectedRejection('remote: error: GH013: Repository rule violations found for refs/heads/main.\nremote: - GITHUB PUSH PROTECTION\nremote:   Push cannot contain secrets'));
 assert.ok(!protectedRejection('! [rejected] main -> main (fetch first)'));
});

test('serviço do remoto: GitHub, gitlab.com, GitLab próprio; outros servidores ficam de fora',()=>{
 assert.deepEqual(forgeOf('git@github.com:Ana/Proj.git'),{kind:'github',repository:'ana/proj',owner:'ana',name:'proj',host:'github.com',web:'https://github.com/ana/proj'});
 assert.equal(forgeOf('https://gitlab.com/acme/web/app.git').repository,'acme/web/app');
 assert.equal(forgeOf('git@git.corp.example:time/app.git','git.corp.example').web,'https://git.corp.example/time/app');
 assert.equal(forgeOf('https://gitlab.com/acme/app.git','git.corp.example').host,'gitlab.com');
 assert.equal(forgeOf('https://bitbucket.org/a/b.git'),null);
});

test('sugestão: um commit vira o título; vários, o nome da branch e a lista agrupada por tipo',()=>{
 assert.equal(titleFromBranch('feature/login-social'),'Login social');
 assert.equal(titleFromBranch('123-corrige_menu'),'Corrige menu');
 const one=suggestPullRequest('feature/x',[{sha:'a'.repeat(40),subject:'feat: tudo novo'}]);
 assert.equal(one.title,'feat: tudo novo');
 const many=suggestPullRequest('feature/login-social',[{sha:'1'.repeat(40),subject:'feat(auth): login com Google'},{sha:'2'.repeat(40),subject:'fix: botão de sair'},{sha:'3'.repeat(40),subject:'ajustes'},{sha:'4'.repeat(40),subject:'Merge branch main',merge:true}],'en');
 assert.equal(many.title,'Login social');
 assert.equal(many.body,'## Features\n\n- **auth:** login com Google (1111111)\n\n## Fixes\n\n- botão de sair (2222222)\n\n## Other changes\n\n- ajustes (3333333)');
 assert.match(suggestPullRequest('x',[{sha:'5'.repeat(40),subject:'sem padrão'}]).body,/^## Commits\n\n- sem padrão/);
});

test('página de criação no navegador: GitHub compare e GitLab new, dentro do limite de 2000 caracteres',()=>{
 const gh=compareUrl(forgeOf('https://github.com/ana/proj.git'),{source:'feature/x',target:'main',title:'Título',body:'corpo'});
 assert.equal(gh,'https://github.com/ana/proj/compare/main...feature%2Fx?expand=1&title=T%C3%ADtulo&body=corpo');
 const lab=new URL(compareUrl(forgeOf('https://gitlab.com/acme/app.git'),{source:'feat',target:'main',title:'T',body:''}));
 assert.equal(lab.pathname,'/acme/app/-/merge_requests/new');
 assert.equal(lab.searchParams.get('merge_request[source_branch]'),'feat');assert.equal(lab.searchParams.get('merge_request[target_branch]'),'main');
 const long=compareUrl(forgeOf('https://github.com/ana/proj.git'),{source:'f',target:'main',title:'T',body:'x'.repeat(5000)});
 assert.ok(long.length<=2000);assert.ok(!long.includes('body='));
});

function githubFake(calls,{protectedBranch=false,existing=null}={}){
 return async(url,init={})=>{
  const u=new URL(url);calls.push({method:init.method||'GET',path:u.pathname+u.search,body:init.body?JSON.parse(init.body):null,auth:init.headers?.Authorization});
  if(u.pathname==='/repos/ana/proj')return response({default_branch:'main'});
  if(u.pathname==='/repos/ana/proj/pulls'&&(init.method||'GET')==='GET')return response(existing?[existing]:[]);
  if(u.pathname.startsWith('/repos/ana/proj/branches/'))return response({name:'main',protected:protectedBranch});
  if(u.pathname==='/repos/ana/proj/pulls'&&init.method==='POST')return response({number:7,html_url:'https://github.com/ana/proj/pull/7'},{status:201});
  throw new Error('rota inesperada '+url);
 };
}
const ctxFor=(fetcher,token='ghp_token')=>({token:async kind=>kind==='github'?token:null,gitlabHost:'gitlab.com',options:()=>({fetcher})});

test('informações do PR: destino padrão do GitHub, commits só da feature, sugestão e proteção',async()=>{
 const {dir,repo}=await fixture();
 try{
  const calls=[];
  const info=await pullRequestInfo(repo,{},ctxFor(githubFake(calls,{protectedBranch:true})),'pt');
  assert.equal(info.forge.kind,'github');assert.equal(info.connected,true);
  assert.equal(info.source.name,'feature/login-social');assert.equal(info.target,'main');assert.deepEqual(info.targets,['main']);
  assert.equal(info.total,2);assert.deepEqual(info.commits.map(c=>c.subject),['feat(auth): login com Google','fix: botão de sair']);
  assert.equal(info.needsPush,true);assert.equal(info.diverged,false);assert.equal(info.protected,true);
  assert.equal(info.suggestion.title,'Login social');assert.match(info.suggestion.body,/## Funcionalidades/);
  assert.match(info.browserUrl,/compare\/main\.\.\.feature%2Flogin-social/);
  assert.ok(calls.every(c=>c.auth==='Bearer ghp_token'));
  // Sem conta: continua mostrando tudo, sem consultar a API.
  const offline=await pullRequestInfo(repo,{},{...ctxFor(()=>{throw new Error('não devia chamar');}),token:async()=>null});
  assert.equal(offline.connected,false);assert.equal(offline.target,'main');assert.equal(offline.protected,null);
  await assert.rejects(()=>pullRequestInfo(repo,{target:'nao-existe'},ctxFor(githubFake([]))),/não existe em origin/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('abrir o PR: envia a branch (com upstream) e cria pela API; um já aberto é devolvido sem criar outro',async()=>{
 const {dir,bare,repo,root}=await fixture();
 try{
  const calls=[];
  const out=await openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'Login social',body:'corpo',draft:true},ctxFor(githubFake(calls)));
  assert.equal(out.url,'https://github.com/ana/proj/pull/7');assert.equal(out.number,7);assert.match(out.message,/#7/);
  assert.equal(await git(bare,'rev-parse','feature/login-social'),await git(root,'rev-parse','feature/login-social'));
  assert.equal(await git(root,'rev-parse','--abbrev-ref','feature/login-social@{upstream}'),'origin/feature/login-social');
  assert.equal(out.pushed.ref,'refs/heads/feature/login-social');
  const post=calls.find(c=>c.method==='POST');
  assert.deepEqual(post.body,{title:'Login social',head:'feature/login-social',base:'main',body:'corpo',draft:true});
  const again=await openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'x'},ctxFor(githubFake([],{existing:{number:7,html_url:'https://github.com/ana/proj/pull/7',title:'x',base:{ref:'main'}}})));
  assert.equal(again.existing,true);assert.equal(again.url,'https://github.com/ana/proj/pull/7');
  // Sem conta: só no navegador.
  await assert.rejects(()=>openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'x'},{...ctxFor(githubFake([])),token:async()=>null}),/Conecte o GitHub/);
  const browser=await openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'x',browser:true},{...ctxFor(githubFake([])),token:async()=>null});
  assert.equal(browser.browser,true);assert.match(browser.url,/^https:\/\/github\.com\/ana\/proj\/compare\/main\.\.\./);
  await assert.rejects(()=>openPullRequest(repo,{branch:'main',target:'main',title:'x'},ctxFor(githubFake([]))),/Escolha|não há o que|não existe/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('GitLab: merge request como rascunho e apagando a branch depois',async()=>{
 const {dir,repo}=await fixture('https://gitlab.com/acme/web/app.git');
 try{
  const calls=[];
  const fetcher=async(url,init={})=>{
   const u=new URL(url);calls.push({method:init.method||'GET',path:u.pathname,body:init.body?JSON.parse(init.body):null});
   if(u.pathname==='/api/v4/projects/acme%2Fweb%2Fapp')return response({default_branch:'main'});
   if(u.pathname==='/api/v4/projects/acme%2Fweb%2Fapp/merge_requests'&&init.method==='POST')return response({iid:3,web_url:'https://gitlab.com/acme/web/app/-/merge_requests/3'},{status:201});
   if(u.pathname==='/api/v4/projects/acme%2Fweb%2Fapp/merge_requests')return response([]);
   if(u.pathname.startsWith('/api/v4/projects/acme%2Fweb%2Fapp/repository/branches/'))return response({protected:true});
   throw new Error('rota inesperada '+url);
  };
  const ctx={token:async kind=>kind==='gitlab'?'glpat-1234567890abcdefghij':null,gitlabHost:'gitlab.com',options:()=>({host:'gitlab.com',fetcher})};
  const out=await openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'Login',body:'b',draft:true,removeSource:true},ctx);
  assert.equal(out.number,3);assert.match(out.message,/!3/);
  assert.deepEqual(calls.find(c=>c.method==='POST').body,{source_branch:'feature/login-social',target_branch:'main',title:'Draft: Login',description:'b',remove_source_branch:true});
  assert.deepEqual(await protectionFor(repo,'main',ctx),{protected:true,kind:'gitlab',remote:'origin',target:'main'});
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('push recusado por branch protegida: a API explica e indica a feature que entrou no merge',async()=>{
 const {dir,bare,root}=await fixture();
 const port=14381,configPath=path.join(dir,'settings.json');
 // O "servidor" recusa push na main como o GitHub faz.
 const hook=path.join(bare,'hooks','pre-receive');
 await writeFile(hook,'#!/bin/sh\nwhile read old new ref; do if [ "$ref" = "refs/heads/main" ]; then echo "GH006: Protected branch update failed for refs/heads/main." >&2; exit 1; fi; done\nexit 0\n');await chmod(hook,0o755);
 await git(root,'switch','main');await git(root,'merge','--no-ff','--no-edit','feature/login-social');
 const repo=await GitRepository.open(root);
 assert.deepEqual(await protectedContext(repo),{branch:'main',remote:'origin',target:'main',source:'feature/login-social',head:await git(root,'rev-parse','HEAD'),ahead:3});
 await writeFile(configPath,JSON.stringify({setupDone:true,tabs:[root],active:root}));
 const app=await createApp({port,configPath,oauth:{clientId:''},publishOptions:{fetcher:githubFake([])}});
 await new Promise(resolve=>app.server.listen(port,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${port}`,headers={'X-Pindorama-Client':'local','X-Briar-Lang':'pt'};
 try{
  const r=await fetch(base+'/api/push',{method:'POST',headers:{...headers,'content-type':'application/json',origin:base},body:'{}'});
  const data=await r.json();
  assert.equal(r.status,409);assert.match(data.error,/main é protegida em origin/);
  assert.equal(data.details.code,'protected-branch');assert.equal(data.details.source,'feature/login-social');
  const forge=await (await fetch(base+'/api/pull-request/forge',{headers})).json();
  assert.deepEqual(forge,{kind:'github',remote:'origin'});
  const info=await (await fetch(base+'/api/pull-request?branch=feature%2Flogin-social',{headers})).json();
  assert.equal(info.connected,false);assert.equal(info.total,2);
 }finally{await new Promise(resolve=>app.server.close(resolve));await rm(dir,{recursive:true,force:true});}
});

test('tipo do pedido pela branch ou pelos commits, e a label que corresponde a ele',()=>{
 assert.equal(pullRequestType('feature/login',[]),'feat');
 assert.equal(pullRequestType('hotfix/sair',[{subject:'feat: x'}]),'fix');
 assert.equal(pullRequestType('login-social',[{subject:'fix: a'},{subject:'fix(ui): b'},{subject:'feat: c'},{subject:'Merge x',merge:true}]),'fix');
 assert.equal(pullRequestType('qualquer',[{subject:'sem padrão'}]),null);
 const labels=[{name:'bug'},{name:'type::bug'},{name:'enhancement'},{name:'priority::high'},{name:'kind/documentation'}];
 assert.deepEqual(suggestedLabels(labels,'fix'),['type::bug']);
 assert.deepEqual(suggestedLabels(labels,'feat'),['enhancement']);
 assert.deepEqual(suggestedLabels(labels,'docs'),['kind/documentation']);
 assert.deepEqual(suggestedLabels(labels,'chore'),[]);
 assert.deepEqual(suggestedLabels(labels,null),[]);
});

test('página de criação no navegador leva labels, responsáveis e revisores quando o serviço aceita',()=>{
 const gh=new URL(compareUrl(forgeOf('https://github.com/ana/proj.git'),{source:'f',target:'main',title:'T',reviewers:['bia'],assignees:['ana'],labels:['bug','ui']}));
 assert.equal(gh.searchParams.get('labels'),'bug,ui');assert.equal(gh.searchParams.get('assignees'),'ana');assert.equal(gh.searchParams.has('reviewers'),false);
 const lab=new URL(compareUrl(forgeOf('https://gitlab.com/acme/app.git'),{source:'f',target:'main',title:'T',reviewers:['7'],assignees:['3','4'],labels:['bug'],labelIds:[11]}));
 assert.deepEqual(lab.searchParams.getAll('merge_request[assignee_ids][]'),['3','4']);
 assert.deepEqual(lab.searchParams.getAll('merge_request[reviewer_ids][]'),['7']);
 assert.deepEqual(lab.searchParams.getAll('merge_request[label_ids][]'),['11']);
});

test('GitHub: responsáveis, labels, revisores (sem o autor) e notificações desligadas depois de criar',async()=>{
 const {dir,repo}=await fixture();
 try{
  const calls=[];
  const base=githubFake(calls);
  const fetcher=async(url,init={})=>{
   const u=new URL(url);
   if(u.pathname==='/repos/ana/proj/pulls'&&init.method==='POST'){calls.push({method:'POST',path:u.pathname,body:JSON.parse(init.body)});return response({number:7,html_url:'https://github.com/ana/proj/pull/7',node_id:'PR_kw1',user:{login:'Ana'}},{status:201});}
   if(u.pathname==='/repos/ana/proj/issues/7'){calls.push({method:init.method,path:u.pathname,body:JSON.parse(init.body)});return response({});}
   if(u.pathname==='/repos/ana/proj/pulls/7/requested_reviewers'){calls.push({method:init.method,path:u.pathname,body:JSON.parse(init.body)});return response({message:'Reviews may only be requested from collaborators.'},{status:422});}
   if(u.pathname==='/graphql'){calls.push({method:init.method,path:u.pathname,body:JSON.parse(init.body)});return response({data:{updateSubscription:{subscribable:{viewerSubscription:'UNSUBSCRIBED'}}}});}
   return base(url,init);
  };
  const out=await openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'Login',reviewers:['ana','bia'],assignees:['ana'],labels:['bug'],subscribe:false},ctxFor(fetcher),'en');
  assert.equal(out.number,7);
  assert.deepEqual(calls.find(c=>c.path==='/repos/ana/proj/issues/7'),{method:'PATCH',path:'/repos/ana/proj/issues/7',body:{assignees:['ana'],labels:['bug']}});
  assert.deepEqual(calls.find(c=>c.path.endsWith('/requested_reviewers')).body,{reviewers:['bia']});
  assert.equal(calls.find(c=>c.path==='/graphql').body.variables.id,'PR_kw1');
  // O revisor recusado não desfaz o PR: vira aviso, no idioma pedido.
  assert.deepEqual(out.warnings,["The pull request was opened, but GitHub didn't accept the reviewers: Reviews may only be requested from collaborators."]);
  await assert.rejects(()=>openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'x',reviewers:['a b']},ctxFor(fetcher)),/revisores inválida/);
  await assert.rejects(()=>openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'x',labels:['a,b']},ctxFor(fetcher)),/labels inválida/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('GitLab: revisores, responsáveis e labels na criação; notificações só mudam quando diferem',async()=>{
 const {dir,repo}=await fixture('https://gitlab.com/acme/web/app.git');
 try{
  const calls=[];
  const fetcher=async(url,init={})=>{
   const u=new URL(url);calls.push({method:init.method||'GET',path:u.pathname,body:init.body?JSON.parse(init.body):null});
   if(u.pathname==='/api/v4/projects/acme%2Fweb%2Fapp')return response({default_branch:'main'});
   if(u.pathname==='/api/v4/projects/acme%2Fweb%2Fapp/merge_requests'&&init.method==='POST')return response({iid:3,web_url:'https://gitlab.com/acme/web/app/-/merge_requests/3',subscribed:true},{status:201});
   if(u.pathname==='/api/v4/projects/acme%2Fweb%2Fapp/merge_requests/3/unsubscribe')return response({},{status:201});
   if(u.pathname==='/api/v4/projects/acme%2Fweb%2Fapp/merge_requests')return response([]);
   if(u.pathname.startsWith('/api/v4/projects/acme%2Fweb%2Fapp/repository/branches/'))return response({protected:false});
   throw new Error('rota inesperada '+url);
  };
  const ctx={token:async kind=>kind==='gitlab'?'glpat-1234567890abcdefghij':null,gitlabHost:'gitlab.com',options:()=>({host:'gitlab.com',fetcher})};
  const out=await openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'Login',reviewers:['7'],assignees:['3'],labels:['type::bug','ui'],subscribe:false},ctx);
  assert.equal(out.number,3);assert.equal(out.warnings,undefined);
  const post=calls.find(c=>c.method==='POST'&&c.path.endsWith('/merge_requests')).body;
  assert.deepEqual([post.reviewer_ids,post.assignee_ids,post.labels],[[7],[3],'type::bug,ui']);
  assert.ok(calls.some(c=>c.path.endsWith('/merge_requests/3/unsubscribe')));
  calls.length=0;
  await openPullRequest(repo,{branch:'feature/login-social',target:'main',title:'Login',subscribe:true},ctx);
  assert.ok(!calls.some(c=>/subscribe$/.test(c.path)));
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('pessoas e labels do GitLab (sem repetidos nem bloqueados) e a label sugerida',async()=>{
 const forge=forgeOf('https://gitlab.com/acme/app.git');
 const fetcher=async url=>{
  const u=new URL(url);
  if(u.pathname==='/api/v4/user')return response({id:3,username:'ana'});
  if(u.pathname==='/api/v4/projects/acme%2Fapp/members/all')return response([{id:3,username:'ana',name:'Ana',state:'active'},{id:7,username:'bia',name:'Bia',state:'active'},{id:3,username:'ana',state:'active'},{id:9,username:'zeca',state:'blocked'}]);
  if(u.pathname==='/api/v4/projects/acme%2Fapp/labels')return response([{id:11,name:'type::feature',color:'#1f75cb',description:'Nova'},{id:12,name:'bug',color:'red'}]);
  throw new Error('rota inesperada '+url);
 };
 const o=await pullRequestOptions(forge,'t',{host:'gitlab.com',fetcher},{type:'feat'});
 assert.deepEqual(o.me,{key:'3',login:'ana'});
 assert.deepEqual(o.users.map(u=>u.key),['3','7']);
 assert.deepEqual(o.labels,[{name:'type::feature',color:'#1f75cb',description:'Nova',id:11},{name:'bug',color:null,description:'',id:12}]);
 assert.deepEqual(o.suggested,['type::feature']);
 assert.equal(o.selfReview,true);
});

test('PRs abertos por remoto, sem os que vêm de forks',async()=>{
 const {dir,repo,root}=await fixture();
 try{
  await git(root,'remote','add','lab','https://gitlab.com/acme/app.git');
  const fetcher=async url=>{
   const u=new URL(url);
   if(u.pathname==='/repos/ana/proj/pulls')return response([
    {number:7,html_url:'https://github.com/ana/proj/pull/7',title:'Login',draft:true,head:{ref:'feature/login-social',repo:{full_name:'Ana/Proj'}},base:{ref:'main'}},
    {number:8,html_url:'https://github.com/ana/proj/pull/8',title:'Fork',head:{ref:'main',repo:{full_name:'zeca/proj'}},base:{ref:'main'}},
   ]);
   if(u.pathname==='/api/v4/projects/acme%2Fapp/merge_requests')return response([
    {iid:2,web_url:'https://gitlab.com/acme/app/-/merge_requests/2',title:'X',source_branch:'x',target_branch:'main',source_project_id:1,target_project_id:1},
    {iid:5,web_url:'https://gitlab.com/acme/app/-/merge_requests/5',title:'Fork',source_branch:'y',target_branch:'main',source_project_id:9,target_project_id:1},
   ]);
   throw new Error('rota inesperada '+url);
  };
  const ctx={token:async()=>'tok_1234567890abcdef',gitlabHost:'gitlab.com',options:()=>({host:'gitlab.com',fetcher})};
  const {requests}=await openRequests(repo,ctx);
  assert.deepEqual(requests.map(r=>[r.ref,r.kind,r.number,r.draft]).sort(),[['lab/x','gitlab',2,false],['origin/feature/login-social','github',7,true]]);
  // Sem conta conectada: nada, e sem chamar a API.
  assert.deepEqual(await openRequests(repo,{...ctx,token:async()=>null,options:()=>({fetcher:()=>{throw new Error('não devia chamar');}})}),{requests:[]});
  await assert.rejects(()=>optionsFor(repo,{remote:'nao-existe'},ctx),/Remoto não encontrado/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
