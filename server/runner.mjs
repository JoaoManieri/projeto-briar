// Rodar comandos da pessoa (npm run dev, make…) numa branch ou worktree, a partir da interface.
// Os comandos são guardados por repositório (as worktrees usam os do principal) no settings.json do GitBriar,
// nunca num arquivo do repositório: um clone de terceiros não consegue trazer um comando pronto para rodar.
// A interface só manda o id de um comando salvo e a pasta de uma worktree conhecida pelo Git.
// Cada comando tem no máximo uma execução por pasta: rodar de novo encerra a anterior antes.
import {spawn,spawnSync,execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {readFile,realpath} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {GitError} from './git.mjs';

const WIN=process.platform==='win32';
const MAX_COMMANDS=12,MAX_VARS=30,MAX_OUTPUT=200000,MAX_URLS=4;
const wait=ms=>new Promise(r=>setTimeout(r,ms));

// Variáveis no texto do comando: {{NOME}}, que não se confunde com ${NOME} e $NOME do shell. O que não é um nome
// simples ({{.Names}} do docker, {{json .}}) fica como está.
const VAR=/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g;
/** Troca {{NOME}} pelo valor. O valor entra como texto, então pode trazer mais de um argumento. */
export function fillVars(command,vars){
 return command.replace(VAR,(m,name)=>{
  const v=vars.find(x=>x.name===name);
  if(!v)throw new GitError('A variável {name} não existe neste repositório. Crie-a em Configurar comandos ou, se as chaves são do próprio comando, desligue a troca de variáveis nele.',400,{name});
  return v.value;
 });
}
function cleanVars(input,strict){
 const vars=[];
 for(const v of Array.isArray(input)?input:[]){
  const name=typeof v?.name==='string'?v.name.trim():'',value=typeof v?.value==='string'?v.value:'';
  if(!name&&!value)continue;
  const error=!/^[A-Za-z_]\w{0,63}$/.test(name)?new GitError('Nome de variável inválido: {name}. Use letras, números e _, sem começar por número.',400,{name:name||'""'})
   :vars.some(x=>x.name===name)?new GitError('A variável {name} está repetida.',400,{name})
   :value.length>4000||/[\u0000-\u001f\u007f]/.test(value)?new GitError('O valor de {name} precisa ter uma linha só, com até 4000 caracteres.',400,{name})
   :vars.length>=MAX_VARS?new GitError('São no máximo {n} variáveis por repositório.',400,{n:MAX_VARS}):null;
  if(error){if(strict)throw error;continue;}
  vars.push({name,value});
 }
 return vars;
}
// Variáveis da pessoa por cima do ambiente. No Windows os nomes não diferenciam maiúsculas (Path e PATH são a mesma).
function withVars(env,vars){
 const out={...env};
 for(const {name,value} of vars){if(WIN)for(const k of Object.keys(out))if(k.toUpperCase()===name.toUpperCase())delete out[k];out[name]=value;}
 return out;
}

/** Configuração de um repositório: {commands:[{id,name,command,raw}], vars:[{name,value}], onCheckout}.
 * raw: não troca {{NOME}} no comando. strict: recusa o que for inválido em vez de ignorar. */
export function cleanRunSettings(input,{strict=false}={}){
 const list=Array.isArray(input?.commands)?input.commands:[],commands=[],ids=new Set();
 for(const c of list){
  const command=typeof c?.command==='string'?c.command.trim():'';
  if(!command)continue;
  if(command.length>1000||/[\u0000-\u001f\u007f]/.test(command)){if(strict)throw new GitError('O comando precisa ter uma linha só, com até 1000 caracteres.');continue;}
  if(commands.length>=MAX_COMMANDS){if(strict)throw new GitError('São no máximo {n} comandos por repositório.',400,{n:MAX_COMMANDS});break;}
  const name=typeof c.name==='string'?c.name.replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,40).trim():'';
  let id=typeof c.id==='string'&&/^[a-z0-9]{1,16}$/.test(c.id)&&!ids.has(c.id)?c.id:'';
  while(!id||ids.has(id))id=randomBytes(4).toString('hex');
  ids.add(id);commands.push({id,name,command,raw:c.raw===true});
 }
 return {commands,vars:cleanVars(input?.vars,strict),onCheckout:input?.onCheckout===true};
}

