import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,realpath,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {GitRepository} from '../server/git.mjs';
import {Runner,cleanRunSettings,fillVars,localUrls,plainText,shellEnv,suggestCommands} from '../server/runner.mjs';
import {createApp} from '../server/index.mjs';
const exec=promisify(execFile);
Object.assign(process.env,{GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.autocrlf',GIT_CONFIG_VALUE_0:'false'});
const git=async(p,...args)=>(await exec('git',['-C',p,...args],{encoding:'utf8'})).stdout.trim();
const env=async()=>({...process.env});
const node=(file,...args)=>['node',file,...args].join(' ');
async function fixture(){
 const parent=await realpath(await mkdtemp(path.join(os.tmpdir(),'briar-run-'))),root=path.join(parent,'work');
 await exec('git',['init','-b','main',root]);await git(root,'config','user.name','T');await git(root,'config','user.email','t@example.invalid');
 await writeFile(path.join(root,'where.mjs'),"console.log('em '+process.cwd());\n");
 // Pai que abre um filho servindo numa porta livre, como npm → vite.
 await writeFile(path.join(root,'child.mjs'),"import http from 'node:http';const s=http.createServer((q,r)=>r.end('ok'));s.listen(0,'127.0.0.1',()=>console.log('\\x1b[32mLocal:\\x1b[0m http://127.0.0.1:'+s.address().port+'/'));\n");
 await writeFile(path.join(root,'server.mjs'),"import {spawn} from 'node:child_process';spawn(process.execPath,['child.mjs'],{stdio:'inherit'});setInterval(()=>{},1000);\n");
 await git(root,'add','.');await git(root,'commit','-m','a');
 return {parent,root,repo:await GitRepository.open(root)};
}
async function until(fn,ms=15000){const end=Date.now()+ms;for(;;){const v=await fn();if(v)return v;if(Date.now()>end)throw new Error('tempo esgotado');await new Promise(r=>setTimeout(r,40));}}
const answers=url=>fetch(url).then(r=>r.ok,()=>false);

test('comandos salvos: limpa, dá id e recusa o que não serve',()=>{
 const s=cleanRunSettings({commands:[{command:' npm run dev ',name:'Dev'},{command:''},{id:'abc',command:'make'},{id:'abc',command:'ls'},{command:'a\nb'}],onCheckout:'sim'});
 assert.deepEqual(s.commands.map(c=>[c.name,c.command]),[['Dev','npm run dev'],['','make'],['','ls']]);
 assert.equal(new Set(s.commands.map(c=>c.id)).size,3);assert.equal(s.commands[1].id,'abc');assert.equal(s.onCheckout,false);
 assert.deepEqual(cleanRunSettings(null),{commands:[],vars:[],onCheckout:false});
 assert.throws(()=>cleanRunSettings({commands:[{command:'a\nb'}]},{strict:true}),/uma linha só/);
 assert.throws(()=>cleanRunSettings({commands:Array.from({length:13},()=>({command:'x'}))},{strict:true}),/no máximo 12/);
});
test('saída: sem cores, com pedaços cortados no meio, e só endereços locais completos',()=>{
 assert.deepEqual(plainText('\x1b[1mok\x1b[0m\r\nfim\x1b[3'),['ok\nfim','\x1b[3']);
 assert.deepEqual(plainText('10%\r20%\r'),['10%\n20%','\r']);
 assert.deepEqual(localUrls('Local: http://localhost:5173/ e http://0.0.0.0:80, veja https://example.com/ http://localhost:51'),['http://localhost:5173/','http://localhost:80']);
});
test('sugestões: scripts do package.json com o gerenciador do projeto',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'briar-sug-'));assert.deepEqual(await suggestCommands(dir),[]);
 await writeFile(path.join(dir,'package.json'),JSON.stringify({scripts:{lint:'x',build:'x',dev:'x',prepare:'x','ruim; rm':'x'}}));await writeFile(path.join(dir,'yarn.lock'),'');
 assert.deepEqual(await suggestCommands(dir),['yarn run dev','yarn run build','yarn run lint']);
 const jogo=await mkdtemp(path.join(os.tmpdir(),'briar-sug-'));await writeFile(path.join(jogo,'project.godot'),'');
 assert.deepEqual(await suggestCommands(jogo),['godot --path .']);
});
test('ambiente: sem as variáveis do GitBriar e com PATH',async()=>{
 const got=await shellEnv({...process.env,BRIAR_REPO:'/x',ELECTRON_RUN_AS_NODE:'1'});
 assert.equal(got.BRIAR_REPO,undefined);assert.equal(got.ELECTRON_RUN_AS_NODE,undefined);assert.ok(got.PATH||got.Path);
});
test('roda na pasta da aba e na da worktree, com os mesmos comandos nas duas',async()=>{
 const {root,parent,repo}=await fixture();const wt=path.join(parent,'wt');await git(root,'worktree','add','-b','feat',wt);
 const runner=new Runner({env});const {commands:[cmd]}=await runner.configure(repo,{commands:[{command:node('where.mjs')}]});
 const here=await runner.start(repo,{command:cmd.id});
 const tree=(await repo.worktrees()).find(w=>w.branch==='feat');
 const there=await runner.start(repo,{command:cmd.id,path:tree.path});
 const end=await until(async()=>{const v=await runner.view(repo);return v.runs.length===2&&v.runs.every(r=>r.state==='done')&&v;});
 assert.deepEqual(end.runs.map(r=>r.branch),['main','feat']);
 assert.ok(runner.output(repo,here.id).text.includes('em '+root));assert.ok(runner.output(repo,there.id).text.includes('em '+await realpath(wt)));
 const full=runner.output(repo,here.id);assert.equal(runner.output(repo,here.id,full.to).text,'');
 // A aba da worktree vê os comandos e as execuções do repositório principal.
 const other=await runner.view(await GitRepository.open(wt));assert.equal(other.commands[0].id,cmd.id);assert.equal(other.runs.length,2);
 await assert.rejects(()=>runner.start(repo,{command:'outro'}),/não está mais salvo/);
 await assert.rejects(()=>runner.start(repo,{command:cmd.id,path:os.tmpdir()}),/não encontrada/);
 await rm(wt,{recursive:true,force:true});await assert.rejects(()=>runner.start(repo,{command:cmd.id,path:tree.path}),/não existe mais/);
});
test('variáveis: {{NOME}} no comando e no ambiente, sem mexer em ${} nem em comando com a troca desligada',async()=>{
 const vars=[{name:'PORT',value:'3000'},{name:'FLAGS',value:'--a --b'}];
 assert.equal(fillVars("x {{PORT}} {{ FLAGS }} ${PORT} $PORT {PORT} {{.Names}} {{json .}}",vars),"x 3000 --a --b ${PORT} $PORT {PORT} {{.Names}} {{json .}}");
 assert.equal(fillVars('{{A}}',[{name:'A',value:"$& {{B}}"}]),'$& {{B}}'); // o valor é dado: não é trocado de novo
 assert.throws(()=>fillVars('{{NADA}}',vars),/NADA não existe/);
 for(const [bad,re] of [[[{name:'1A',value:'x'}],/inválido/],[[{name:'',value:'x'}],/inválido/],[[{name:'A',value:''},{name:'A',value:''}],/repetida/],[[{name:'A',value:'a\nb'}],/uma linha só/]]){
  assert.throws(()=>cleanRunSettings({vars:bad},{strict:true}),re);assert.ok(cleanRunSettings({vars:bad}).vars.length<=1);
 }
 const {root,repo}=await fixture();await writeFile(path.join(root,'show.mjs'),"console.log('arg='+process.argv[2]+' env='+process.env.SEGREDO);\n");
 const runner=new Runner({env});
 const {commands:[on,off,lost]}=await runner.configure(repo,{commands:[{command:node('show.mjs','{{SEGREDO}}')},{command:node('show.mjs','{{SEGREDO}}'),raw:true},{command:'echo {{OUTRA}}'}],vars:[{name:'SEGREDO',value:'abc123'},{name:'',value:''}]});
 const out=async c=>{const {id}=await runner.start(repo,{command:c.id});await until(()=>runner.output(repo,id).run.endedAt);return runner.output(repo,id).text;};
 const text=await out(on);assert.match(text,/arg=abc123 env=abc123/);assert.ok(text.startsWith('$ node show.mjs {{SEGREDO}}\n'));
 assert.match(await out(off),/arg=\{\{SEGREDO\}\} env=abc123/);
 await assert.rejects(()=>runner.start(repo,{command:lost.id}),/OUTRA não existe/);
});
test('parar encerra também os filhos; rodar de novo troca a execução; falha mostra o código',async()=>{
 const {repo}=await fixture();const runner=new Runner({env});
 const {commands:[srv,bad]}=await runner.configure(repo,{commands:[{command:node('server.mjs')},{command:'exit 3'}]});
 try{
  const first=await runner.start(repo,{command:srv.id});
  const url=async id=>until(async()=>(await runner.view(repo)).runs.find(r=>r.id===id)?.urls[0]);
  const a=await url(first.id);assert.ok(await answers(a));
  const second=await runner.start(repo,{command:srv.id});assert.equal(await answers(a),false);
  assert.deepEqual(second.view.runs.map(r=>r.id),[second.id]);
  const b=await url(second.id);assert.ok(await answers(b));
  const v=await runner.stop(repo,second.id);assert.equal(v.runs[0].state,'stopped');assert.equal(await answers(b),false);
  const fail=await runner.start(repo,{command:bad.id});
  const r=await until(async()=>(await runner.view(repo)).runs.find(x=>x.id===fail.id&&x.endedAt));assert.equal(r.state,'failed');assert.equal(r.code,3);
  assert.equal((await runner.remove(repo,fail.id)).runs.length,1);
 }finally{runner.dispose();}
});
test('API: comandos ficam no settings.json, e fechar a última aba do repositório encerra o que roda',async()=>{
 const {root,parent}=await fixture();const wt=path.join(parent,'wt');await git(root,'worktree','add','-b','feat',wt);
 const port=14397,configPath=path.join(parent,'s.json');
 const app=await createApp({port,configPath,repoPath:root,runnerOptions:{env}});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
 const base=`http://127.0.0.1:${port}`,headers={'Content-Type':'application/json','X-Pindorama-Client':'local',Origin:base};
 const get=async(route,repo=root)=>(await fetch(base+'/api/'+route,{headers:{...headers,'X-Briar-Repo':encodeURIComponent(repo)}})).json();
 const post=async(route,body,repo=root)=>(await fetch(base+'/api/'+route,{method:'POST',headers:{...headers,'X-Briar-Repo':encodeURIComponent(repo)},body:JSON.stringify(body)})).json();
 try{
  const v=await post('run/commands',{commands:[{name:'Dev',command:node('server.mjs')}],onCheckout:true});
  assert.deepEqual(JSON.parse(await readFile(configPath,'utf8')).runCommands,{[root]:{commands:v.commands,vars:[],onCheckout:true}});
  const {id}=await post('run/start',{command:v.commands[0].id});
  const url=await until(async()=>(await get('run')).runs[0]?.urls[0]);
  assert.match((await get(`run/output?id=${id}&from=0`)).text,/Local: http/);
  // Trocar a aba pela da worktree (checkout na mesma aba) não encerra.
  const w=(await get('state')).status.worktrees.find(x=>x.branch==='feat').path;const {root:wr}=await post('workspace/open',{path:w,replace:root});
  assert.equal((await get('run',wr)).runs[0].state,'running');
  // Apagar a worktree encerra o que roda nela.
  await post('workspace/open',{path:root});await post('run/start',{command:v.commands[0].id,path:w});await post('workspace/close',{root:wr});
  const done=await post('worktree-convert',{path:w,remove:true});assert.equal(done.ok,true,done.error);assert.equal(existsSync(w),false);
  assert.deepEqual((await get('run')).runs.map(r=>r.state),['running','stopped']);assert.ok(await answers(url));
  await post('workspace/close',{root});await until(async()=>!await answers(url));
 }finally{app.dispose();await new Promise(r=>app.server.close(r));}
});
