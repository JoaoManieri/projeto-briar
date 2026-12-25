import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rename,mkdir,realpath} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {GitRepository} from '../server/git.mjs';
import {createApp} from '../server/index.mjs';
const exec=promisify(execFile);
// Os repositórios de teste precisam de LF puro: o Git for Windows vem com core.autocrlf=true.
Object.assign(process.env,{GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.autocrlf',GIT_CONFIG_VALUE_0:'false'});
// Nome que vira pathspec mágico se o Git não o tratar como literal; ':' e '*' não valem em nome de arquivo no Windows.
const MAGIC=process.platform==='win32'?'[!x]glob.txt':':(glob)*';
const git=async(p,...args)=>(await exec('git',['-C',p,...args],{encoding:'utf8'})).stdout.trim();
async function fixture(){const parent=await mkdtemp(path.join(os.tmpdir(),'pindorama-local-test-')),root=path.join(parent,'work');await mkdir(root);await git(root,'init','-b','main');await git(root,'config','user.name','Local Test');await git(root,'config','user.email','test@example.invalid');await writeFile(path.join(root,'README.md'),'initial\n');await git(root,'add','.');await git(root,'commit','-m','Initial commit');return {root,parent,repo:await GitRepository.open(root)};}
test('stage literal filenames, unstage, commit only the index, reject stale commit intent',async()=>{const {repo,root}=await fixture();await writeFile(path.join(root,'[draft].txt'),'selected\n');await writeFile(path.join(root,'other.txt'),'not staged\n');await writeFile(path.join(root,MAGIC),'literal pathspec\n');await repo.stage(['[draft].txt',MAGIC]);let s=await repo.status();assert.equal(s.files.filter(f=>f.staged).length,2);assert.equal(s.files.find(f=>f.path==='other.txt').staged,false);await repo.unstage([MAGIC]);s=await repo.status();assert.equal(s.files.find(f=>f.path===MAGIC).untracked,true);const old=s;await repo.stage(['other.txt']);await assert.rejects(()=>repo.commit({message:'stale',expectedHead:old.head,expectedIndex:old.indexFingerprint}),/mudaram/);await repo.unstage(['other.txt']);s=await repo.status();const msg='feat: literal $(touch NEVER) `touch NEVER2`';await repo.commit({message:msg,expectedHead:s.head,expectedIndex:s.indexFingerprint});assert.equal(await git(root,'log','-1','--format=%s'),msg);assert.equal(await git(root,'show','--pretty=','--name-only','HEAD'),'[draft].txt');assert.equal((await repo.status()).files.length,2);assert.equal((await repo.diff({path:'other.txt'})).includes('not staged'),true);});
test('branch switch refuses dirty worktree and switches when clean',async()=>{const {repo,root}=await fixture();await git(root,'branch','feature');await writeFile(path.join(root,'README.md'),'dirty\n');await assert.rejects(()=>repo.switchBranch('feature'),/alterações locais/);assert.equal((await repo.status()).branch,'main');await writeFile(path.join(root,'README.md'),'initial\n');await repo.switchBranch('feature');assert.equal((await repo.status()).branch,'feature');await assert.rejects(()=>repo.switchBranch('--discard-changes'),/não encontrada/);});
test('fetch freshness, ahead/behind and fast-forward pull reflect a second clone',async()=>{const {root,parent,repo}=await fixture();const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-u','origin','main');const second=path.join(parent,'friend');await git(parent,'clone',origin,second);await git(second,'config','user.name','Friend');await git(second,'config','user.email','friend@example.invalid');await writeFile(path.join(second,'friend.txt'),'friend change\n');await git(second,'add','.');await git(second,'commit','-m','Friend commit');await git(second,'push');assert.equal((await repo.status()).behind,0);await repo.fetch();let s=await repo.status();assert.equal(s.behind,1);assert.equal(s.ahead,0);assert.ok(s.lastFetch);await repo.pull();assert.equal((await repo.status()).behind,0);assert.equal(await readFile(path.join(root,'friend.txt'),'utf8'),'friend change\n');await git(second,'checkout','-b','new-feature');await writeFile(path.join(second,'new.txt'),'branch\n');await git(second,'add','.');await git(second,'commit','-m','New branch');await git(second,'push','-u','origin','new-feature');await repo.fetch();await repo.switchBranch('origin/new-feature');s=await repo.status();assert.equal(s.branch,'new-feature');assert.equal(s.upstream,'origin/new-feature');});
test('initial commit, rename, full messages and diffs work without data fabrication',async()=>{const root=await mkdtemp(path.join(os.tmpdir(),'pindorama-unborn-'));await git(root,'init','-b','main');await git(root,'config','user.name','Test');await git(root,'config','user.email','test@example.invalid');const repo=await GitRepository.open(root);assert.equal((await repo.history()).commits.length,0);await writeFile(path.join(root,'old name.txt'),'alpha\n');await repo.stage(['old name.txt']);await repo.unstage(['old name.txt']);assert.equal((await repo.status()).files[0].untracked,true);await repo.stage(['old name.txt']);let s=await repo.status();await repo.commit({message:'Initial\n\nFull message body',expectedHead:s.head,expectedIndex:s.indexFingerprint});await rename(path.join(root,'old name.txt'),path.join(root,'new name.txt'));await repo.stage((await repo.status()).files.map(f=>f.path));s=await repo.status();assert.equal(s.files[0].oldPath,'old name.txt');await repo.unstage(['new name.txt']);assert.equal(await readFile(path.join(root,'new name.txt'),'utf8'),'alpha\n');const h=await repo.history();assert.ok(h.commits[0].message.includes('Full message body'));const detail=await repo.commitFiles(h.commits[0].sha);assert.equal(detail.files[0].path,'old name.txt');});
test('local API denies cross-origin and unmarked write requests',async()=>{const {root}=await fixture();const port=14317;const app=await createApp({repoPath:root,persist:false,port});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));try{const base=`http://127.0.0.1:${port}`;assert.equal((await fetch(base+'/api/state')).status,403);assert.equal((await fetch(base+'/api/state',{headers:{'X-Pindorama-Client':'local','Origin':'https://evil.invalid'}})).status,403);assert.equal((await fetch(base+'/api/switch',{method:'POST',headers:{'X-Pindorama-Client':'local','Content-Type':'application/json'},body:'{}'})).status,403);const ok=await fetch(base+'/api/state',{headers:{'X-Pindorama-Client':'local'}});assert.equal(ok.status,200);assert.equal((await ok.json()).status.branch,'main');const bad=await fetch(base+'/api/run',{method:'POST',headers:{'X-Pindorama-Client':'local','Content-Type':'application/json','Origin':base},body:JSON.stringify({command:'rm -rf /'})});assert.equal(bad.status,404);}finally{await new Promise(r=>app.server.close(r));}});
test('create branch, preview and merge with conflicts, resolve, finish, push with upstream',async()=>{const {root,parent,repo}=await fixture();const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await assert.rejects(()=>repo.createBranch({name:'bad name'}),/inválido/);await repo.createBranch({name:'feature',checkout:true});assert.equal((await repo.status()).branch,'feature');await writeFile(path.join(root,'README.md'),'feature side\n');await git(root,'commit','-am','feature change');await repo.switchBranch('main');await writeFile(path.join(root,'README.md'),'main side\n');await git(root,'commit','-am','main change');const preview=await repo.mergePreview({branch:'feature'});assert.equal(preview.fastForward,false);assert.deepEqual(preview.conflicts,['README.md']);const r=await repo.merge({branch:'feature'});assert.deepEqual(r.conflicts,['README.md']);let s=await repo.status();assert.ok(s.merging);assert.ok(s.merging.message.includes('feature'));assert.ok((await repo.diff({path:'README.md'})).includes('<<<<<<<'));await assert.rejects(()=>repo.resolve({path:'README.md',side:'mark'}),/marcadores/);await repo.resolve({path:'README.md',side:'theirs'});s=await repo.status();assert.equal(s.conflicted,false);await repo.commit({message:s.merging.message,expectedHead:s.head,expectedIndex:s.indexFingerprint});s=await repo.status();assert.equal(s.merging,null);assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'feature side\n');await repo.push();s=await repo.status();assert.equal(s.upstream,'origin/main');assert.equal(await git(origin,'rev-parse','main'),s.head);await writeFile(path.join(root,'x.txt'),'x\n');await git(root,'add','.');await git(root,'commit','-m','x');await repo.push();assert.equal(await git(origin,'rev-parse','main'),(await repo.status()).head);await repo.createBranch({name:'other'});await writeFile(path.join(root,'README.md'),'o\n');await git(root,'commit','-am','o');await repo.switchBranch('main');await writeFile(path.join(root,'README.md'),'m\n');await git(root,'commit','-am','m');await repo.merge({branch:'other'});await repo.abortMerge();assert.equal((await repo.status()).merging,null);});
test('checkout de remota com local existente troca e adianta em vez de recusar',async()=>{const {root,parent,repo}=await fixture();const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-u','origin','main');const friend=path.join(parent,'friend');await git(parent,'clone',origin,friend);await git(friend,'config','user.name','F');await git(friend,'config','user.email','f@example.invalid');await writeFile(path.join(friend,'f.txt'),'f\n');await git(friend,'add','.');await git(friend,'commit','-m','f');await git(friend,'push');await repo.fetch();await repo.createBranch({name:'outra'});let r=await repo.switchBranch('origin/main');let s=await repo.status();assert.equal(s.branch,'main');assert.equal(s.behind,0);assert.match(r.message,/atualizada com 1 commit/);r=await repo.switchBranch('origin/main');assert.match(r.message,/em dia/);await writeFile(path.join(root,'novo-nao-rastreado.txt'),'x\n');await repo.switchBranch('outra');assert.equal((await repo.status()).branch,'outra');await writeFile(path.join(friend,'g.txt'),'g\n');await git(friend,'add','.');await git(friend,'commit','-m','g');await git(friend,'push');await repo.switchBranch('main');await writeFile(path.join(root,'local.txt'),'l\n');await git(root,'add','local.txt');await git(root,'commit','-m','local');await repo.fetch();await repo.switchBranch('outra');r=await repo.switchBranch('origin/main');assert.equal(r.warning,true);assert.match(r.message,/divergiram/);});
test('merge arrastando para outra branch faz checkout do destino e resolve por conteúdo',async()=>{const {root,repo}=await fixture();await repo.createBranch({name:'feature'});await writeFile(path.join(root,'README.md'),'linha feature\n');await git(root,'commit','-am','feature');await repo.switchBranch('main');await writeFile(path.join(root,'README.md'),'linha main\n');await git(root,'commit','-am','main');await repo.createBranch({name:'terceira'});assert.equal((await repo.status()).branch,'terceira');const p=await repo.mergePreview({branch:'feature',into:'main'});assert.equal(p.into,'main');assert.equal(p.needsCheckout,true);assert.deepEqual(p.conflicts,['README.md']);await assert.rejects(()=>repo.mergePreview({branch:'main',into:'main'}),/já é o destino/);const r=await repo.merge({branch:'feature',into:'main'});assert.equal(r.into,'main');assert.deepEqual(r.conflicts,['README.md']);let s=await repo.status();assert.equal(s.branch,'main');assert.equal(s.merging.source,'feature');await assert.rejects(()=>repo.switchBranch('terceira'),/merge em andamento/);await assert.rejects(()=>repo.resolve({path:'README.md',side:'content',content:'<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> feature\n'}),/marcadores/);await repo.resolve({path:'README.md',side:'content',content:'linha main\nlinha feature\n'});s=await repo.status();assert.equal(s.conflicted,false);await repo.commit({message:s.merging.message,expectedHead:s.head,expectedIndex:s.indexFingerprint});assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'linha main\nlinha feature\n');assert.equal((await repo.status()).merging,null);});
test('descartar guarda no stash, devolve arquivos apagados/modificados, remove novos e pode ser desfeito',async()=>{const {repo,root}=await fixture();await writeFile(path.join(root,'b.txt'),'b\n');await git(root,'add','b.txt');await git(root,'commit','-m','b');
 const {rm}=await import('node:fs/promises');await rm(path.join(root,'README.md'));await writeFile(path.join(root,'b.txt'),'mudou\n');await writeFile(path.join(root,'novo.txt'),'novo\n');await writeFile(path.join(root,'fica.txt'),'fica\n');
 const r=await repo.discard(['README.md','b.txt','novo.txt']);assert.match(r.stash,/^[a-f0-9]{40}$/);
 assert.ok((await readFile(path.join(root,'README.md'),'utf8')).length>0);assert.equal(await readFile(path.join(root,'b.txt'),'utf8'),'b\n');await assert.rejects(()=>readFile(path.join(root,'novo.txt')));
 assert.deepEqual((await repo.files()).map(f=>f.path),['fica.txt']);assert.match(await git(root,'stash','list'),/Briar: descartado/);
 await repo.undoDiscard(r.stash);assert.equal(await readFile(path.join(root,'b.txt'),'utf8'),'mudou\n');assert.equal(await readFile(path.join(root,'novo.txt'),'utf8'),'novo\n');assert.ok(!(await repo.files()).find(f=>f.path==='README.md')||(await repo.files()).find(f=>f.path==='README.md').worktree==='D');assert.equal(await git(root,'stash','list'),'');
 await assert.rejects(()=>repo.discard(['nao-existe.txt']),/mudou/);await assert.rejects(()=>repo.undoDiscard(r.stash),/não está mais/);
 await git(root,'add','b.txt');await repo.discard(['b.txt']);assert.equal(await readFile(path.join(root,'b.txt'),'utf8'),'b\n');assert.ok(!(await repo.files()).some(f=>f.path==='b.txt'));});
test('abas: vários repositórios abertos ao mesmo tempo, cada pedido no seu, lista salva',async()=>{const a=await fixture(),b=await fixture();const dir=await mkdtemp(path.join(os.tmpdir(),'briar-cfg-'));const configPath=path.join(dir,'settings.json');const port=14318;
 const app=await createApp({port,configPath,repoPath:a.root});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
 const base=`http://127.0.0.1:${port}`;const h=repo=>({'X-Pindorama-Client':'local','Content-Type':'application/json','Origin':base,...(repo?{'X-Briar-Repo':encodeURIComponent(repo)}:{})});
 const post=async(route,body,repo)=>{const r=await fetch(base+'/api/'+route,{method:'POST',headers:h(repo),body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 try{
  const ra=await realpath(a.root),rb=await realpath(b.root);
  const opened=await post('workspace/open',{path:b.root});assert.equal(opened.status,200);assert.deepEqual(opened.data.workspace.tabs.map(t=>t.root),[ra,rb]);assert.equal(opened.data.workspace.active,rb);
  await writeFile(path.join(a.root,'so-em-a.txt'),'a\n');
  const sa=await (await fetch(base+'/api/state',{headers:h(ra)})).json(),sb=await (await fetch(base+'/api/state',{headers:h(rb)})).json();
  assert.ok(sa.status.files.some(f=>f.path==='so-em-a.txt'));assert.ok(!sb.status.files.some(f=>f.path==='so-em-a.txt'));
  assert.equal((await post('stage',{paths:['so-em-a.txt']},rb)).status,409);assert.equal((await post('stage',{paths:['so-em-a.txt']},ra)).status,200);
  const saved=JSON.parse(await readFile(configPath,'utf8'));assert.deepEqual(saved.tabs,[ra,rb]);assert.equal(saved.recent[0],rb);
  const closed=await post('workspace/close',{root:rb});assert.deepEqual(closed.data.workspace.tabs.map(t=>t.root),[ra]);assert.equal(closed.data.workspace.active,ra);assert.ok(closed.data.workspace.recent.some(r=>r.root===rb&&!r.open));
  assert.equal((await fetch(base+'/api/state',{headers:h(rb)})).status,404);
 }finally{await new Promise(r=>app.server.close(r));}
 const again=await createApp({port:port+1,configPath});const w=JSON.parse(await readFile(configPath,'utf8'));assert.equal(again.getRepository().root,w.active);});
test('abas: ordem arrastada e nome dado pela pessoa ficam no settings.json e voltam ao reabrir',async()=>{const a=await fixture(),b=await fixture(),c=await fixture();const dir=await mkdtemp(path.join(os.tmpdir(),'briar-cfg-'));const configPath=path.join(dir,'settings.json');const port=14361;
 const app=await createApp({port,configPath,repoPath:a.root});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
 const base=`http://127.0.0.1:${port}`;const h={'X-Pindorama-Client':'local','Content-Type':'application/json','Origin':base};
 const post=async(route,body)=>{const r=await fetch(base+'/api/'+route,{method:'POST',headers:h,body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const [ra,rb,rc]=await Promise.all([a.root,b.root,c.root].map(p=>realpath(p)));
 try{
  await post('workspace/open',{path:b.root});await post('workspace/open',{path:c.root});
  const moved=await post('workspace/reorder',{roots:[rc,ra,rb]});assert.equal(moved.status,200);assert.deepEqual(moved.data.workspace.tabs.map(t=>t.root),[rc,ra,rb]);
  assert.equal(moved.data.workspace.active,rc);
  // Lista que não bate com as abas abertas (faltando, repetida ou com outra pasta) é recusada sem mexer em nada.
  for(const roots of [[ra,rb],[ra,ra,rb],[ra,rb,'/tmp/outra'],'x'])assert.equal((await post('workspace/reorder',{roots})).status,409);
  const named=await post('workspace/rename',{root:rb,label:'  Site \n da   loja  '});assert.equal(named.status,200);
  assert.deepEqual(named.data.workspace.tabs.map(t=>[t.name,t.label]),[[path.basename(rc),''],[path.basename(ra),''],[path.basename(rb),'Site da loja']]);
  assert.equal(named.data.workspace.recent.find(r=>r.root===rb).label,'Site da loja');
  assert.equal((await post('workspace/rename',{root:'/tmp/nao-aberta',label:'x'})).status,404);
  assert.equal((await post('workspace/rename',{root:ra,label:42})).status,400);
  assert.equal((await post('workspace/rename',{root:ra,label:'x'.repeat(80)})).data.workspace.tabs.find(t=>t.root===ra).label.length,60);
  // Nome igual ao da pasta, ou vazio, volta ao nome da pasta.
  assert.equal((await post('workspace/rename',{root:ra,label:path.basename(ra)})).data.workspace.tabs.find(t=>t.root===ra).label,'');
  const saved=JSON.parse(await readFile(configPath,'utf8'));assert.deepEqual(saved.tabs,[rc,ra,rb]);assert.deepEqual(saved.tabLabels,{[rb]:'Site da loja'});
  // Fechar mantém o nome (reabrir a pasta traz de volta); tirar da lista de salvos esquece.
  await post('workspace/close',{root:rb});
  assert.equal((await post('workspace/open',{path:b.root})).data.workspace.tabs.find(t=>t.root===rb).label,'Site da loja');
 }finally{await new Promise(r=>app.server.close(r));}
 const again=await createApp({port:port+1,configPath});await new Promise(r=>again.server.listen(port+1,'127.0.0.1',r));
 try{
  const h2={...h,Origin:`http://127.0.0.1:${port+1}`};
  const ws=await (await fetch(`http://127.0.0.1:${port+1}/api/workspace`,{headers:h2})).json();
  assert.deepEqual(ws.tabs.map(t=>t.root),[rc,ra,rb]);assert.equal(ws.tabs[2].label,'Site da loja');
  await fetch(`http://127.0.0.1:${port+1}/api/workspace/close`,{method:'POST',headers:h2,body:JSON.stringify({root:rb})});
  const forgot=await (await fetch(`http://127.0.0.1:${port+1}/api/workspace/forget`,{method:'POST',headers:h2,body:JSON.stringify({root:rb})})).json();
  assert.equal(forgot.workspace.recent.some(r=>r.root===rb),false);
  assert.equal(JSON.parse(await readFile(configPath,'utf8')).tabLabels,undefined);
 }finally{await new Promise(r=>again.server.close(r));}});
test('tags: cria com push, recusa nome repetido, lastTag, push e apaga local/remoto',async()=>{const {root,parent,repo}=await fixture();const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-u','origin','main');
 const head=await git(root,'rev-parse','HEAD');
 await repo.createTag({name:'v1.0.4',sha:head,push:true});assert.match(await git(origin,'tag'),/v1\.0\.4/);
 await assert.rejects(()=>repo.createTag({name:'v1.0.4',sha:head}),/já existe/);await assert.rejects(()=>repo.createTag({name:'bad name',sha:head}),/inválido/);
 await new Promise(r=>setTimeout(r,1100));await repo.createTag({name:'v1.0.5',sha:head,message:'Versão 1.0.5'});assert.equal((await repo.status()).lastTag,'v1.0.5');assert.equal(await git(root,'cat-file','-t','v1.0.5'),'tag');assert.doesNotMatch(await git(origin,'tag'),/v1\.0\.5/);
 await repo.pushTag('v1.0.5');assert.match(await git(origin,'tag'),/v1\.0\.5/);
 await repo.deleteTag({name:'v1.0.5',remote:true});assert.doesNotMatch(await git(origin,'tag'),/v1\.0\.5/);assert.match(await git(root,'tag'),/v1\.0\.5/);
 await repo.deleteTag({name:'v1.0.4',local:true,remote:true});assert.doesNotMatch(await git(origin,'tag'),/v1\.0\.4/);assert.doesNotMatch(await git(root,'tag'),/v1\.0\.4/);});
test('apagar branch: local, remota, as duas; protege a atual e trabalho que só existe nela',async()=>{const {root,parent,repo}=await fixture();const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-u','origin','main');
 await assert.rejects(()=>repo.deleteBranch({branch:'main'}),/branch atual/);
 await git(root,'branch','juntada');await repo.deleteBranch({branch:'juntada'});assert.equal(await git(root,'branch','--list','juntada'),'');
 await git(root,'switch','-c','feature');await writeFile(path.join(root,'f.txt'),'f\n');await git(root,'add','f.txt');await git(root,'commit','-m','f');await git(root,'push','-u','origin','feature');await git(root,'switch','main');
 await repo.deleteBranch({branch:'feature',scope:'local'});assert.equal(await git(root,'branch','--list','feature'),'');assert.match(await git(origin,'branch'),/feature/);
 await assert.rejects(()=>repo.deleteBranch({branch:'origin/feature',scope:'remote'}),/não estão em nenhuma outra branch/);
 await repo.deleteBranch({branch:'origin/feature',scope:'remote',force:true});assert.doesNotMatch(await git(origin,'branch'),/feature/);assert.equal(await git(root,'branch','-r','--list','origin/feature'),'');
 await git(root,'switch','-c','both');await git(root,'push','-u','origin','both');await git(root,'switch','main');
 await repo.deleteBranch({branch:'both',scope:'both'});assert.equal(await git(root,'branch','-a','--list','*both*'),'');assert.doesNotMatch(await git(origin,'branch'),/both/);});
test('fetch automático: silencioso, respeita o intervalo mínimo, detecta novidades e espera após falha',async()=>{
 const {root,parent,repo}=await fixture();
 assert.deepEqual(await repo.autoFetch(),{skipped:'no-remote'});
 const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-u','origin','main');
 const friend=path.join(parent,'friend');await git(parent,'clone',origin,friend);await git(friend,'config','user.name','F');await git(friend,'config','user.email','f@example.invalid');
 await writeFile(path.join(friend,'f.txt'),'f\n');await git(friend,'add','.');await git(friend,'commit','-m','f');await git(friend,'push');
 let r=await repo.autoFetch({minAge:0});assert.deepEqual(r,{fetched:true,changed:true});
 const s=await repo.status();assert.equal(s.behind,1);assert.ok(s.lastFetch);assert.equal(s.autoFetchError,null);assert.equal(s.audit.length,0);
 assert.deepEqual(await repo.autoFetch({minAge:60000}),{skipped:'recent'});
 assert.deepEqual(await repo.autoFetch({minAge:0}),{fetched:true,changed:false});
 await git(root,'remote','set-url','origin',path.join(parent,'nao-existe.git'));
 r=await repo.autoFetch({minAge:0});assert.ok(r.error);assert.ok((await repo.status()).autoFetchError);
 assert.deepEqual(await repo.autoFetch({minAge:0}),{skipped:'backoff'});
 await git(root,'remote','set-url','origin',origin);await repo.fetch();assert.equal((await repo.status()).autoFetchError,null);
});
test('stash: guardar o WIP, listar, ver arquivos, aplicar, pop com e sem conflito, apagar e virar branch',async()=>{
 const {root,repo}=await fixture();
 await assert.rejects(()=>repo.stashPush({}),/Não há alterações/);
 await writeFile(path.join(root,'README.md'),'mudado\n');await writeFile(path.join(root,'novo.txt'),'novo\n');await git(root,'add','README.md');
 await repo.stashPush({message:'meu stash'});
 let s=await repo.status();assert.equal(s.files.length,0);assert.equal(s.stashes.length,1);
 const [st]=s.stashes;assert.equal(st.message,'meu stash');assert.equal(st.branch,'main');assert.equal(st.untracked,true);
 const {files}=await repo.stashFiles(st.sha);assert.deepEqual(files.map(f=>[f.path,f.untracked]).sort(),[['README.md',false],['novo.txt',true]]);
 assert.match(await repo.diff({path:'novo.txt',sha:st.sha,stash:true}),/\+novo/);
 let r=await repo.stashApply({sha:st.sha});assert.deepEqual(r.conflicts,[]);
 s=await repo.status();assert.equal(s.stashes.length,1);assert.ok(s.files.find(f=>f.path==='README.md').staged,'Staged volta como Staged');
 await assert.rejects(()=>repo.stashApply({sha:'0'.repeat(40)}),/não existe mais/);
 await git(root,'add','-A');await git(root,'commit','-m','outra coisa');await writeFile(path.join(root,'README.md'),'conflitante\n');await git(root,'commit','-am','conflito');
 await git(root,'rm','-q','novo.txt');await git(root,'commit','-qm','sem novo');
 r=await repo.stashApply({sha:st.sha,pop:true});assert.deepEqual(r.conflicts,['README.md']);
 s=await repo.status();assert.equal(s.stashes.length,1,'com conflito o pop mantém o stash');
 await assert.rejects(()=>repo.stashApply({sha:st.sha}),/Resolva os conflitos/);
 await repo.resolve({path:'README.md',side:'theirs'});assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'mudado\n');
 await git(root,'reset','--hard');await git(root,'clean','-fd');
 await writeFile(path.join(root,'outro.txt'),'x\n');await repo.stashPush({message:'para branch'});
 s=await repo.status();assert.equal(s.stashes.length,2);assert.equal(s.stashes[0].message,'para branch');
 await repo.stashBranch({sha:s.stashes[0].sha,name:'do-stash'});
 s=await repo.status();assert.equal(s.branch,'do-stash');assert.equal(s.stashes.length,1);assert.ok(s.files.some(f=>f.path==='outro.txt'));
 await git(root,'add','-A');await git(root,'commit','-m','c');
 const dropped=s.stashes[0];await repo.stashDrop({sha:dropped.sha});assert.equal((await repo.status()).stashes.length,0);
 await repo.stashRestore({sha:dropped.sha,message:dropped.message});s=await repo.status();assert.equal(s.stashes[0].sha,dropped.sha);await repo.stashDrop({sha:dropped.sha});
 await writeFile(path.join(root,'z.txt'),'z\n');await assert.rejects(()=>repo.stashPush({untracked:false}),/arquivos novos/);
 await writeFile(path.join(root,'README.md'),'y\n');await repo.stashPush({});s=await repo.status();assert.equal(s.stashes.length,1);
 r=await repo.stashApply({sha:s.stashes[0].sha,pop:true});assert.deepEqual(r.conflicts,[]);assert.equal((await repo.status()).stashes.length,0);
});
test('fast-forward: avança branch atrasada sem checkout, com WIP, e recusa quando divergiu',async()=>{
 const {root,parent,repo}=await fixture();
 await git(root,'branch','atrasada');await git(root,'switch','-q','-c','feature');
 for(const n of ['1','2']){await writeFile(path.join(root,`f${n}.txt`),n+'\n');await git(root,'add','.');await git(root,'commit','-qm','c'+n);}
 await writeFile(path.join(root,'README.md'),'wip\n'); // WIP não impede: nada muda nos arquivos
 let p=await repo.mergePreview({branch:'feature',into:'atrasada'});assert.equal(p.inPlace,true);assert.equal(p.fastForward,true);assert.equal(p.needsCheckout,true);assert.equal(p.incoming,2);
 await assert.rejects(()=>repo.merge({branch:'feature',into:'atrasada'}),/alterações locais/); // merge de verdade precisa de checkout e WIP limpo
 let r=await repo.merge({branch:'feature',into:'atrasada',mode:'ff'});assert.equal(r.fastForward,true);assert.match(r.message,/avançou 2 commits/);
 let s=await repo.status();assert.equal(s.branch,'feature');assert.equal(s.branches.find(b=>b.name==='atrasada').sha,s.head);assert.ok(s.files.some(f=>f.path==='README.md'));
 // branch atual atrás de outra na mesma linha: --ff-only mesmo com WIP
 await git(root,'switch','-q','main');await repo.merge({branch:'feature',mode:'ff'});s=await repo.status();assert.equal(s.head,s.branches.find(b=>b.name==='feature').sha);assert.ok(s.files.some(f=>f.path==='README.md'));
 // menu: local atrás do upstream
 const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','-q','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-q','-u','origin','main');
 await git(root,'push','-q','-u','origin','feature');await git(root,'switch','-q','feature');await git(root,'stash','-q');
 await writeFile(path.join(root,'f3.txt'),'3\n');await git(root,'add','.');await git(root,'commit','-qm','c3');await git(root,'push','-q');await git(root,'switch','-q','main');
 s=await repo.status();assert.equal(s.branches.find(b=>b.name==='main').behind,0);
 await git(root,'branch','-f','atrasada','HEAD~1');await git(root,'branch','-q','--set-upstream-to=origin/feature','atrasada');
 s=await repo.status();const at=s.branches.find(b=>b.name==='atrasada');assert.equal(at.upstream,'origin/feature');assert.ok(at.behind>0);assert.equal(at.ahead,0);
 r=await repo.fastForward({branch:'atrasada',to:'origin/feature'});assert.match(r.message,/avançou/);
 s=await repo.status();assert.equal(s.branches.find(b=>b.name==='atrasada').behind,0);assert.equal(s.branch,'main');
 // divergiu: recusa
 await writeFile(path.join(root,'m.txt'),'m\n');await git(root,'add','m.txt');await git(root,'commit','-qm','só main');
 await assert.rejects(()=>repo.fastForward({branch:'main',to:'feature'}),/divergiram/);
 p=await repo.mergePreview({branch:'main',into:'feature'});assert.ok(!p.inPlace);assert.equal(p.fastForward,false);
 await assert.rejects(()=>repo.merge({branch:'main',into:'feature',mode:'ff'}),/divergiram/);
});
test('merge sempre cria commit de merge; fast-forward só quando escolhido',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-q','-c','feature');await writeFile(path.join(root,'f.txt'),'f\n');await git(root,'add','.');await git(root,'commit','-qm','f');
 await git(root,'switch','-q','main');const before=await git(root,'rev-parse','HEAD'),tip=await git(root,'rev-parse','feature');
 const p=await repo.mergePreview({branch:'feature'});assert.equal(p.fastForward,true);assert.equal(p.incoming,1);
 // merge: commit novo com dois pais, mesmo dando para só avançar
 const r=await repo.merge({branch:'feature'});assert.ok(!r.fastForward);
 const head=await git(root,'rev-parse','HEAD');assert.notEqual(head,tip);assert.equal(await git(root,'rev-parse','HEAD^1'),before);assert.equal(await git(root,'rev-parse','HEAD^2'),tip);
 // fast-forward: main volta e só avança até feature
 await git(root,'reset','-q','--hard',before);
 const f=await repo.merge({branch:'feature',mode:'ff'});assert.equal(f.fastForward,true);assert.equal(await git(root,'rev-parse','HEAD'),tip);
});
test('clonar: valida a URL, mostra o andamento e abre o clone numa aba nova',async()=>{
 const {parseCloneUrl,repoName}=await import('../server/clone.mjs');
 for(const bad of ['','ext::sh -c touch NUNCA','fd::3','-uploadpack=touch NUNCA','github.com:dono/projeto','http://sem-caminho','https://github.com/a b'])assert.throws(()=>parseCloneUrl(bad));
 assert.equal(parseCloneUrl(' git@github.com:dono/projeto.git '),'git@github.com:dono/projeto.git');
 assert.equal(repoName('https://github.com/dono/projeto-x.git/'),'projeto-x');assert.equal(repoName('git@github.com:dono/outro.git'),'outro');
 const {root,parent}=await fixture();const origin=path.join(parent,'origem.git');await git(parent,'clone','-q','--bare',root,origin);
 const dest=await mkdtemp(path.join(os.tmpdir(),'briar-clone-'));const port=14319;
 const app=await createApp({port,persist:false});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
 const base=`http://127.0.0.1:${port}`;const headers={'X-Pindorama-Client':'local','Content-Type':'application/json','Origin':base};
 const post=async(route,body)=>{const r=await fetch(base+'/api/'+route,{method:'POST',headers,body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const get=async route=>(await fetch(base+'/api/'+route,{headers})).json();
 try{
  assert.equal((await post('clone/start',{url:'ext::sh -c "touch NUNCA"',parent:dest})).status,400);
  assert.equal((await post('clone/start',{url:origin,parent:path.join(dest,'nao-existe')})).status,400);
  assert.equal((await post('clone/start',{url:origin,parent:dest,name:'../fora'})).status,400);
  const started=await post('clone/start',{url:origin,parent:dest});assert.equal(started.status,200);assert.equal(started.data.dest,path.join(dest,'origem'));
  let job=started.data;for(let i=0;i<100&&job.running;i++){await new Promise(r=>setTimeout(r,100));job=await get('clone?id='+job.id);}
  assert.equal(job.error,null);assert.equal(job.done,true);
  const cloned=await realpath(path.join(dest,'origem'));assert.equal(job.root,cloned);
  assert.equal(await readFile(path.join(cloned,'README.md'),'utf8'),'initial\n');
  const ws=await get('workspace');assert.equal(ws.active,cloned);assert.ok(ws.tabs.some(t=>t.root===cloned));assert.equal(ws.cloneDir,dest);
  const again=await post('clone/start',{url:origin,parent:dest});assert.equal(again.status,409);assert.match(again.data.error,/Já existe/);
  const other=await post('clone/start',{url:origin,parent:dest,name:'outro-nome'});assert.equal(other.status,200);
  job=other.data;for(let i=0;i<100&&job.running;i++){await new Promise(r=>setTimeout(r,100));job=await get('clone?id='+job.id);}
  assert.equal(job.done,true);
  const missing=await post('clone/start',{url:path.join(parent,'nao-e-repo'),parent:dest,name:'falha'});
  job=missing.data;for(let i=0;i<100&&job.running;i++){await new Promise(r=>setTimeout(r,100));job=await get('clone?id='+job.id);}
  assert.equal(job.done,false);assert.match(job.error,/não encontrado|falhou/);
 }finally{await new Promise(r=>app.server.close(r));}
});
test('status traz linhas somadas e removidas de cada arquivo do WIP, preparado ou não',async()=>{const {repo,root}=await fixture();
 await writeFile(path.join(root,'README.md'),'initial\nmais\nlinhas\n');await git(root,'add','README.md');await writeFile(path.join(root,'README.md'),'initial\nmais\nlinhas\nfim\n');
 await writeFile(path.join(root,'b.txt'),'x\n');await git(root,'add','b.txt');await writeFile(path.join(root,'novo.txt'),'n\n');
 const s=await repo.status();const f=p=>s.files.find(x=>x.path===p);
 assert.equal(f('README.md').additions,3);assert.equal(f('README.md').deletions,0);assert.equal(f('b.txt').additions,1);assert.equal(f('novo.txt').additions,undefined);
 const unborn=await mkdtemp(path.join(os.tmpdir(),'briar-unborn-'));await git(unborn,'init','-b','main');await writeFile(path.join(unborn,'a.txt'),'a\nb\n');await git(unborn,'add','a.txt');
 const u=await (await GitRepository.open(unborn)).status();assert.equal(u.files[0].additions,2);});
test('voltar a branch local para a origem: aviso, reset, proteção e desfazer',async()=>{
 const {root,parent,repo}=await fixture();const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-u','origin','main');
 const friend=path.join(parent,'friend');await git(parent,'clone',origin,friend);await git(friend,'config','user.name','F');await git(friend,'config','user.email','f@example.invalid');
 // Sem commits locais a mais: nada a avisar.
 let p=await repo.resetPreview({to:'origin/main'});assert.equal(p.branch,'main');assert.equal(p.ahead,0);
 await writeFile(path.join(root,'local1.txt'),'1\n');await git(root,'add','.');await git(root,'commit','-m','local um');
 await writeFile(path.join(root,'local2.txt'),'2\n');await git(root,'add','.');await git(root,'commit','-m','local dois');
 await writeFile(path.join(friend,'f.txt'),'f\n');await git(friend,'add','.');await git(friend,'commit','-m','remoto');await git(friend,'push');await repo.fetch();
 const before=(await repo.status()).head;const remote=await git(root,'rev-parse','origin/main');
 p=await repo.resetPreview({to:'origin/main'});
 assert.equal(p.ahead,2);assert.equal(p.behind,1);assert.equal(p.current,true);assert.equal(p.dirty,false);assert.equal(p.sha,before);
 assert.deepEqual(p.commits.map(c=>c.subject),['local dois','local um']);
 await assert.rejects(()=>repo.resetPreview({to:'origin/nada'}),/não encontrada/);
 // WIP rastreado bloqueia; a local mudou depois do aviso também.
 await writeFile(path.join(root,'README.md'),'sujo\n');assert.equal((await repo.resetPreview({to:'origin/main'})).dirty,true);
 await assert.rejects(()=>repo.resetToRemote({branch:'main',to:'origin/main',expected:before}),/alterações não commitadas/);
 await git(root,'checkout','--','README.md');
 await assert.rejects(()=>repo.resetToRemote({branch:'main',to:'origin/main',expected:'0'.repeat(40)}),/mudou depois do aviso/);
 await assert.rejects(()=>repo.resetToRemote({branch:'outra',to:'origin/main'}),/inválida/);
 // Arquivo não rastreado no caminho de um arquivo da origem: o Git recusa em vez de apagar.
 await writeFile(path.join(root,'f.txt'),'meu\n');
 await assert.rejects(()=>repo.resetToRemote({branch:'main',to:'origin/main',expected:before}));
 assert.equal((await repo.status()).head,before);assert.equal(await readFile(path.join(root,'f.txt'),'utf8'),'meu\n');
 await git(root,'clean','-fq','--','f.txt');
 await writeFile(path.join(root,'solto.txt'),'fica\n');
 const r=await repo.resetToRemote({branch:'main',to:'origin/main',expected:before});
 assert.match(r.message,/2 commits locais/);assert.deepEqual(r.reset,{branch:'main',from:before,to:remote});
 let s=await repo.status();assert.equal(s.head,remote);assert.equal(s.ahead,0);assert.equal(s.behind,0);
 assert.equal(await readFile(path.join(root,'solto.txt'),'utf8'),'fica\n');assert.equal(await readFile(path.join(root,'f.txt'),'utf8'),'f\n');
 // Desfazer devolve os commits locais.
 await repo.undoReset(r.reset);s=await repo.status();assert.equal(s.head,before);assert.equal(s.ahead,2);
 await assert.rejects(()=>repo.undoReset(r.reset),/mudou depois do reset/);
 // Estando em outra branch: troca para a local e reseta; desfazer fora dela só move o ponteiro.
 await repo.createBranch({name:'outra'});
 const r2=await repo.resetToRemote({branch:'main',to:'origin/main',expected:before});
 s=await repo.status();assert.equal(s.branch,'main');assert.equal(s.head,remote);
 await repo.switchBranch('outra');await repo.undoReset(r2.reset);assert.equal(await git(root,'rev-parse','main'),before);assert.equal((await repo.status()).branch,'outra');
});
test('worktrees: aparecem no status e convertem em branch, com ou sem apagar a pasta',async()=>{const {root,parent,repo}=await fixture();
 const feat=path.join(parent,'wt-feat'),det=path.join(parent,'wt-det'),solta=path.join(parent,'wt-solta');
 await git(root,'worktree','add','-b','feat',feat);await git(root,'worktree','add','--detach',det,'HEAD');await git(root,'worktree','add','--detach',solta,'HEAD');
 await writeFile(path.join(det,'novo.txt'),'novo\n');await git(det,'add','novo.txt');await git(det,'-c','user.name=T','-c','user.email=t@example.invalid','commit','-m','trabalho na worktree');
 const tip=await git(det,'rev-parse','HEAD');await writeFile(path.join(det,'rascunho.txt'),'sem commit\n');
 const s=await repo.status();const byPath=new Map(s.worktrees.map(w=>[w.path,w]));
 assert.equal(s.worktrees.length,4);assert.ok(s.worktrees[0].main&&s.worktrees[0].current);
 const rf=await realpath(feat),rd=await realpath(det),rs=await realpath(solta);
 assert.equal([...byPath.values()].find(w=>w.branch==='feat')?.head,s.head);
 const wd=s.worktrees.find(w=>w.head===tip);assert.ok(wd&&wd.detached&&!wd.branch&&!wd.main&&!wd.current);
 // O commit feito só na worktree destacada já entra no grafo (git log --all olha o HEAD de todas as worktrees).
 assert.ok((await repo.history()).commits.some(c=>c.sha===tip));
 const p=await repo.worktreePreview({path:wd.path});assert.equal(p.files,1);assert.equal(p.suggested,'wt-det');
 await assert.rejects(()=>repo.convertWorktree({path:s.worktrees[0].path,name:'x'}),/principal/);
 await assert.rejects(()=>repo.convertWorktree({path:'/nao/existe',name:'x'}),/não encontrada/);
 await assert.rejects(()=>repo.convertWorktree({path:wd.path,name:'feat'}),/já existe/);
 const wf=s.worktrees.find(w=>w.branch==='feat');await assert.rejects(()=>repo.convertWorktree({path:wf.path,remove:false}),/já está na branch/);
 // Destacada + apagar: cria a branch na ponta, guarda o que não foi commitado num stash e apaga a pasta.
 const r=await repo.convertWorktree({path:wd.path,name:'da-worktree'});assert.match(r.message,/da-worktree criada e worktree apagada/);assert.equal(r.stashed,true);
 assert.equal(await git(root,'rev-parse','da-worktree'),tip);assert.match(await git(root,'stash','list'),/Briar: worktree wt-det/);
 await assert.rejects(()=>readFile(path.join(rd,'novo.txt')));
 // Destacada sem apagar: a worktree continua, agora na branch nova.
 const ws=(await repo.worktrees()).find(w=>w.path.endsWith('wt-solta'));await repo.convertWorktree({path:ws.path,name:'solta',remove:false});
 assert.equal(await git(rs,'branch','--show-current'),'solta');
 // Já numa branch: apagar a worktree libera a branch para checkout no repositório principal.
 await repo.convertWorktree({path:wf.path});assert.ok(!(await repo.worktrees()).some(w=>w.path===wf.path));await repo.switchBranch('feat');assert.equal(await git(root,'branch','--show-current'),'feat');
 assert.ok(rf);});
test('worktrees: aba de worktree sabe o principal, pasta apagada à mão é detectada e limpa',async()=>{const {root,parent,repo}=await fixture();const {rm}=await import('node:fs/promises');
 const a=path.join(parent,'fora','wt-a'),b=path.join(parent,'fora','wt-b'),c=path.join(parent,'fora','wt-c');
 for(const [p,br] of [[a,'a'],[b,'b'],[c,'c']])await git(root,'worktree','add','-b',br,p);
 assert.equal(repo.mainRoot,null);const wa=await GitRepository.open(a);assert.equal(wa.mainRoot,await realpath(root));
 // A worktree aberta numa aba também vê as outras e o principal.
 const fromA=await wa.worktrees();assert.equal(fromA.length,4);assert.ok(fromA.find(w=>w.current).path.endsWith('wt-a'));assert.equal(fromA.find(w=>w.main).path,await realpath(root));
 await rm(b,{recursive:true,force:true});await rm(c,{recursive:true,force:true});
 const gone=(await repo.worktrees()).filter(w=>w.prunable);assert.equal(gone.length,2);
 const alive=(await repo.worktrees()).find(w=>w.branch==='a');await assert.rejects(()=>repo.pruneWorktrees({path:alive.path}),/ainda existe/);
 const r1=await repo.pruneWorktrees({path:gone.find(w=>w.branch==='b').path});assert.match(r1.message,/b está livre/);
 const r2=await repo.pruneWorktrees();assert.match(r2.message,/Registro da worktree removido/);
 assert.deepEqual((await repo.worktrees()).map(w=>w.branch),['main','a']);await assert.rejects(()=>repo.pruneWorktrees(),/Nenhuma worktree/);
 await repo.switchBranch('c');assert.equal(await git(root,'branch','--show-current'),'c');});
test('worktrees: nome da aba de uma worktree ligada é "principal · pasta"',async()=>{const {root,parent}=await fixture();const wt=path.join(parent,'feat-wt');await git(root,'worktree','add','-b','feat',wt);
 const port=14331;const dir=await mkdtemp(path.join(os.tmpdir(),'briar-cfg-'));const app=await createApp({port,configPath:path.join(dir,'s.json'),repoPath:wt});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
 try{const base=`http://127.0.0.1:${port}`;const ws=await (await fetch(base+'/api/workspace',{headers:{'X-Pindorama-Client':'local',Origin:base}})).json();assert.equal(ws.tabs[0].name,'work · feat-wt');}
 finally{await new Promise(r=>app.server.close(r));app.close?.();}});
test('WIP automático: checkout guarda o WIP num stash ligado à branch e devolve ao voltar',async()=>{
 const {root,repo}=await fixture();await git(root,'branch','feature');
 await writeFile(path.join(root,'README.md'),'wip main\n');await writeFile(path.join(root,'novo.txt'),'novo\n');
 await assert.rejects(()=>repo.switchBranch('feature'),/alterações locais/); // sem a opção, continua recusando
 let r=await repo.switchBranch('feature',{autoStash:true});
 assert.equal(await git(root,'branch','--show-current'),'feature');assert.equal(r.stashed.branch,'main');assert.equal(r.restored,null);
 let s=await repo.status();assert.equal(s.files.length,0);assert.equal(s.stashes.length,1);assert.equal(s.stashes[0].auto,true);assert.equal(s.stashes[0].branch,'main');
 // WIP em feature também fica guardado nela; voltando para main, o de main volta (com o arquivo novo)
 await writeFile(path.join(root,'README.md'),'wip feature\n');
 r=await repo.switchBranch('main',{autoStash:true});
 assert.equal(r.stashed.branch,'feature');assert.equal(r.restored.kept,false);
 assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'wip main\n');assert.equal(await readFile(path.join(root,'novo.txt'),'utf8'),'novo\n');
 s=await repo.status();assert.deepEqual(s.stashes.map(x=>[x.branch,x.auto]),[['feature',true]]);
 // stash feito à mão não volta sozinho
 await repo.stashPush({message:'manual'});await repo.switchBranch('feature',{autoStash:true});
 assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'wip feature\n');
 s=await repo.status();assert.deepEqual(s.stashes.map(x=>x.message),['manual']);
});
test('WIP automático no merge: stash, merge e o WIP volta; com conflito, volta ao concluir',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-q','-c','feature');await writeFile(path.join(root,'f.txt'),'f\n');await git(root,'add','.');await git(root,'commit','-qm','f');await git(root,'switch','-q','main');
 await writeFile(path.join(root,'README.md'),'wip\n');
 await assert.rejects(()=>repo.merge({branch:'feature'}),/alterações locais/);
 let r=await repo.merge({branch:'feature',autoStash:true});
 assert.deepEqual(r.conflicts,[]);assert.equal(r.restored.kept,false);assert.equal(r.stashed,null);
 assert.equal(await git(root,'rev-parse','HEAD^2'),await git(root,'rev-parse','feature'));
 assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'wip\n');assert.equal((await repo.status()).stashes.length,0);
 // merge com conflito: o WIP espera guardado e volta quando o merge é concluído
 await git(root,'checkout','--','README.md');
 await git(root,'switch','-q','feature');await writeFile(path.join(root,'f.txt'),'lado feature\n');await git(root,'commit','-qam','f2');
 await git(root,'switch','-q','main');await writeFile(path.join(root,'f.txt'),'lado main\n');await git(root,'commit','-qam','m2');
 await writeFile(path.join(root,'outro.txt'),'novo\n');await writeFile(path.join(root,'README.md'),'wip 2\n');
 r=await repo.merge({branch:'feature',autoStash:true});
 assert.deepEqual(r.conflicts,['f.txt']);assert.ok(r.waiting);
 let s=await repo.status();assert.equal(s.stashes.length,1);
 await writeFile(path.join(root,'f.txt'),'junto\n');await git(root,'add','f.txt');s=await repo.status();
 await repo.commit({message:'merge',expectedHead:s.head,expectedIndex:s.indexFingerprint});
 assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'wip 2\n');assert.equal(await readFile(path.join(root,'outro.txt'),'utf8'),'novo\n');
 assert.equal((await repo.status()).stashes.length,0);
 // abortar o merge também devolve o WIP
 await git(root,'reset','-q','--hard','HEAD^');await writeFile(path.join(root,'README.md'),'wip 3\n');
 r=await repo.merge({branch:'feature',autoStash:true});assert.deepEqual(r.conflicts,['f.txt']);
 await repo.abortMerge();assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'wip 3\n');assert.equal((await repo.status()).stashes.length,0);
});
test('WIP automático no merge em outra branch: o WIP fica guardado na branch de origem',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-q','-c','feature');await writeFile(path.join(root,'f.txt'),'f\n');await git(root,'add','.');await git(root,'commit','-qm','f');
 await writeFile(path.join(root,'README.md'),'wip feature\n');
 const r=await repo.merge({branch:'feature',into:'main',autoStash:true});
 assert.equal(await git(root,'branch','--show-current'),'main');assert.equal(r.stashed.branch,'feature');
 assert.equal((await repo.status()).files.length,0);
 await repo.switchBranch('feature',{autoStash:true});assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'wip feature\n');
});
test('WIP automático em cherry-pick, revert, rebase, pull e checkout de commit',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-q','-c','feature');await writeFile(path.join(root,'f.txt'),'f\n');await git(root,'add','.');await git(root,'commit','-qm','f');
 const pick=await git(root,'rev-parse','HEAD');await git(root,'switch','-q','main');
 const wip=async v=>{await writeFile(path.join(root,'README.md'),v);};const readme=()=>readFile(path.join(root,'README.md'),'utf8');
 await wip('wip 1\n');
 await assert.rejects(()=>repo.cherryPick({sha:pick}),/alterações locais/);
 let r=await repo.cherryPick({sha:pick,autoStash:true});assert.equal(r.restored.kept,false);assert.equal(await readme(),'wip 1\n');assert.equal((await repo.status()).stashes.length,0);
 // desfazer (reset hard) com o WIP no lugar também guarda e devolve o WIP
 const from=r.undo.from;await repo.undoMove({...r.undo,autoStash:true});assert.equal(await readme(),'wip 1\n');assert.equal(await git(root,'rev-parse','HEAD'),from);
 await repo.cherryPick({sha:pick,autoStash:true});
 r=await repo.revert({sha:await git(root,'rev-parse','HEAD'),autoStash:true});assert.equal(r.restored.kept,false);assert.equal(await readme(),'wip 1\n');
 // rebase com conflito: o WIP espera e volta ao abortar; sem conflito volta logo
 await git(root,'stash','-q');await git(root,'switch','-q','feature');await writeFile(path.join(root,'g.txt'),'feature\n');await git(root,'add','.');await git(root,'commit','-qm','g');
 await git(root,'switch','-q','main');await writeFile(path.join(root,'g.txt'),'main\n');await git(root,'add','.');await git(root,'commit','-qm','g main');await git(root,'stash','pop','-q');
 r=await repo.rebase({onto:'feature',autoStash:true});assert.ok(r.conflicts.length);assert.ok(r.waiting);
 let s=await repo.status();assert.equal(s.waitingStash,r.waiting.sha);
 await repo.abortMerge();assert.equal(await readme(),'wip 1\n');s=await repo.status();assert.equal(s.stashes.length,0);assert.equal(s.waitingStash,null);
 await git(root,'reset','-q','--keep','HEAD^');
 r=await repo.rebase({onto:'feature',autoStash:true});assert.deepEqual(r.conflicts,[]);assert.equal(await readme(),'wip 1\n');
 // checkout de commit: o WIP fica guardado na branch e volta ao fazer checkout dela
 r=await repo.checkoutCommit({sha:pick,autoStash:true});assert.equal(r.stashed.branch,'main');assert.equal((await repo.status()).files.length,0);
 await repo.switchBranch('main',{autoStash:true});assert.equal(await readme(),'wip 1\n');
});
test('WIP automático no pull',async()=>{
 const {root,parent,repo}=await fixture();const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');
 await git(root,'remote','add','origin',origin);await git(root,'push','-qu','origin','main');
 const other=path.join(parent,'other');await exec('git',['clone','-q',origin,other]);await git(other,'config','user.name','O');await git(other,'config','user.email','o@example.invalid');
 await writeFile(path.join(other,'r.txt'),'remoto\n');await git(other,'add','.');await git(other,'commit','-qm','r');await git(other,'push','-q');
 await writeFile(path.join(root,'README.md'),'wip\n');
 await assert.rejects(()=>repo.pull({}),/alterações/);
 const r=await repo.pull({autoStash:true});assert.equal(r.restored.kept,false);
 assert.equal(await readFile(path.join(root,'r.txt'),'utf8'),'remoto\n');assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'wip\n');
});