/** Sugestões pelo que existe na pasta: scripts do package.json e comandos usuais de outras linguagens. */
export async function suggestCommands(root){
 const has=f=>existsSync(path.join(root,f)),out=[];
 try{
  const scripts=Object.keys(JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).scripts||{}).filter(s=>/^[\w][\w:.-]*$/.test(s)&&!/^(pre|post)(install|pack|publish)|^prepare/.test(s));
  const pm=has('pnpm-lock.yaml')?'pnpm':has('yarn.lock')?'yarn':has('bun.lock')||has('bun.lockb')?'bun':'npm';
  const order=['dev','start','serve','build','test'],rank=s=>{const i=order.indexOf(s);return i<0?order.length:i;};
  out.push(...scripts.sort((a,b)=>rank(a)-rank(b)).map(s=>`${pm} run ${s}`));
 }catch{}
 if(has('Cargo.toml'))out.push('cargo run');
 if(has('go.mod'))out.push('go run .');
 if(has('project.godot'))out.push('godot --path .');
 if(has('manage.py'))out.push('python manage.py runserver');
 if(['compose.yaml','compose.yml','docker-compose.yml','docker-compose.yaml'].some(has))out.push('docker compose up');
 return out.slice(0,8);
}

// Ambiente dos comandos: sem as variáveis do próprio GitBriar, do Electron e do AppImage.
function cleanEnv(env){
 const out={...env},appimage=!!out.APPDIR;
 for(const k of Object.keys(out))if(/^(BRIAR_|PINDORAMA_|ELECTRON_|APPIMAGE$|APPDIR$|ARGV0$|OWD$|CHROME_DESKTOP$)/.test(k))delete out[k];
 if(appimage)delete out.LD_LIBRARY_PATH;
 return out;
}
const SHELLS=new Set(['sh','bash','zsh','fish','dash','ksh']);
const shellOf=env=>env.SHELL&&SHELLS.has(path.basename(env.SHELL))&&existsSync(env.SHELL)?env.SHELL:'/bin/sh';
// Aberto pelo menu do sistema, o app não recebe o PATH que o terminal tem (nvm, asdf, Homebrew…). Pergunta ao
// shell da pessoa uma vez; se ele demorar ou falhar, segue com o ambiente do próprio app.
export function shellEnv(base=process.env){
 const env=cleanEnv(base);
 if(WIN)return Promise.resolve(env);
 return new Promise(resolve=>{
  const mark='__briar_env__',chunks=[];let done=false;
  const finish=value=>{if(done)return;done=true;clearTimeout(timer);resolve(value);};
  let child;
  const timer=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}finish(env);},8000);
  try{child=spawn(shellOf(env),['-ilc',`printf '%s\\0' ${mark}; command env -0`],{env,detached:true,stdio:['ignore','pipe','ignore']});}catch{return finish(env);}
  child.on('error',()=>finish(env));
  child.stdout.on('data',c=>chunks.push(c));
  child.on('close',()=>{
   const text=Buffer.concat(chunks).toString('utf8'),at=text.indexOf(mark+'\0');
   if(at<0)return finish(env);
   const got={};
   for(const line of text.slice(at+mark.length+1).split('\0')){const i=line.indexOf('=');if(i>0)got[line.slice(0,i)]=line.slice(i+1);}
   for(const k of ['PWD','OLDPWD','SHLVL','_'])delete got[k];
   finish(got.PATH?got:env);
  });
 });
}

