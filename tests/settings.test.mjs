import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {GitRepository} from '../server/git.mjs';
import {cleanPrefs,cleanLabel,PREFS_DEFAULT} from '../server/prefs.mjs';
import {listConfig,setConfig,unsetConfig,setScopedIdentity,validKey} from '../server/config.mjs';
import {githubRepoOf,noreplyAvatar,gravatar} from '../server/avatars.mjs';
import {githubCommitAvatars} from '../server/github.mjs';
import {createApp} from '../server/index.mjs';
const exec=promisify(execFile);
// Config global isolado: o ~/.gitconfig de quem roda os testes nunca é tocado.
const home=await mkdtemp(path.join(os.tmpdir(),'briar-settings-home-'));
Object.assign(process.env,{GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.autocrlf',GIT_CONFIG_VALUE_0:'false',GIT_CONFIG_GLOBAL:path.join(home,'gitconfig'),GIT_CONFIG_NOSYSTEM:'1'});
const git=async(p,...args)=>(await exec('git',['-C',p,...args],{encoding:'utf8'})).stdout.trim();
async function fixture(){const root=await mkdtemp(path.join(os.tmpdir(),'briar-settings-repo-'));await git(root,'init','-b','main');await git(root,'config','user.name','Repo Local');await git(root,'config','user.email','Repo.Local@Example.invalid');await writeFile(path.join(root,'a.txt'),'a\n');await git(root,'add','.');await git(root,'commit','-m','a');return GitRepository.open(root);}

test('preferências: padrão, mescla campo a campo e ignora o que é inválido',()=>{
 assert.deepEqual(cleanPrefs(undefined),PREFS_DEFAULT);
 const p=cleanPrefs({columns:{sha:false,author:'não'},avatars:'photo',dates:'relative',autoFetch:10,extra:1});
 assert.deepEqual(p.columns,{refs:true,author:true,date:true,sha:false,actions:true});
 assert.equal(p.avatars,'photo');assert.equal(p.dates,'relative');assert.equal(p.autoFetch,10);assert.equal('extra' in p,false);
 const q=cleanPrefs({avatars:'gif',autoFetch:7,dimOffBranch:false,columns:{refs:false}},p);
 assert.equal(q.avatars,'photo');assert.equal(q.autoFetch,10);assert.equal(q.dimOffBranch,false);
 assert.deepEqual(q.columns,{refs:false,author:true,date:true,sha:false,actions:true});
 assert.equal(cleanPrefs({columns:{actions:false}},q).columns.actions,false);
 assert.equal(cleanPrefs({columns:{actions:'yes'}},q).columns.actions,true);
 assert.equal(cleanPrefs({columns:{refs:false}}).columns.actions,true);
 assert.equal(q.actionsBar,true);assert.equal(cleanPrefs({actionsBar:false},q).actionsBar,false);assert.equal(cleanPrefs({actionsBar:'não'},q).actionsBar,true);
 // settings.json de versões anteriores, sem actionsBar: a barra continua ligada.
 const {actionsBar:_,...old}=PREFS_DEFAULT;assert.equal(cleanPrefs({},old).actionsBar,true);
 assert.equal(q.settingsSeen,false);assert.equal(cleanPrefs({settingsSeen:true},q).settingsSeen,true);assert.equal(cleanPrefs({settingsSeen:'sim'},q).settingsSeen,false);
 assert.equal(q.changelogSeen,'');assert.equal(cleanPrefs({changelogSeen:'1.0.7'},q).changelogSeen,'1.0.7');
 assert.equal(cleanPrefs({changelogSeen:'<b>'},q).changelogSeen,'');assert.equal(cleanPrefs({changelogSeen:''},{...q,changelogSeen:'1.0.7'}).changelogSeen,'');
 const {changelogSeen:__,...older}=PREFS_DEFAULT;assert.equal(cleanPrefs({},older).changelogSeen,'');
 assert.equal(q.storeUpdateSeen,'');assert.equal(cleanPrefs({storeUpdateSeen:'1.0.10'},q).storeUpdateSeen,'1.0.10');
 assert.equal(cleanPrefs({storeUpdateSeen:'1.0'},q).storeUpdateSeen,'');assert.equal(cleanPrefs({},{...q,storeUpdateSeen:'1.0.9'}).storeUpdateSeen,'1.0.9');
 const {storeUpdateSeen:___,...noStore}=PREFS_DEFAULT;assert.equal(cleanPrefs({},noStore).storeUpdateSeen,'');
 assert.equal(q.betaUpdates,false);assert.equal(cleanPrefs({betaUpdates:true},q).betaUpdates,true);assert.equal(cleanPrefs({betaUpdates:'sim'},q).betaUpdates,false);
 assert.equal(q.worktreeCheckout,'tab');assert.equal(cleanPrefs({worktreeCheckout:'same'},q).worktreeCheckout,'same');assert.equal(cleanPrefs({worktreeCheckout:'outra'},q).worktreeCheckout,'tab');
 const {worktreeCheckout:_wt,...noWt}=PREFS_DEFAULT;assert.equal(cleanPrefs({},noWt).worktreeCheckout,'tab');
 const {betaUpdates:____,...noBeta}=PREFS_DEFAULT;assert.equal(cleanPrefs({},noBeta).betaUpdates,false);
});

test('preferências da barra de projetos: padrão, mescla campo a campo e nome de aba limpo',()=>{
 assert.deepEqual(PREFS_DEFAULT.tabBar,{branch:true,changes:true,status:true,close:'hover'});
 const p=cleanPrefs({tabBar:{branch:false,close:'always',status:'não',extra:1}});
 assert.deepEqual(p.tabBar,{branch:false,changes:true,status:true,close:'always'});
 const q=cleanPrefs({tabBar:{changes:false,close:'nunca'}},p);
 assert.deepEqual(q.tabBar,{branch:false,changes:false,status:true,close:'always'});
 assert.deepEqual(cleanPrefs({tabBar:'só o nome'},q).tabBar,q.tabBar);
 // settings.json de versões anteriores, sem tabBar: a barra continua como era.
 const {tabBar:_,...old}=PREFS_DEFAULT;assert.deepEqual(cleanPrefs({},old).tabBar,PREFS_DEFAULT.tabBar);
 assert.equal(cleanLabel('  Site\t da\n loja '),'Site da loja');assert.equal(cleanLabel(42),'');assert.equal(cleanLabel(''),'');
 assert.equal(cleanLabel('a'.repeat(100)).length,60);
});

test('git config global: lista vazia sem arquivo, grava, edita, apaga e recusa chave inválida',async()=>{
 process.env.GIT_CONFIG_GLOBAL=path.join(await mkdtemp(path.join(os.tmpdir(),'briar-cfg-')),'gitconfig');
 assert.deepEqual(await listConfig('global'),[]);
 let list=await setConfig('global',null,'init.defaultBranch','main');
 assert.deepEqual(list,[{key:'init.defaultbranch',value:'main',multi:false}]);
 list=await setConfig('global',null,'url.git@github.com:.insteadOf','https://github.com/');
 assert.ok(list.some(e=>e.key==='url.git@github.com:.insteadof'&&e.value==='https://github.com/'));
 list=await setConfig('global',null,'init.defaultBranch','trunk');
 assert.equal(list.find(e=>e.key==='init.defaultbranch').value,'trunk');
 list=await unsetConfig('global',null,'init.defaultBranch');
 assert.equal(list.some(e=>e.key==='init.defaultbranch'),false);
 await unsetConfig('global',null,'nao.existe'); // apagar o que não existe não é erro
 for(const bad of ['semponto','-c.x','a..b','core.','core.x\ny','.x'])assert.equal(validKey(bad),false,bad);
 await assert.rejects(()=>setConfig('global',null,'--global','x'),/inválido/);
 await assert.rejects(()=>setConfig('global',null,'a.b','x\0y'),/inválido/);
 await assert.rejects(()=>listConfig('system'),/Escopo/);
 // Chave com vários valores: editar recusa, apagar leva todos.
 await exec('git',['config','--global','--add','credential.helper','cache']);await exec('git',['config','--global','--add','credential.helper','store']);
 list=await listConfig('global');
 assert.deepEqual(list.filter(e=>e.key==='credential.helper').map(e=>[e.value,e.multi]),[['cache',true],['store',true]]);
 await assert.rejects(()=>setConfig('global',null,'credential.helper','x'),/vários valores/);
 list=await unsetConfig('global',null,'credential.helper');
 assert.equal(list.some(e=>e.key==='credential.helper'),false);
});

test('nome e e-mail por repositório: grava no .git/config, volta ao global e valida',async()=>{
 const repo=await fixture();
 let list=await setScopedIdentity('local',repo,{name:'  Ana Trabalho ',email:'ana@empresa.example'});
 assert.equal(list.find(e=>e.key==='user.name').value,'Ana Trabalho');
 assert.equal(await git(repo.root,'config','--local','user.email'),'ana@empresa.example');
 await assert.rejects(()=>setScopedIdentity('local',repo,{name:'Ana',email:'sem-arroba'}),/e-mail válido/);
 list=await setScopedIdentity('local',repo,{clear:true});
 assert.equal(list.some(e=>e.key==='user.name'||e.key==='user.email'),false);
 await assert.rejects(()=>setScopedIdentity('global',null,{clear:true}),/não podem ficar vazios/);
 await assert.rejects(()=>listConfig('local',null),/Abra um repositório/);
});

test('histórico traz o e-mail do autor em minúsculas',async()=>{
 const repo=await fixture();
 const h=await repo.history();
 assert.equal(h.commits[0].email,'repo.local@example.invalid');
 assert.equal(h.commits[0].author,'Repo Local');
 assert.equal(h.commits[0].message,'a');
});

test('fotos e perfis: remoto do GitHub, noreply, Gravatar por SHA-256',()=>{
 assert.deepEqual(githubRepoOf('git@github.com:JoaoManieri/projeto-briar.git'),{owner:'JoaoManieri',name:'projeto-briar'});
 assert.deepEqual(githubRepoOf('https://github.com/a-b/c.d'),{owner:'a-b',name:'c.d'});
 assert.equal(githubRepoOf('https://gitlab.com/a/b.git'),null);
 assert.deepEqual(noreplyAvatar('123+ana@users.noreply.github.com'),{img:'https://avatars.githubusercontent.com/u/123?s=80&v=4',profile:'https://github.com/ana'});
 assert.deepEqual(noreplyAvatar('ana-b@users.noreply.github.com'),{img:'https://github.com/ana-b.png?size=80',profile:'https://github.com/ana-b'});
 assert.equal(noreplyAvatar('ana@example.com'),null);
 const hash=createHash('sha256').update('ana@example.com').digest('hex');
 assert.deepEqual(gravatar(' Ana@Example.com '),{img:`https://gravatar.com/avatar/${hash}?s=80&d=404`,profile:`https://gravatar.com/${hash}`});
});

test('fotos pelo GraphQL do GitHub: um pedido por lote, ignora hash inválido e commit sem conta',async()=>{
 const seen=[];
 const server=http.createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;seen.push({auth:req.headers.authorization,body:JSON.parse(body)});
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({data:{repository:{c0:{author:{user:{avatarUrl:'https://avatars.githubusercontent.com/u/1?s=80',url:'https://github.com/um'}}},c1:{author:{user:null}}}}}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const a='a'.repeat(40),b='b'.repeat(40);
  const found=await githubCommitAvatars('tok',`dono`,'repo',[a,b,'nao-e-hash"){x}'],{api:`http://127.0.0.1:${server.address().port}`});
  assert.equal(seen.length,1);assert.equal(seen[0].auth,'Bearer tok');
  assert.deepEqual(seen[0].body.variables,{owner:'dono',name:'repo'});
  assert.ok(seen[0].body.query.includes(`c0:object(oid:"${a}")`)&&seen[0].body.query.includes('avatarUrl(size:80) url')&&!seen[0].body.query.includes('nao-e-hash'));
  assert.deepEqual([...found],[[a,{img:'https://avatars.githubusercontent.com/u/1?s=80',profile:'https://github.com/um'}]]);
 }finally{server.close();}
});

test('API das configurações: preferências salvas no settings.json e git config pelos dois escopos',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'briar-settings-api-'));const configPath=path.join(dir,'settings.json');const port=14329;
 process.env.GIT_CONFIG_GLOBAL=path.join(dir,'gitconfig');
 const repo=await fixture();
 const app=await createApp({port,configPath,repoPath:repo.root,oauth:{clientId:''}});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
 const base=`http://127.0.0.1:${port}`;const h={'X-Pindorama-Client':'local','Content-Type':'application/json','Origin':base};
 const get=async route=>(await fetch(base+'/api/'+route,{headers:{'X-Pindorama-Client':'local'}})).json();
 const post=async(route,body)=>{const r=await fetch(base+'/api/'+route,{method:'POST',headers:h,body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 try{
  assert.deepEqual(await get('prefs'),PREFS_DEFAULT);
  const saved=await post('prefs',{columns:{sha:false,actions:false},avatars:'photo'});
  assert.equal(saved.data.columns.sha,false);assert.equal(saved.data.avatars,'photo');assert.equal(saved.data.columns.actions,false);
  assert.equal(JSON.parse(await readFile(configPath,'utf8')).prefs.avatars,'photo');
  let r=await post('git-config/set',{scope:'global',key:'rerere.enabled',value:'true'});
  assert.equal(r.status,200);assert.deepEqual(r.data.entries,[{key:'rerere.enabled',value:'true',multi:false}]);
  r=await post('git-config/identity',{scope:'local',name:'Só Aqui',email:'so@aqui.example'});
  assert.equal(r.data.entries.find(e=>e.key==='user.name').value,'Só Aqui');
  assert.ok((await get('git-config?scope=local')).entries.some(e=>e.key==='user.email'&&e.value==='so@aqui.example'));
  r=await post('git-config/set',{scope:'global',key:'semponto',value:'x'});
  assert.equal(r.status,400);assert.match(r.data.error,/inválido/);
  r=await post('git-config/apagar-tudo',{scope:'global'});assert.equal(r.status,404);
  // Sem remoto do GitHub, a foto de quem não é noreply vem do Gravatar.
  const av=await get('avatars');
  assert.deepEqual(Object.keys(av.avatars),['repo.local@example.invalid']);
  assert.match(av.avatars['repo.local@example.invalid'][0].img,/^https:\/\/gravatar\.com\/avatar\/[0-9a-f]{64}\?s=80&d=404$/);
  assert.match(av.avatars['repo.local@example.invalid'][0].profile,/^https:\/\/gravatar\.com\/[0-9a-f]{64}$/);
 }finally{app.server.close();}
 // Ao abrir de novo, as preferências continuam lá.
 const again=await createApp({port,configPath,oauth:{clientId:''}});await new Promise(r=>again.server.listen(port,'127.0.0.1',r));
 try{assert.equal((await get('prefs')).avatars,'photo');assert.equal((await get('prefs')).columns.actions,false);}finally{again.server.close();}
});