test('worktrees: checkout na mesma aba troca a pasta no lugar, e vai para a aba se ela já estiver aberta',async()=>{const a=await fixture(),b=await fixture();
 const wt=path.join(a.parent,'feat-wt');await git(a.root,'worktree','add','-b','feat',wt);
 const port=14337,configPath=path.join(await mkdtemp(path.join(os.tmpdir(),'briar-cfg-')),'s.json');const app=await createApp({port,configPath,repoPath:a.root});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
 const base=`http://127.0.0.1:${port}`;const post=async(route,body)=>(await (await fetch(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Pindorama-Client':'local',Origin:base},body:JSON.stringify(body)})).json()).workspace;
 try{const ra=await realpath(a.root),rb=await realpath(b.root),rw=await realpath(wt);await post('workspace/open',{path:rb});
  const go=await post('workspace/open',{path:wt,replace:ra});assert.deepEqual(go.tabs.map(t=>t.root),[rw,rb]);assert.equal(go.active,rw);
  assert.deepEqual(JSON.parse(await readFile(configPath,'utf8')).tabs,[rw,rb]);
  const back=await post('workspace/open',{path:ra,replace:rw});assert.deepEqual(back.tabs.map(t=>t.root),[ra,rb]);assert.equal(back.active,ra);
  // Já aberta em outra aba: nenhuma aba some.
  await post('workspace/open',{path:wt});const jump=await post('workspace/open',{path:wt,replace:ra});assert.deepEqual(jump.tabs.map(t=>t.root),[ra,rb,rw]);assert.equal(jump.active,rw);
 }finally{await new Promise(r=>app.server.close(r));}});