// Texto do terminal sem cores nem controle; "\r" sozinho (barras de progresso) vira linha nova.
// Devolve [texto pronto, resto a juntar com o próximo pedaço].
export function plainText(text){
 const cut=/(\r|\x1b(\[[0-9;?]*|\][^\x07\x1b]{0,500})?)$/.exec(text),rest=cut?cut[0]:'';
 const out=(cut?text.slice(0,cut.index):text)
  .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g,'').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g,'').replace(/\x1b[@-Z\\-_=>()]?/g,'')
  .replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,'');
 return [out,rest];
}
/** Endereços locais já completos no texto (seguidos de espaço ou fim de linha). */
export function localUrls(text){
 return [...text.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)?(?:\/[^\s"'<>)\]]*)?(?=[\s"'<>),;\]])/g)].map(m=>m[0].replace(/[.,;:]+$/,'').replace(/\/\/(0\.0\.0\.0|\[::1?\])/,'//localhost'));
}

export class Runner{
 // saved: {raiz principal: configurações}. env (testes): async ()=>ambiente dos comandos.
 constructor({saved={},persist=async()=>{},env}={}){
  this.settings=new Map(Object.entries(saved&&typeof saved==='object'?saved:{}).map(([k,v])=>[k,cleanRunSettings(v)]));
  this.persist=persist;this.runs=new Map();this.starting=new Set();this.next=1;this.loadEnv=env||(()=>shellEnv());this.envPromise=null;this.disposed=false;
 }
 key(repo){return repo.mainRoot||repo.root;}
 state(){const list=[...this.settings].filter(([,v])=>v.commands.length||v.vars.length||v.onCheckout);return list.length?Object.fromEntries(list):undefined;}
 env(){return this.envPromise??=this.loadEnv();}
 of(repo){return this.settings.get(this.key(repo))||cleanRunSettings();}
 async view(repo){
  const settings=this.of(repo),key=this.key(repo);
  if(settings.commands.length)void this.env(); // já deixa o PATH pronto para o primeiro play
  return {...settings,suggestions:await suggestCommands(repo.root),runs:[...this.runs.values()].filter(r=>r.key===key).map(r=>this.public(r))};
 }
 public({id,command,name,line,path:p,branch,state,code,startedAt,endedAt,urls}){return {id,command,name,line,path:p,branch,state,code,startedAt,endedAt,urls};}
 async configure(repo,input){
  this.settings.set(this.key(repo),cleanRunSettings(input,{strict:true}));
  await this.persist();return this.view(repo);
 }
 find(repo,id){const run=[...this.runs.values()].find(r=>r.id===id&&r.key===this.key(repo));if(!run)throw new GitError('Essa execução não existe mais.',404);return run;}
 async start(repo,{command:id,path:target}={}){
  const {commands,vars}=this.of(repo),cmd=commands.find(c=>c.id===id);if(!cmd)throw new GitError('Esse comando não está mais salvo neste repositório.',404);
  const script=cmd.raw?cmd.command:fillVars(cmd.command,vars);
  const trees=await repo.worktrees(),tree=target===undefined?trees.find(w=>w.current):trees.find(w=>w.path===target);
  if(target!==undefined&&!tree)throw new GitError('Worktree não encontrada.',404);
  if(tree?.prunable)throw new GitError('A pasta dessa worktree não existe mais.',409);
  const cwd=tree?await realpath(tree.path):repo.root,slot=cwd+'\n'+cmd.id;
  if(this.starting.has(slot))throw new GitError('Esse comando já está iniciando.',409);
  this.starting.add(slot);
  try{
   const before=this.runs.get(slot);if(before)await this.end(before);
   const env=withVars(await this.env(),vars);
   if(this.disposed)throw new GitError('O GitBriar está fechando.',503);
   const run={id:this.next++,key:this.key(repo),slot,cwd,command:cmd.id,name:cmd.name||cmd.command,line:cmd.command,path:tree?.path||repo.root,branch:tree?.branch||null,state:'running',code:null,startedAt:Date.now(),endedAt:null,urls:[],text:'',total:0,child:null,stopping:null};
   this.runs.delete(slot);this.runs.set(slot,run);this.launch(run,script,env);
   return {id:run.id,view:await this.view(repo)};
  }finally{this.starting.delete(slot);}
 }
 // A saída mostra o comando como foi escrito, com {{NOME}}: valores (senhas, tokens) não aparecem nela.
 launch(run,script,env){
  this.write(run,`$ ${run.line}\n`);
  // Fora do Windows o comando vira líder de um grupo de processos, para parar também os filhos (npm → node → vite).
  let child;
  try{child=spawn(script,{cwd:run.cwd,env,shell:WIN?true:shellOf(env),detached:!WIN,windowsHide:true,stdio:['ignore','pipe','pipe']});}
  catch(e){this.write(run,e.message+'\n');this.finish(run,null);return;}
  run.child=child;
  for(const stream of [child.stdout,child.stderr]){
   let rest='',tail='';stream.setEncoding('utf8');
   const add=(chunk,last)=>{
    const [text,more]=plainText(rest+chunk);rest=last?'':more;if(!text)return;
    this.write(run,text);
    if(run.urls.length<MAX_URLS){tail=(tail+text).slice(-2000);for(const u of localUrls(last?tail+'\n':tail))if(run.urls.length<MAX_URLS&&!run.urls.includes(u))run.urls.push(u);}
   };
   stream.on('data',c=>add(c,false));stream.on('end',()=>add('\n',true));
  }
  child.on('error',e=>{this.write(run,e.message+'\n');this.finish(run,null);});
  child.on('close',code=>this.finish(run,code));
 }
 write(run,text){run.total+=text.length;run.text=(run.text+text).slice(-MAX_OUTPUT);}
 finish(run,code){
  if(run.endedAt)return;
  run.endedAt=Date.now();run.code=code;run.state=run.stopping?'stopped':code===0?'done':'failed';
 }
 alive(run){
  if(!run.child?.pid)return false;
  if(WIN)return run.child.exitCode===null&&run.child.signalCode===null;
  try{process.kill(-run.child.pid,0);return true;}catch(e){return e.code==='EPERM';}
 }
 signal(run,name){try{process.kill(-run.child.pid,name);}catch{}}
 // Encerra o comando e os filhos; depois de 4 s sem sair, força. Só volta com tudo encerrado (a porta fica livre).
 end(run){
  if(run.endedAt)return Promise.resolve();
  return run.stopping??=(async()=>{
   run.state='stopping';
   if(WIN)await new Promise(r=>execFile('taskkill',['/pid',String(run.child.pid),'/T','/F'],{windowsHide:true},()=>r()));
   else this.signal(run,'SIGTERM');
   const start=Date.now();let forced=false;
   while(this.alive(run)&&Date.now()-start<6000){if(!WIN&&!forced&&Date.now()-start>4000){forced=true;this.signal(run,'SIGKILL');}await wait(40);}
   await wait(20);
   this.finish(run,run.child.exitCode);
  })();
 }
 async stop(repo,id){await this.end(this.find(repo,id));return this.view(repo);}
 async remove(repo,id){const run=this.find(repo,id);await this.end(run);if(this.runs.get(run.slot)===run)this.runs.delete(run.slot);return this.view(repo);}
 /** Saída a partir de `from` (total de caracteres já lidos). reset: o que a interface tinha saiu do limite guardado. */
 output(repo,id,from=0){
  const run=this.find(repo,id),first=run.total-run.text.length,at=Number.isInteger(from)&&from>=0&&from<=run.total?from:0;
  return {run:this.public(run),reset:at<first||at===0,text:run.text.slice(Math.max(0,at-first)),to:run.total};
 }
 /** Encerra o que roda numa pasta (a worktree vai ser apagada). */
 async stopIn(folder){
  if(typeof folder!=='string')return;
  const cwd=await realpath(folder).catch(()=>null);
  await Promise.all([...this.runs.values()].filter(r=>r.cwd===cwd).map(r=>this.end(r)));
 }
 /** Última aba do repositório fechada: encerra tudo dele. */
 forget(key){for(const [slot,run] of this.runs)if(run.key===key){void this.end(run);this.runs.delete(slot);}}
 /** O app está saindo: encerra tudo sem esperar. */
 dispose(){
  this.disposed=true;
  for(const run of this.runs.values()){
   if(run.endedAt||!run.child?.pid)continue;
   if(WIN)spawnSync('taskkill',['/pid',String(run.child.pid),'/T','/F'],{windowsHide:true,timeout:5000});else this.signal(run,'SIGTERM');
  }
 }
}
