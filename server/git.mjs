import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {realpath,stat,readFile,lstat,readlink,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {homedir} from 'node:os';
import {createHash} from 'node:crypto';
import {fill,msg,tr} from './i18n.mjs';
import {simulateMerge} from './merge-tree.mjs';
const exec=promisify(execFile);
// Mensagem dos stashes que o GitBriar faz sozinho ao trocar de branch ou fazer merge com WIP (não traduzir: é o marcador).
export const AUTO_STASH='GitBriar: WIP de ';
// message é o texto em português (a chave da tradução). Com vars, é um modelo com {nome}: o erro guarda
// modelo e valores para o servidor traduzir antes de preencher (server/i18n.mjs).
export class GitError extends Error {constructor(message,status=400,vars){super(vars?fill(message,vars):message);this.status=status;if(vars){this.template=message;this.vars=vars;}}}
// Resultado de uma ação com mensagem para a interface, no mesmo esquema do GitError: message em português
// e, com partes variáveis, o modelo e os valores (fora do JSON) para o servidor traduzir ao responder.
export function reply(text,vars,extra){const out={...extra,message:fill(text,vars)};if(vars)Object.defineProperties(out,{template:{value:text},vars:{value:vars}});return out;}
// Soma pares de configuração ao ambiente sem apagar os que já existem (GIT_CONFIG_COUNT/KEY/VALUE).
// Diferente de `git -c`, não aparece na lista de processos e não fica gravado no .git/config.
export function withConfig(env,pairs){const n=Number(env.GIT_CONFIG_COUNT)||0;const next={...env,GIT_CONFIG_COUNT:String(n+pairs.length)};pairs.forEach(([k,v],i)=>{next[`GIT_CONFIG_KEY_${n+i}`]=k;next[`GIT_CONFIG_VALUE_${n+i}`]=v;});return next;}
// Token do GitHub como cabeçalho HTTP, só para https://github.com/ (nunca na URL nem em disco).
export const withGitHubToken=(env,token)=>withConfig(env,[['http.https://github.com/.extraheader',`AUTHORIZATION: basic ${Buffer.from('x-access-token:'+token).toString('base64')}`]]);
// Token do GitLab, só para https://<servidor do GitLab conectado>/ (usuário oauth2: vale para token pessoal e OAuth).
export const withGitLabToken=(env,host,token)=>withConfig(env,[[`http.https://${host}/.extraheader`,`AUTHORIZATION: basic ${Buffer.from('oauth2:'+token).toString('base64')}`]]);
const NETWORK=new Set(['fetch','pull','push','ls-remote']);
export class GitRepository {
 // githubToken (opcional): async ()=>token|null. Com ele, comandos de rede autenticam em https://github.com/
 // com a conta conectada no Briar; remotos SSH e de outros servidores seguem com a autenticação do sistema.
 // gitlabAuth (opcional): async ()=>({host, token})|null, o mesmo para https://<servidor do GitLab>/.
 constructor(root){this.root=root;this.lastFetch=null;this.audit=[];this.tail=Promise.resolve();this.auto={running:null,failedAt:0,error:null};this.githubToken=null;this.gitlabAuth=null;}
 static async open(input){
  if(typeof input!=='string'||!input.trim()||input.includes('\0'))throw new GitError('Informe o caminho de um clone Git local.');
  let root;try{root=await realpath(path.resolve(input==='~'?homedir():input.startsWith('~/')?path.join(homedir(),input.slice(2)):input));}catch{throw new GitError('A pasta não existe ou não pode ser lida.');}
  const repo=new GitRepository(root);
  try{const top=(await repo.git(['rev-parse','--show-toplevel'])).trim();repo.root=await realpath(top);}catch{throw new GitError('Essa pasta não pertence a um repositório Git de trabalho.');}
  repo.mainRoot=await repo.mainWorktree();
  return repo;
 }
 async git(args,{allow=[0],timeout=30000,audit=false,env={},literal=true,signal,result=false,maxBuffer=16*1024*1024}={}){
  const command='git '+args.map(s=>/^[\w@{}.:/=-]+$/.test(s)?s:JSON.stringify(s)).join(' ');
  try{signal?.throwIfAborted();const r=await exec('git',[...(literal?['--literal-pathspecs']:[]),'-C',this.root,'--no-pager',...args],{encoding:'utf8',maxBuffer,timeout,signal,env:await this.envFor(args,env)});if(audit)this.record(command,r.stdout||r.stderr,true);return result?{...r,code:0}:r.stdout;
  }catch(e){signal?.throwIfAborted();if(allow.includes(e.code))return result?{code:e.code,stdout:e.stdout||'',stderr:e.stderr||''}:e.stdout||'';const output=(e.stderr||e.stdout||e.message||msg('O Git falhou.')).slice(0,12000);if(audit)this.record(command,output,false);throw e.killed?new GitError('O Git excedeu o tempo limite. Verifique a autenticação no terminal.',409):new GitError(output,409);}
 }
 async envFor(args,extra={}){
  const env={...process.env,GIT_TERMINAL_PROMPT:'0',GIT_PAGER:'cat',LC_ALL:'C',...extra};
  const network=NETWORK.has(args[0]);
  const token=network&&this.githubToken?await this.githubToken():null;
  const gitlab=network&&this.gitlabAuth?await this.gitlabAuth():null;
  const out=token?withGitHubToken(env,token):env;
  return gitlab?.token&&gitlab.host?withGitLabToken(out,gitlab.host,gitlab.token):out;
 }
 record(command,output,success){this.audit.unshift({command,output:output.slice(0,12000),success,date:new Date().toISOString()});this.audit=this.audit.slice(0,20);}
 mutate(fn){const result=this.tail.then(fn);this.tail=result.catch(()=>{});return result;}
 async head(){return (await this.git(['rev-parse','--verify','HEAD'],{allow:[0,128]})).trim()||null;}
 async files(){const raw=await this.git(['status','--porcelain=v1','-z','--untracked-files=all']);const parts=raw.split('\0');const files=[];for(let i=0;i<parts.length;i++){const v=parts[i];if(!v)continue;const index=v[0],worktree=v[1],name=v.slice(3);let oldPath;if(index==='R'||index==='C'||worktree==='R'||worktree==='C')oldPath=parts[++i];files.push({path:name,oldPath,index,worktree,untracked:index==='?'&&worktree==='?',conflicted:['DD','AU','UD','UA','DU','AA','UU'].includes(index+worktree),staged:index!==' '&&index!=='?',unstaged:worktree!==' '||index==='?'});}return files;}
 async refs(){const raw=await this.git(['for-each-ref','--format=%(refname)%00%(objectname)%00%(*objectname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(symref)','refs/heads/','refs/remotes/','refs/tags/']);const branches=[],tags=[];for(const row of raw.split('\n')){if(!row)continue;const [ref,sha,peeled,upstream,track='',symbolic]=row.split('\0');if(symbolic&&ref.startsWith('refs/remotes/'))continue;if(ref.startsWith('refs/tags/'))tags.push({name:ref.slice(10),sha:peeled||sha});else if(ref.startsWith('refs/remotes/'))branches.push({name:ref.slice(13),sha,remote:true});else branches.push({name:ref.slice(11),sha,remote:false,upstream:upstream&&track!=='gone'?upstream:null,ahead:Number(/ahead (\d+)/.exec(track)?.[1]||0),behind:Number(/behind (\d+)/.exec(track)?.[1]||0)});}return {branches,tags};}
 // Linhas somadas e removidas por arquivo do WIP (preparado + não preparado), para o painel de alterações.
 // Arquivos novos não rastreados ficam sem contagem; com muitos arquivos a contagem é pulada.
 async lineStats(files){
  const out=new Map();if(!files.length||files.length>500)return out;
  const read=raw=>{const parts=raw.split('\0');for(let i=0;i<parts.length;i++){const row=parts[i].split('\t');if(row.length<3)continue;let name=row.slice(2).join('\t');if(!name){i++;name=parts[++i];}if(!name)continue;const prev=out.get(name)||{additions:0,deletions:0,binary:false};if(row[0]==='-')prev.binary=true;else{prev.additions+=Number(row[0])||0;prev.deletions+=Number(row[1])||0;}out.set(name,prev);}};
  const [worktree,index]=await Promise.all([this.git(['diff','--numstat','-z'],{allow:[0,1]}).catch(()=>''),this.git(['diff','--cached','--numstat','-z'],{allow:[0,1]}).catch(()=>'')]);
  read(worktree);read(index);return out;
 }
 async indexFingerprint(){return createHash('sha256').update(await this.git(['ls-files','--stage','-z'])).digest('hex');}
 // lang: idioma dos textos do Briar no meio dos dados (stash sem mensagem, erro do fetch automático).
 async status(lang){
  const [files,branch,head,refs,indexFingerprint,remotes,worktrees]=await Promise.all([this.files(),this.git(['branch','--show-current']),this.head(),this.refs(),this.indexFingerprint(),this.git(['remote']),this.worktrees()]);
  let upstream=null,ahead=0,behind=0,remote=null;
  if(head){try{upstream=(await this.git(['rev-parse','--abbrev-ref','--symbolic-full-name','@{upstream}'])).trim();const values=(await this.git(['rev-list','--left-right','--count',`HEAD...${upstream}`])).trim().split(/\s+/);ahead=Number(values[0]);behind=Number(values[1]);remote=(await this.git(['config','--get',`branch.${branch.trim()}.remote`],{allow:[0,1]})).trim()||null;}catch{upstream=null;}}
  const stats=await this.lineStats(files);for(const f of files){const n=stats.get(f.path);if(n)Object.assign(f,n);}
  const fetchDate=await this.fetchDate();
  const [merging,stashes,pending]=await Promise.all([this.mergeState(),this.stashes(lang),this.readPending()]);
  const lastTag=(await this.git(['for-each-ref','--sort=-creatordate','--count=1','--format=%(refname:strip=2)','refs/tags/'])).trim()||null;
  // No meio de um rebase o HEAD fica destacado; a branch que está sendo reescrita continua sendo "a atual".
  return {root:this.root,lastTag,branch:branch.trim()||(merging?.kind==='rebase'?merging.branch:null)||null,head,files,merging,branches:refs.branches,tags:refs.tags,upstream,ahead,behind,remote,remotes:remotes.trim().split('\n').filter(Boolean),lastFetch:fetchDate,autoFetchError:tr(this.auto.error,lang),stashes,waitingStash:merging&&pending&&stashes.some(x=>x.sha===pending.sha)?pending.sha:null,worktrees,indexFingerprint,conflicted:files.some(f=>f.conflicted),audit:this.audit};
 }
 // lang: idioma dos textos que o Briar põe no lugar de autor ou mensagem vazios.
 async history(lang){
  const format='%H%x00%P%x00%an%x00%ae%x00%aI%x00%B%x00';const head=await this.head();if(!head)return {repository:path.basename(this.root),defaultBranch:(await this.git(['branch','--show-current'])).trim()||'main',branches:[],tags:[],commits:[],truncated:false};
  const [all,current,refs,branch]=await Promise.all([this.git(['log','--exclude=refs/stash','--all','--topo-order','-n','300',`--format=${format}`]),this.git(['log','HEAD','--topo-order','-n','300',`--format=${format}`]),this.refs(),this.git(['branch','--show-current'])]);
  const unknown=tr(msg('Autor desconhecido'),lang),empty=tr(msg('(sem mensagem)'),lang);const commits=new Map();for(const raw of [all,current]){const parts=raw.split('\0');for(let i=0;i<parts.length-6;i+=6){const [id,parents,author,email,date,message]=parts.slice(i,i+6);const sha=id.trim();if(sha)commits.set(sha,{sha,parents:parents.split(' ').filter(Boolean),author:author||unknown,email:email.trim().toLowerCase(),date,message:message.trim()||empty});}}
  const list=[...commits.values()];return {repository:path.basename(this.root),defaultBranch:branch.trim()||'HEAD',branches:refs.branches.filter(b=>commits.has(b.sha)),tags:refs.tags.filter(t=>commits.has(t.sha)),commits:list,truncated:list.some(c=>c.parents.some(p=>!commits.has(p)))};
 }
 async verifyFiles(paths,staged=false){if(!Array.isArray(paths)||!paths.length||paths.length>2000||paths.some(p=>typeof p!=='string'||!p||p.includes('\0')))throw new GitError('Selecione arquivos válidos.');const files=await this.files();for(const p of paths){if(!files.some(f=>f.path===p&&(staged?f.staged:f.unstaged)))throw new GitError('O estado dos arquivos mudou. Atualize e tente novamente.',409);}return files;}
 async stage(paths){return this.mutate(async()=>{const files=await this.verifyFiles(paths);if(files.some(f=>paths.includes(f.path)&&f.conflicted))throw new GitError('Resolva o conflito no editor antes de preparar esse arquivo.');const add=[...new Set(paths.flatMap(p=>{const f=files.find(x=>x.path===p);return f.oldPath?[p,f.oldPath]:[p];}))];await this.git(['add','--',...add],{audit:true});});}
 async unstage(paths){return this.mutate(async()=>{const files=await this.verifyFiles(paths,true);const targets=[...new Set(paths.flatMap(p=>{const f=files.find(x=>x.path===p);return f.oldPath?[p,f.oldPath]:[p];}))];await this.git(await this.head()?['restore','--staged','--',...targets]:['rm','--cached','--',...targets],{audit:true});});}
 // Descartar = guardar as alterações dos arquivos num stash ("Briar: descartado …") e devolvê-los ao último commit.
 // Nada se perde de vez: dá para desfazer (undoDiscard) ou recuperar depois com git stash apply.
 async discard(paths){return this.mutate(async()=>{
  if(!Array.isArray(paths)||!paths.length||paths.length>2000||paths.some(p=>typeof p!=='string'||!p||p.includes('\0')))throw new GitError('Selecione arquivos válidos.');
  const files=await this.files();
  const chosen=paths.map(p=>files.find(f=>f.path===p));
  if(chosen.some(f=>!f))throw new GitError('O estado dos arquivos mudou. Atualize e tente novamente.',409);
  if(await this.mergeState())throw new GitError('Conclua ou aborte o merge em andamento antes de descartar alterações.',409);
  if(chosen.some(f=>f.conflicted))throw new GitError('Arquivos em conflito se resolvem no editor de conflitos, não com descarte.');
  if(!await this.head())throw new GitError('Ainda não há commits neste repositório: não existe versão anterior para voltar.');
  const targets=[...new Set(chosen.flatMap(f=>f.oldPath?[f.path,f.oldPath]:[f.path]))];
  const before=await this.stashTop();
  const names=chosen.map(f=>f.path);
  const label=`GitBriar: descartado ${new Date().toLocaleString('pt-BR')} · ${names.slice(0,3).join(', ')}${names.length>3?` e mais ${names.length-3}`:''}`;
  await this.git(['stash','push','--include-untracked','-m',label,'--',...targets],{audit:true});
  const stash=await this.stashTop();
  if(!stash||stash===before)throw new GitError('O Git não encontrou alterações para descartar nesses arquivos.',409);
  return names.length===1?reply(msg('{name} descartado. Dá para desfazer.'),{name:names[0]},{stash,count:1}):reply(msg('{n} arquivos descartados. Dá para desfazer.'),{n:names.length},{stash,count:names.length});
 });}
 // ---- Stashes ----
 // Lista na ordem do Git (stash@{0} é o mais recente). As ações recebem o hash, não o índice: se outro
 // stash for criado entre a tela e o clique, o índice muda, o hash não.
 async stashes(lang){
  const raw=await this.git(['stash','list','--format=%H%x00%P%x00%aI%x00%gs%x00'],{allow:[0,128]});const parts=raw.split('\0');const list=[];
  for(let i=0;i+3<parts.length;i+=4){const sha=parts[i].trim();if(!sha)continue;const parents=parts[i+1].trim().split(' ').filter(Boolean);const subject=parts[i+3];const m=/^(?:WIP on|On) ([^:]*): (.*)$/s.exec(subject);
   const text=(m?m[2]:subject).trim();
   list.push({sha,index:list.length,base:parents[0]||null,untracked:parents.length>2,date:parts[i+2],branch:m?m[1]:null,auto:text.startsWith(AUTO_STASH),message:text||tr(msg('(sem mensagem)'),lang)});}
  return list;
 }
 async stashRef(sha){if(typeof sha!=='string'||!/^[a-f0-9]{40,64}$/.test(sha))throw new GitError('Stash inválido.');const st=(await this.stashes()).find(x=>x.sha===sha);if(!st)throw new GitError('Esse stash não existe mais. Atualize a tela.',409);return {...st,ref:`stash@{${st.index}}`};}
 async stashPush({message='',untracked=true,staged=false}={}){return this.mutate(async()=>{
  if(typeof message!=='string'||message.length>500)throw new GitError('Mensagem inválida.');
  if(await this.mergeState())throw new GitError('Conclua ou aborte o merge em andamento antes de fazer stash.',409);
  if(!await this.head())throw new GitError('Ainda não há commits neste repositório: faça o primeiro commit antes de usar stash.');
  const files=await this.files();
  if(files.some(f=>f.conflicted))throw new GitError('Resolva os conflitos antes de fazer stash.',409);
  if(staged&&!files.some(f=>f.staged))throw new GitError('Não há nada em Staged para guardar.');
  if(!files.some(f=>untracked||!f.untracked))throw files.length?new GitError('Só há arquivos novos (não rastreados): marque "Incluir arquivos novos".'):new GitError('Não há alterações para guardar.');
  const before=await this.stashTop();
  await this.git(['stash','push',...(staged?['--staged']:untracked?['--include-untracked']:[]),...(message.trim()?['-m',message.trim()]:[])],{audit:true,literal:false}); // sem caminhos; com --literal-pathspecs o -u ignora os arquivos novos
  if(await this.stashTop()===before)throw new GitError('O Git não encontrou alterações para guardar.',409);
  return {message:msg('Alterações guardadas no stash.')};
 });}
 // Aplica o stash (com o que estava em Staged de volta em Staged, quando dá). Com pop, apaga o stash
 // só se tudo voltou sem conflito; havendo conflito ele fica guardado, como no git stash pop.
 async stashApply(input){return this.mutate(()=>this.stashApplyUnlocked(input));}
 async stashApplyUnlocked({sha,pop=false}={}){
  if(await this.mergeState())throw new GitError('Conclua ou aborte o merge em andamento antes de aplicar um stash.',409);
  if((await this.files()).some(f=>f.conflicted))throw new GitError('Resolva os conflitos atuais antes de aplicar outro stash.',409);
  let st=await this.stashRef(sha);let output;
  const conflicted=async()=>(await this.files()).filter(f=>f.conflicted).map(f=>f.path);
  try{output=await this.git(['stash','apply','--index',st.ref],{audit:true});}
  catch(e){
   let list=await conflicted();
   if(!list.length&&/--index|conflicts in index/i.test(e.message)){try{output=await this.git(['stash','apply',st.ref],{audit:true});}catch(e2){list=await conflicted();if(!list.length)throw e2;e=e2;}}
   else if(!list.length)throw e;
   if(list.length){const n=list.length;const text=n===1?(pop?msg('O stash entrou com conflito em {n} arquivo. Ele continua guardado.'):msg('O stash entrou com conflito em {n} arquivo.')):(pop?msg('O stash entrou com conflito em {n} arquivos. Ele continua guardado.'):msg('O stash entrou com conflito em {n} arquivos.'));return reply(text,{n},{conflicts:list});}
  }
  if(pop){st=await this.stashRef(sha);await this.git(['stash','drop',st.ref],{audit:true});}
  return {conflicts:[],message:pop?msg('Stash aplicado e removido.'):msg('Stash aplicado. Ele continua guardado.'),output};
 }
 // ---- WIP automático ----
 // Trocar de branch ou fazer merge com alterações no WIP: o GitBriar guarda tudo (com os arquivos novos)
 // num stash marcado "GitBriar: WIP de <branch>", que fica ligado à branch onde foi feito. Ao voltar
 // para ela, o stash volta para o WIP sozinho; no merge, volta assim que o merge termina.
 async autoStash(s){
  if(!s.files.some(f=>!f.untracked))return null;
  if(s.files.some(f=>f.conflicted))throw new GitError('Resolva os conflitos antes de fazer stash.',409);
  if(!s.head)throw new GitError('Ainda não há commits neste repositório: faça o primeiro commit antes de usar stash.');
  const before=await this.stashTop();
  await this.git(['stash','push','--include-untracked','-m',AUTO_STASH+(s.branch||'HEAD')],{audit:true,literal:false});
  const sha=await this.stashTop();
  if(!sha||sha===before)throw new GitError('O Git não encontrou alterações para guardar.',409);
  return {sha,branch:s.branch||null};
 }
 // Devolve um stash automático ao WIP (pop). Não falha a operação que veio antes: se não der, o stash
 // continua guardado e a resposta diz por quê; com conflito, os arquivos ficam marcados para resolver.
 async restoreAutoStash(sha){
  try{const r=await this.stashApplyUnlocked({sha,pop:true});return {sha,conflicts:r.conflicts||[],kept:!!r.conflicts?.length};}
  catch(e){return {sha,conflicts:[],kept:true,error:e.message};}
 }
 // Stash automático mais recente de uma branch (o que volta ao fazer checkout dela).
 async autoStashOf(branch){if(!branch)return null;return (await this.stashes()).find(x=>x.auto&&x.branch===branch)||null;}
 // Merge que parou em conflito com um stash automático esperando: o hash fica num arquivo da pasta do Git
 // e o stash volta quando o merge é concluído (commit) ou abortado.
 async pendingFile(){return path.join(await this.gitDir(),'GITBRIAR_AUTOSTASH');}
 // Guarda também a branch: um arquivo esquecido (operação abortada no terminal) não devolve o WIP na branch errada.
 async setPending(stashed){await writeFile(await this.pendingFile(),`${stashed.sha}\n${stashed.branch||''}\n`);}
 async readPending(){try{const [sha,branch='']=(await readFile(await this.pendingFile(),'utf8')).split('\n');return /^[a-f0-9]{40,64}$/.test(sha)?{sha,branch:branch||null}:null;}catch{return null;}}
 async takePending(){
  const p=await this.readPending();await rm(await this.pendingFile(),{force:true});
  if(!p||!(await this.stashes()).some(x=>x.sha===p.sha))return null;
  const now=(await this.git(['branch','--show-current'])).trim()||null;
  return p.branch===now?p.sha:null;
 }
 // Depois de concluir, pular ou abortar uma operação parada: se ela acabou de vez, o WIP que esperava volta.
 async afterOperation(out){
  if(await this.mergeState())return out;
  const sha=await this.takePending();
  return sha?this.withRestored(out,await this.restoreAutoStash(sha)):out;
 }
 withRestored(out,restored){const base=out&&typeof out==='object'?out:{output:out};return Object.assign(base,{restored,conflicts:restored.conflicts.length?restored.conflicts:base.conflicts||[]});}
 // Roda fn (cherry-pick, revert, rebase, pull…) com o WIP guardado num stash automático e devolve o WIP no
 // fim. Se fn parar no meio (conflito), o stash espera e volta quando a operação for concluída ou abortada.
 async aroundWip(s,fn){
  const stashed=await this.autoStash(s);
  if(!stashed)return fn();
  let out;
  try{out=await fn();}
  catch(e){if(await this.mergeState())await this.setPending(stashed);else await this.restoreAutoStash(stashed.sha);throw e;}
  if(await this.mergeState()){await this.setPending(stashed);return Object.assign(out&&typeof out==='object'?out:{output:out},{waiting:stashed});}
  return this.withRestored(out,await this.restoreAutoStash(stashed.sha));
 }
 async stashDrop({sha}={}){return this.mutate(async()=>{const st=await this.stashRef(sha);await this.git(['stash','drop',st.ref],{audit:true});return {message:msg('Stash apagado.')};});}
 // Desfaz o "apagar stash": o commit do stash continua no repositório por um tempo e volta à lista.
 async stashRestore({sha,message}={}){return this.mutate(async()=>{
  if(typeof sha!=='string'||!/^[a-f0-9]{40,64}$/.test(sha))throw new GitError('Stash inválido.');
  if((await this.stashes()).some(x=>x.sha===sha))return {message:msg('O stash já está na lista.')};
  if((await this.git(['cat-file','-t',sha],{allow:[0,128]})).trim()!=='commit')throw new GitError('Esse stash não pode mais ser recuperado.',409);
  await this.git(['stash','store','-m',typeof message==='string'&&message.trim()?message.trim().slice(0,500):'Stash recuperado',sha],{audit:true});
  return {message:msg('Stash recuperado.')};
 });}
 // Cria uma branch no commit em que o stash foi feito, troca para ela e aplica o stash ali (sem conflito).
 async stashBranch({sha,name}={}){return this.mutate(async()=>{
  const clean=typeof name==='string'?name.trim():'';
  if(!clean||clean.startsWith('-'))throw new GitError('Informe um nome de branch.');
  await this.git(['check-ref-format','--branch',clean]).catch(()=>{throw new GitError('Nome de branch inválido.');});
  if((await this.refs()).branches.some(b=>!b.remote&&b.name===clean))throw new GitError('Já existe uma branch {name}.',400,{name:clean});
  if((await this.files()).some(f=>!f.untracked))throw new GitError('Guarde ou faça commit das alterações atuais antes: a branch nova começa limpa.',409);
  const st=await this.stashRef(sha);
  await this.git(['stash','branch',clean,st.ref],{audit:true});
  return reply(msg('Branch {name} criada com as alterações do stash.'),{name:clean});
 });}
 async stashFiles(sha){
  const st=await this.stashRef(sha);const files=new Map();
  const read=(raw,untracked)=>{const parts=raw.split('\0');for(let i=0;i<parts.length;i++){const row=parts[i].split('\t');if(row.length<3)continue;let filename=row.slice(2).join('\t');if(!filename){i++;filename=parts[++i];}if(!filename)continue;files.set(filename,{path:filename,additions:Number(row[0])||0,deletions:Number(row[1])||0,binary:row[0]==='-',untracked});}};
  if(st.base)read(await this.git(['diff','--numstat','-z','--no-renames',st.base,st.sha]),false);
  if(st.untracked)read(await this.git(['show','--format=','--numstat','-z',`${st.sha}^3`]),true);
  return {files:[...files.values()]};
 }
 async stashDiff(sha,filename,lang){
  const st=await this.stashRef(sha);
  let out=st.base?await this.git(['diff','--no-ext-diff','--no-textconv',st.base,st.sha,'--',filename]):'';
  if(!out&&st.untracked)out=await this.git(['show','--format=','--no-ext-diff','--no-textconv',`${st.sha}^3`,'--',filename]);
  return out.length>250000?out.slice(0,250000)+'\n'+tr(msg('[diff truncado em 250 KB]'),lang):out||tr(msg('Nenhuma diferença textual neste arquivo.'),lang);
 }
 async stashTop(){return (await this.git(['rev-parse','--verify','--quiet','refs/stash'],{allow:[0,1]})).trim()||null;}
 async undoDiscard(stash){return this.mutate(async()=>{
  if(typeof stash!=='string'||!/^[a-f0-9]{40,64}$/.test(stash))throw new GitError('Descarte inválido.');
  const list=(await this.git(['stash','list','--format=%H'])).split('\n').map(l=>l.trim());
  const n=list.indexOf(stash);
  if(n<0)throw new GitError('Esse descarte não está mais no stash.',409);
  try{await this.git(['stash','apply','--index',`stash@{${n}}`],{audit:true});}
  catch(e){throw new GitError('Não deu para restaurar automaticamente: os arquivos mudaram depois do descarte. As alterações continuam guardadas no stash ("GitBriar: descartado …"); use git stash apply quando quiser.\n\n{output}',409,{output:e.message});}
  await this.git(['stash','drop',`stash@{${n}}`],{audit:true});
  return {message:msg('Descarte desfeito: as alterações voltaram.')};
 });}
 async commit({message,expectedHead,expectedIndex}){return this.mutate(async()=>{
  if(typeof message!=='string'||!message.trim()||message.length>10000||message.includes('\0'))throw new GitError('Escreva uma mensagem de commit (até 10.000 caracteres).');
  const s=await this.status();if(s.head!==expectedHead||s.indexFingerprint!==expectedIndex)throw new GitError('O HEAD ou os arquivos preparados mudaram. Revise o commit novamente.',409);
  if(!s.branch)throw new GitError('Crie ou selecione uma branch antes de commitar em HEAD destacado.');if(s.conflicted)throw new GitError('Existem conflitos não resolvidos.');if(!s.merging&&!s.files.some(f=>f.staged))throw new GitError('Prepare pelo menos um arquivo antes de commitar.');
  if(s.merging?.kind==='rebase')return this.afterOperation(await this.continueRebase(message.trim(),s));
  // Num cherry-pick ou revert parado, o git commit conclui a operação (e o cherry-pick mantém o autor original).
  const output=await this.git(['commit','-m',message.trim()],{audit:true,timeout:60000});
  return s.merging?this.afterOperation(output):output;
 });}
 // Rebase parado: com a mensagem mudada, o commit é feito aqui com o autor e a data originais; depois o
 // rebase segue para o próximo commit (e pode parar de novo em outro conflito).
 async continueRebase(message,s){
  if(s.files.some(f=>f.staged)&&message&&message!==s.merging.message.trim()){
   const [name,email,date]=(await this.git(['log','-1','--format=%an%x00%ae%x00%aI','REBASE_HEAD'],{allow:[0,128]})).trim().split('\0');
   await this.git(['commit','-m',message,...(name&&email?[`--author=${name} <${email}>`,`--date=${date}`]:[])],{audit:true,timeout:60000});
  }
  return this.rebaseStep(['rebase','--continue'],s.merging.branch);
 }
 async rebaseStep(args,branch){
  try{await this.git(args,{audit:true,timeout:120000,env:{GIT_EDITOR:'true'}});}
  catch(e){const conflicts=await this.stoppedWith(e);return reply(conflicts.length===1?msg('O rebase parou com conflito em {n} arquivo.'):msg('O rebase parou com conflito em {n} arquivos.'),{n:conflicts.length},{conflicts});}
  return reply(msg('Rebase de {branch} concluído.'),{branch:branch||'HEAD'},{conflicts:[]});
 }
 // autoStash: com alterações no WIP, em vez de recusar, guarda num stash ligado à branch atual, troca e
 // devolve ao WIP o stash automático da branch de destino, se houver (ver autoStash).
 async switchBranch(name,{autoStash=false}={}){return this.mutate(async()=>{
  if(!autoStash)return this.switchUnlocked(name);
  const s=await this.status();
  if(!s.branches.some(b=>b.name===name))throw new GitError('Branch não encontrada.');
  if(s.merging)throw new GitError('Conclua ou aborte o merge em andamento antes de trocar de branch.',409);
  if(!s.branches.some(b=>b.remote&&b.name===name)&&name===s.branch)return reply(msg('Você já está em {name}.'),{name},{branch:name});
  const stashed=await this.autoStash(s);
  let out;
  try{out=await this.switchUnlocked(name);}
  catch(e){if(stashed)await this.restoreAutoStash(stashed.sha);throw e;}
  const now=(await this.git(['branch','--show-current'])).trim();
  const back=stashed&&!stashed.branch?stashed:now&&!(await this.files()).some(f=>!f.untracked)?await this.autoStashOf(now):null;
  const restored=back?await this.restoreAutoStash(back.sha):null;
  // Trocou para a mesma branch (remota cuja local já é a atual): o stash recém-feito volta, não fica guardado.
  const kept=stashed&&!(restored&&restored.sha===stashed.sha&&!restored.kept)?stashed:null;
  return Object.assign(out,{stashed:kept,restored,conflicts:restored?.conflicts||[]});
 });}
 // Checkout "inteligente": branch remota com local de mesmo nome troca para a local
 // (e adianta até o remoto quando dá), em vez de recusar.
 async switchUnlocked(name){
  const s=await this.status();const target=s.branches.find(b=>b.name===name);
  if(!target)throw new GitError('Branch não encontrada.');
  if(s.merging)throw new GitError('Conclua ou aborte o merge em andamento antes de trocar de branch.',409);
  if(s.files.some(f=>!f.untracked))throw new GitError('Há alterações locais. Faça commit ou organize os arquivos antes de trocar de branch.',409);
  if(!target.remote){
   if(target.name===s.branch)return reply(msg('Você já está em {name}.'),{name},{branch:name});
   await this.git(['switch','--',name],{audit:true});return reply(msg('Agora em {name}.'),{name},{branch:name});
  }
  const local=this.localNameOf(name,s.remotes);
  if(!local)throw new GitError('Referência remota inválida.');
  const remoteRef='refs/remotes/'+name;
  if(!s.branches.some(b=>!b.remote&&b.name===local)){
   await this.git(['check-ref-format','--branch',local]);
   await this.git(['switch','--track','-c',local,remoteRef],{audit:true});
   return reply(msg('Branch {branch} criada a partir de {name}.'),{branch:local,name},{branch:local});
  }
  if(s.branch!==local)await this.git(['switch','--',local],{audit:true});
  const behind=Number((await this.git(['rev-list','--count',`HEAD..${remoteRef}`])).trim());
  if(!behind)return reply(msg('Agora em {branch}, em dia com {name}.'),{branch:local,name},{branch:local});
  if(await this.isAncestor('HEAD',remoteRef)){
   await this.git(['merge','--ff-only',remoteRef],{audit:true});
   return reply(behind===1?msg('Agora em {branch}, atualizada com {n} commit de {name}.'):msg('Agora em {branch}, atualizada com {n} commits de {name}.'),{branch:local,n:behind,name},{branch:local});
  }
  return reply(behind===1?msg('Agora em {branch}. Ela e {name} divergiram ({n} commit só no remoto): arraste {name} sobre {branch} para fazer o merge.'):msg('Agora em {branch}. Ela e {name} divergiram ({n} commits só no remoto): arraste {name} sobre {branch} para fazer o merge.'),{branch:local,n:behind,name},{branch:local,warning:true});
 }
 localNameOf(name,remotes){const r=[...remotes].sort((a,b)=>b.length-a.length).find(r=>name.startsWith(r+'/'));return r?name.slice(r.length+1):'';}
 // ---- Voltar a branch local para a origem ----
 // Duplo clique em origin/x quando a x local tem commits que não estão lá: a interface pergunta antes
 // (resetPreview mostra o que sai da branch) e, confirmado, resetToRemote leva x para origin/x.
 async resetPreview({to}={}){
  const s=await this.status();const target=s.branches.find(b=>b.remote&&b.name===to);
  if(!target)throw new GitError('Branch não encontrada.');
  const branch=this.localNameOf(to,s.remotes);const local=branch?s.branches.find(b=>!b.remote&&b.name===branch):null;
  if(!local)return {branch:branch||null,to,ahead:0,behind:0,commits:[]};
  const [ahead,behind]=(await this.git(['rev-list','--left-right','--count',`${local.sha}...${target.sha}`])).trim().split(/\s+/).map(Number);
  const commits=ahead?(await this.git(['log','-n','10','--format=%H%x00%s',`${target.sha}..${local.sha}`])).split('\n').filter(Boolean).map(l=>{const [sha,subject]=l.split('\0');return {sha,subject};}):[];
  return {branch,to,sha:local.sha,toSha:target.sha,ahead,behind,commits,current:s.branch===branch,dirty:s.files.some(f=>!f.untracked),merging:!!s.merging};
 }
 // expected: o commit da local quando o aviso foi mostrado. Se ela andou depois disso, recusa em vez de
 // descartar commits que a pessoa não viu. Usa reset --keep: com o WIP limpo é igual ao --hard, mas não
 // apaga arquivo não rastreado que estiver no caminho de um arquivo da origem.
 async resetToRemote({branch,to,expected}={}){return this.mutate(async()=>{
  const s=await this.status();
  if(s.merging)throw new GitError('Conclua ou aborte o merge em andamento primeiro.',409);
  const target=s.branches.find(b=>b.remote&&b.name===to);if(!target)throw new GitError('Branch não encontrada.');
  if(typeof branch!=='string'||this.localNameOf(to,s.remotes)!==branch)throw new GitError('Referência remota inválida.');
  const local=s.branches.find(b=>!b.remote&&b.name===branch);if(!local)throw new GitError('Branch local não encontrada.');
  if(expected!==undefined&&local.sha!==expected)throw new GitError('{branch} mudou depois do aviso. Confira de novo antes de voltar para {to}.',409,{branch,to});
  if(s.files.some(f=>!f.untracked))throw new GitError('Há alterações não commitadas. Descarte ou guarde no stash antes de voltar {branch} para {to}.',409,{branch,to});
  if(local.sha===target.sha&&s.branch===branch)return reply(msg('{branch} já está igual a {to}.'),{branch,to});
  const lost=Number((await this.git(['rev-list','--count',`${target.sha}..${local.sha}`])).trim());
  if(s.branch!==branch)await this.git(['switch','--',branch],{audit:true});
  await this.git(['reset','--keep',target.sha],{audit:true});
  const reset={branch,from:local.sha,to:target.sha};
  if(!lost)return reply(msg('Agora em {branch}, igual a {to}.'),{branch,to},{reset});
  return reply(lost===1?msg('{branch} voltou para {to}: {n} commit local saiu da branch. Dá para desfazer.'):msg('{branch} voltou para {to}: {n} commits locais saíram da branch. Dá para desfazer.'),{branch,to,n:lost},{reset});
 });}
 // Desfaz o reset acima: a branch volta para o commit em que estava, se ninguém a mexeu desde então.
 async undoReset({branch,from,to}={}){return this.mutate(async()=>{
  if(typeof from!=='string'||!/^[a-f0-9]{40,64}$/.test(from)||typeof to!=='string'||!/^[a-f0-9]{40,64}$/.test(to))throw new GitError('Commit de origem inválido.');
  const s=await this.status();
  const local=s.branches.find(b=>!b.remote&&b.name===branch);if(!local)throw new GitError('Branch local não encontrada.');
  if(local.sha!==to)throw new GitError('{branch} mudou depois do reset, então não dá para desfazer automaticamente. O commit anterior era {sha}.',409,{branch,sha:from.slice(0,10)});
  await this.git(['cat-file','-e',from+'^{commit}']).catch(()=>{throw new GitError('Commit de origem não encontrado.');});
  if(s.branch===branch){
   if(s.merging)throw new GitError('Conclua ou aborte o merge em andamento primeiro.',409);
   if(s.files.some(f=>!f.untracked))throw new GitError('Há alterações não commitadas. Descarte ou guarde no stash antes de desfazer.',409);
   await this.git(['reset','--keep',from],{audit:true});
  }else await this.git(['update-ref','-m','GitBriar: desfaz reset','refs/heads/'+branch,from,to],{audit:true});
  return reply(msg('{branch} voltou para onde estava.'),{branch});
 });}
 async isAncestor(a,b){try{await this.git(['merge-base','--is-ancestor',a,b]);return true;}catch{return false;}}
 // Último fetch: o do Briar ou, se não houver, a data do FETCH_HEAD (fetch feito no terminal também conta).
 async fetchDate(){let date=this.lastFetch;try{const fp=(await this.git(['rev-parse','--git-path','FETCH_HEAD'])).trim();const m=(await stat(path.resolve(this.root,fp))).mtime.toISOString();if(!date||m>date)date=m;}catch{}return date;}
 async fetchRemote(){const s=await this.status();return s.remote&&s.remote!=='.'?s.remote:s.remotes.includes('origin')?'origin':s.remotes[0]||null;}
 async fetch(){return this.mutate(async()=>{const remote=await this.fetchRemote();if(!remote)throw new GitError('Este clone não tem remoto configurado.');const result=await this.git(['fetch','--prune','--',remote],{audit:true,timeout:90000});this.lastFetch=new Date().toISOString();this.auto.error=null;this.auto.failedAt=0;return result;});}
 // Fetch automático (foco da janela, troca de aba, timer). Silencioso: não entra no histórico de
 // comandos, nunca abre pedido de senha/passphrase e respeita um intervalo mínimo desde o último
 // fetch. Se falhar (sem rede, sem credencial), espera alguns minutos antes de tentar de novo.
 async autoFetch({minAge=60000,retryAfter=300000}={}){
  if(this.auto.running)return {skipped:'running'};
  if(Date.now()-this.auto.failedAt<retryAfter)return {skipped:'backoff'};
  const last=await this.fetchDate();if(last&&Date.now()-Date.parse(last)<minAge)return {skipped:'recent'};
  const run=this.mutate(async()=>{
   const remote=await this.fetchRemote();if(!remote)return {skipped:'no-remote'};
   const before=await this.git(['for-each-ref','--format=%(refname) %(objectname)','refs/remotes/','refs/tags/']);
   try{await this.git(['fetch','--prune','--',remote],{timeout:30000,env:{SSH_ASKPASS_REQUIRE:'never',GCM_INTERACTIVE:'never',GIT_ASKPASS:'',SSH_ASKPASS:''}});}
   catch(e){this.auto.failedAt=Date.now();this.auto.error=e.message.trim().split('\n').filter(Boolean).pop()||msg('Falha no fetch automático.');return {error:this.auto.error};}
   this.lastFetch=new Date().toISOString();this.auto.failedAt=0;this.auto.error=null;
   const after=await this.git(['for-each-ref','--format=%(refname) %(objectname)','refs/remotes/','refs/tags/']);
   return {fetched:true,changed:before!==after};
  });
  this.auto.running=run;try{return await run;}finally{this.auto.running=null;}
 }
 async pull({mode='ff',autoStash=false}={}){return this.mutate(async()=>{
  const s=await this.status();
  if(s.merging)throw new GitError('Conclua ou aborte o merge em andamento antes do pull.',409);
  if(!autoStash&&s.files.some(f=>!f.untracked))throw new GitError('Faça commit das alterações antes de atualizar a branch.',409);
  if(!s.upstream||!s.remote||s.remote==='.')throw new GitError('A branch precisa acompanhar um remoto. Faça push primeiro para criar o upstream.');
  return this.aroundWip(s,async()=>{
  if(mode==='merge'){
   try{const out=await this.git(['pull','--no-rebase','--no-edit'],{audit:true,timeout:120000});this.lastFetch=new Date().toISOString();return {output:out,conflicts:[]};}
   catch(e){this.lastFetch=new Date().toISOString();const conflicts=(await this.files()).filter(f=>f.conflicted).map(f=>f.path);if(conflicts.length)return {output:e.message,conflicts};throw e;}
  }
  try{const result=await this.git(['pull','--ff-only'],{audit:true,timeout:120000});this.lastFetch=new Date().toISOString();return {output:result,conflicts:[]};}
  catch(e){if(/fast-forward|diverg/i.test(e.message))throw new GitError('As branches divergiram: há commits locais e remotos. Use "Pull com merge" para integrar.',409);throw e;}
 });});}
 // Pasta do Git desta árvore de trabalho (MERGE_HEAD, CHERRY_PICK_HEAD e rebase-merge ficam nela).
 async gitDir(){return this._gitDir??=(await this.git(['rev-parse','--absolute-git-dir'])).trim();}
 // Operação parada no meio (quase sempre por conflito): merge, cherry-pick, revert ou rebase.
 // kind diz qual. source é o lado que chega (rótulo "RECEBIDA" no editor de conflitos); ours, quando
 // existe, o rótulo da "SUA VERSÃO" (no rebase, a base onde os commits estão sendo reaplicados).
 async mergeState(){
  const dir=await this.gitDir();
  const exists=async name=>{try{await stat(path.join(dir,name));return true;}catch{return false;}};
  const text=async name=>{try{return await readFile(path.join(dir,name),'utf8');}catch{return '';}};
  const clean=t=>t.split('\n').filter(l=>!l.startsWith('#')).join('\n').trim();
  const label=async sha=>sha?`${sha.slice(0,7)} ${(await this.git(['log','-1','--format=%s',sha],{allow:[0,128]})).trim()}`.trim():null;
  for(const kind of ['rebase-merge','rebase-apply']){
   if(!await exists(kind))continue;
   const merge=kind==='rebase-merge',read=async f=>(await text(path.join(kind,f))).trim();
   const onto=await read('onto');
   const stopped=(await this.git(['rev-parse','--verify','--quiet','REBASE_HEAD'],{allow:[0,1]})).trim()||await read(merge?'stopped-sha':'original-commit');
   const ontoName=onto?(await this.git(['for-each-ref','--points-at',onto,'--format=%(refname:short)','refs/heads/','refs/remotes/'],{allow:[0,128]})).split('\n').find(Boolean)||onto.slice(0,7):null;
   const message=clean(await read('message'))||(stopped?clean(await this.git(['log','-1','--format=%B',stopped],{allow:[0,128]})):'');
   return {kind:'rebase',message:message||'Rebase',source:await label(stopped),ours:ontoName,branch:(await read('head-name')).replace(/^refs\/heads\//,'')||null,step:Number(await read(merge?'msgnum':'next'))||0,total:Number(await read(merge?'end':'last'))||0};
  }
  for(const [kind,ref] of [['cherry-pick','CHERRY_PICK_HEAD'],['revert','REVERT_HEAD']]){
   if(!await exists(ref))continue;
   const sha=(await this.git(['rev-parse','--verify','--quiet',ref],{allow:[0,1]})).trim()||null;
   return {kind,message:clean(await text('MERGE_MSG'))||(kind==='revert'?'Revert':'Cherry-pick'),source:await label(sha),sha};
  }
  if(!await exists('MERGE_HEAD'))return null;
  const message=clean(await text('MERGE_MSG'));
  const m=/^Merge (?:remote-tracking )?branch(?:es)? '([^']+)'/.exec(message);
  return {kind:'merge',message:message||'Merge',source:m?m[1]:null};
 }
 // Lista dos arquivos em conflito depois de um comando que falhou; sem conflito, o erro original segue.
 async stoppedWith(error){const list=(await this.files()).filter(f=>f.conflicted).map(f=>f.path);if(!list.length)throw error;return list;}
 async validBranchName(name){
  if(typeof name!=='string')throw new GitError('Nome de branch inválido.');
  const clean=name.trim();
  if(!clean||clean.length>200||clean.startsWith('-')||clean.includes('\0'))throw new GitError('Nome de branch inválido.');
  try{await this.git(['check-ref-format','--branch',clean]);}catch{throw new GitError('Nome de branch inválido para o Git (evite espaços, "..", "~", "^", ":" e "?").');}
  return clean;
 }
 async resolveRef(name){
  const s=await this.status();
  const target=s.branches.find(b=>b.name===name);
  if(!target)throw new GitError('Branch não encontrada.');
  return {s,target,ref:name.startsWith('-')?(target.remote?'refs/remotes/':'refs/heads/')+name:name};
 }
 async createBranch({name,from,checkout=true}={}){return this.mutate(async()=>{
  const clean=await this.validBranchName(name);
  const s=await this.status();
  if(s.merging)throw new GitError('Conclua ou aborte o merge em andamento primeiro.',409);
  if(s.branches.some(b=>!b.remote&&b.name===clean))throw new GitError('A branch {name} já existe.',400,{name:clean});
  let start=s.head;
  if(from){if(typeof from!=='string'||!/^[a-f0-9]{40,64}$/.test(from))throw new GitError('Commit de origem inválido.');start=from;}
  if(!start)throw new GitError('Crie o primeiro commit antes de criar branches.');
  await this.git(['cat-file','-e',start+'^{commit}']).catch(()=>{throw new GitError('Commit de origem não encontrado.');});
  if(checkout)return this.git(['switch','-c',clean,start],{audit:true});
  return this.git(['branch',clean,start],{audit:true});
 });}
 // Destino do merge: a branch atual ou outra (arrastar e soltar). Destino remoto vira a branch local equivalente.
 async mergeDestination(s,into){
  if(!into||into===s.branch)return {name:s.branch,ref:'HEAD',needsCheckout:false,remote:false};
  const t=s.branches.find(b=>b.name===into);
  if(!t)throw new GitError('Branch de destino não encontrada.');
  if(!t.remote)return {name:t.name,ref:'refs/heads/'+t.name,needsCheckout:true,remote:false};
  const local=this.localNameOf(t.name,s.remotes);
  if(!local)throw new GitError('Referência remota inválida.');
  const localRef='refs/heads/'+local;const exists=s.branches.some(b=>!b.remote&&b.name===local);
  const ref=exists&&!(await this.isAncestor(localRef,'refs/remotes/'+t.name))?localRef:'refs/remotes/'+t.name;
  return {name:local,ref,needsCheckout:local!==s.branch,remote:true};
 }
 // Fast-forward "no lugar": o destino é uma branch local que não é a atual e está atrás do que vem,
 // na mesma linha. Basta mover o ponteiro, sem checkout e sem mexer nos arquivos do WIP.
 async ffInPlace(s,dest,sha){
  if(!dest.name||dest.name===s.branch)return null;
  const local=s.branches.find(b=>!b.remote&&b.name===dest.name);
  if(!local||local.sha===sha)return null;
  return await this.isAncestor(local.sha,sha)?local:null;
 }
 // Devolve quantos commits a branch andou.
 async moveBranch(local,sha,label){
  const n=Number((await this.git(['rev-list','--count',`${local.sha}..${sha}`])).trim());
  // update-ref com o valor antigo: se a branch mudou nesse meio-tempo, o Git recusa em vez de perder commits.
  await this.git(['update-ref','-m',`GitBriar: fast-forward até ${label}`,'refs/heads/'+local.name,sha,local.sha],{audit:true});
  return n;
 }
 async mergePreview({branch,into}={}){
  const {s,target}=await this.resolveRef(branch);
  if(!s.head)throw new GitError('Não há commits nesta branch.');
  const dest=await this.mergeDestination(s,into);
  if(!dest.name)throw new GitError('Selecione uma branch (não HEAD destacado) como destino.');
  if(!target.remote&&target.name===dest.name)throw new GitError('{name} já é o destino. Para levar {name} ao remoto, use Push.',400,{name:target.name});
  // fastForward diz se o fast-forward é possível (o destino só está atrás, na mesma linha); quem escolhe é o usuário.
  // inPlace: o fast-forward seria só mover o ponteiro de outra branch, sem checkout. needsCheckout vale para o merge.
  const ff=await this.ffInPlace(s,dest,target.sha);
  if(ff){const n=Number((await this.git(['rev-list','--count',`${ff.sha}..${target.sha}`])).trim());return {branch:target.name,current:s.branch,into:dest.name,needsCheckout:dest.needsCheckout,intoRemote:dest.remote,incoming:n,fastForward:true,inPlace:true,conflicts:[]};}
  const destination=(await this.git(['rev-parse','--verify',dest.ref])).trim();
  const analysis=await simulateMerge(this,target.sha,destination);
  if(analysis.state==='unrelated')throw new GitError('As branches não têm ancestral comum neste clone.',409);
  const fastForward=analysis.state==='fast-forward'&&!dest.needsCheckout&&dest.name===s.branch;
  return {branch:target.name,current:s.branch,into:dest.name,needsCheckout:dest.needsCheckout,intoRemote:dest.remote,incoming:analysis.incoming,fastForward,hasConflicts:analysis.state==='conflict',conflicts:analysis.files.map(f=>f.path)};
 }
 // mode 'merge' (padrão): sempre um merge de verdade, com commit de merge (--no-ff), mesmo quando daria para só avançar.
 // mode 'ff': só fast-forward; se as branches divergiram, recusa em vez de cair num merge.
 // autoStash: com WIP, guarda num stash antes. Merge na branch atual: o stash volta ao WIP logo depois
 // (ou quando o merge com conflito for concluído). Merge em outra branch: o stash fica ligado à de origem.
 async merge({branch,into,mode='merge',autoStash=false}={}){return this.mutate(async()=>{
  let {s,target,ref}=await this.resolveRef(branch);
  if(s.merging)throw new GitError('Já existe um merge em andamento. Conclua ou aborte primeiro.',409);
  const dest=await this.mergeDestination(s,into);
  if(!dest.name)throw new GitError('Selecione uma branch (não HEAD destacado) antes do merge.');
  if(!target.remote&&target.name===dest.name)throw new GitError('Não é possível fazer merge de uma branch nela mesma.');
  if(mode==='ff')return this.fastForwardMerge(s,dest,target,ref);
  const dirty=s.files.some(f=>!f.untracked);
  if(dirty&&!autoStash)throw new GitError('Faça commit das alterações locais antes do merge.',409);
  const stashed=dirty?await this.autoStash(s):null;
  const away=dest.needsCheckout||dest.remote;
  if(away){
   try{await this.switchUnlocked(into);}catch(e){if(stashed)await this.restoreAutoStash(stashed.sha);throw e;}
   ({s,target,ref}=await this.resolveRef(branch));
  }
  // Volta ao WIP depois do merge o stash da branch do merge: o recém-feito, se o merge é nela, ou o que
  // ela já tinha guardado, se o merge fez checkout dela. O stash de outra branch espera o checkout dela.
  const own=stashed&&stashed.branch===dest.name;
  const here=own?stashed:away&&autoStash?await this.autoStashOf(dest.name):null;
  const extra={stashed:own?null:stashed};
  let output;
  try{output=await this.git(['merge','--no-ff','--no-edit',ref],{audit:true,timeout:60000});}
  catch(e){
   const conflicts=(await this.files()).filter(f=>f.conflicted).map(f=>f.path);
   if(conflicts.length){if(here)await this.setPending({sha:here.sha,branch:dest.name});return {output:e.message,conflicts,into:dest.name,...extra,waiting:here};}
   if(here)await this.restoreAutoStash(here.sha);
   throw e;
  }
  const restored=here?await this.restoreAutoStash(here.sha):null;
  return {output,conflicts:restored?.conflicts||[],into:dest.name,...extra,restored};
 });}
 async fastForwardMerge(s,dest,target,ref){
  const ff=await this.ffInPlace(s,dest,target.sha);
  if(ff){const n=await this.moveBranch(ff,target.sha,target.name);return reply(n===1?msg('{branch} avançou {n} commit até {to} (fast-forward). Você continua em {current}.'):msg('{branch} avançou {n} commits até {to} (fast-forward). Você continua em {current}.'),{branch:ff.name,n,to:target.name,current:s.branch||'HEAD'},{output:'',conflicts:[],into:dest.name,fastForward:true});}
  // Branch atual atrás, na mesma linha: --ff-only funciona com WIP (o Git só recusa se for sobrescrever algum arquivo).
  if(dest.name===s.branch&&await this.isAncestor('HEAD',target.sha)){const output=await this.git(['merge','--ff-only',ref],{audit:true,timeout:60000});return {output,conflicts:[],into:dest.name,fastForward:true};}
  throw new GitError('{branch} e {to} divergiram: não dá fast-forward. Faça merge.',409,{branch:dest.name,to:target.name});
 }
 async fastForward({branch,to}={}){return this.mutate(async()=>{
  const s=await this.status();
  const advanced=n=>reply(n===1?msg('{branch} avançou {n} commit até {to} (fast-forward).'):msg('{branch} avançou {n} commits até {to} (fast-forward).'),{branch,n,to});
  const local=s.branches.find(b=>!b.remote&&b.name===branch);if(!local)throw new GitError('Branch local não encontrada.');
  const target=s.branches.find(b=>b.name===to);if(!target)throw new GitError('Referência de destino não encontrada.');
  if(local.sha===target.sha)return reply(msg('{branch} já está em {to}.'),{branch,to});
  if(!await this.isAncestor(local.sha,target.sha))throw new GitError('{branch} e {to} divergiram: não dá fast-forward. Faça merge.',409,{branch,to});
  if(branch===s.branch){
   if(s.merging)throw new GitError('Conclua ou aborte o merge em andamento primeiro.',409);
   const n=Number((await this.git(['rev-list','--count',`HEAD..${target.sha}`])).trim());
   await this.git(['merge','--ff-only',target.sha],{audit:true,timeout:60000});
   return advanced(n);
  }
  return advanced(await this.moveBranch(local,target.sha,to));
 });}
 // Aborta o que estiver parado no meio (merge, cherry-pick, revert ou rebase) e volta ao estado de antes.
 async abortMerge(){return this.mutate(async()=>{
  const op=await this.mergeState();
  if(!op)throw new GitError('Não há merge em andamento.');
  await this.git([op.kind,'--abort'],{audit:true,timeout:60000});
  return this.afterOperation({message:{merge:msg('Merge abortado. Branch restaurada.'),'cherry-pick':msg('Cherry-pick abortado. Branch restaurada.'),revert:msg('Revert abortado. Branch restaurada.'),rebase:msg('Rebase abortado. Branch restaurada.')}[op.kind]});
 });}
 // Pula o commit que parou (cherry-pick, revert ou rebase): ele fica de fora e a operação segue.
 async skipOperation(){return this.mutate(async()=>{
  const op=await this.mergeState();
  if(!op||op.kind==='merge')throw new GitError('Não há cherry-pick, revert ou rebase parado para pular.');
  if(op.kind==='rebase')return this.afterOperation(await this.rebaseStep(['rebase','--skip'],op.branch));
  await this.git([op.kind,'--skip'],{audit:true,timeout:60000,env:{GIT_EDITOR:'true'}});
  return this.afterOperation({message:op.kind==='revert'?msg('Revert pulado: nada mudou.'):msg('Cherry-pick pulado: nada mudou.'),conflicts:[]});
 });}
 // ---- Ferramentas avançadas (menu do botão direito em branch e commit) ----
 async commitInfo(sha){
  if(typeof sha!=='string'||!/^[a-f0-9]{40,64}$/.test(sha))throw new GitError('Commit inválido.');
  const raw=(await this.git(['log','-1','--format=%P%x00%s',sha,'--'],{allow:[0,128]})).replace(/\n$/,'');
  if(!raw)throw new GitError('Commit não encontrado.');
  const [parents,subject]=raw.split('\0');
  return {sha,short:sha.slice(0,7),parents:parents.split(' ').filter(Boolean),subject};
 }
 // Cherry-pick, revert e rebase pedem uma branch e o WIP limpo (arquivos novos não contam), a não ser
 // com autoStash: aí o WIP vai para um stash automático e volta no fim (aroundWip).
 async readyFor(clean=true){
  const s=await this.status();
  if(s.merging)throw new GitError('Conclua ou aborte o {kind} em andamento primeiro.',409,{kind:s.merging.kind});
  if(!s.branch)throw new GitError('Faça checkout de uma branch antes: o HEAD está destacado.');
  if(clean&&s.files.some(f=>!f.untracked))throw new GitError('Faça commit ou stash das alterações locais antes.',409);
  return s;
 }
 // Copia um commit (de outra branch) para a atual. Em commit de merge, usa o primeiro pai como base (-m 1).
 async cherryPick({sha,autoStash=false}={}){return this.mutate(async()=>{
  const c=await this.commitInfo(sha);const s=await this.readyFor(!autoStash);
  if(await this.isAncestor(c.sha,'HEAD'))throw new GitError('{sha} já está em {branch}.',409,{sha:c.short,branch:s.branch});
  return this.aroundWip(s,async()=>{
  try{await this.git(['cherry-pick',...(c.parents.length>1?['-m','1']:[]),c.sha],{audit:true,timeout:60000});}
  catch(e){
   if(!(await this.files()).some(f=>f.conflicted)&&(await this.mergeState())?.kind==='cherry-pick'){
    await this.git(['cherry-pick','--abort'],{audit:true}).catch(()=>{});
    throw new GitError('As alterações de {sha} já estão em {branch}: o cherry-pick ficaria vazio.',409,{sha:c.short,branch:s.branch});
   }
   const conflicts=await this.stoppedWith(e);
   return reply(conflicts.length===1?msg('O cherry-pick de {sha} parou com conflito em {n} arquivo.'):msg('O cherry-pick de {sha} parou com conflito em {n} arquivos.'),{sha:c.short,n:conflicts.length},{conflicts});
  }
  return reply(msg('{sha} copiado para {branch} (cherry-pick).'),{sha:c.short,branch:s.branch},{conflicts:[],undo:{branch:s.branch,from:s.head,to:await this.head(),mode:'hard'}});
 });});}
 // Cria um commit que desfaz o commit escolhido (que precisa estar na branch atual).
 async revert({sha,autoStash=false}={}){return this.mutate(async()=>{
  const c=await this.commitInfo(sha);const s=await this.readyFor(!autoStash);
  if(!await this.isAncestor(c.sha,'HEAD'))throw new GitError('{sha} não está em {branch}: só dá para reverter commits da branch atual.',409,{sha:c.short,branch:s.branch});
  return this.aroundWip(s,async()=>{
  try{await this.git(['revert','--no-edit',...(c.parents.length>1?['-m','1']:[]),c.sha],{audit:true,timeout:60000});}
  catch(e){
   if(!(await this.files()).some(f=>f.conflicted)&&(await this.mergeState())?.kind==='revert'){
    await this.git(['revert','--abort'],{audit:true}).catch(()=>{});
    throw new GitError('Reverter {sha} não muda nada em {branch}: as alterações dele já foram desfeitas.',409,{sha:c.short,branch:s.branch});
   }
   const conflicts=await this.stoppedWith(e);
   return reply(conflicts.length===1?msg('O revert de {sha} parou com conflito em {n} arquivo.'):msg('O revert de {sha} parou com conflito em {n} arquivos.'),{sha:c.short,n:conflicts.length},{conflicts});
  }
  return reply(msg('{sha} revertido em {branch}: um commit novo desfaz as alterações dele.'),{sha:c.short,branch:s.branch},{conflicts:[],undo:{branch:s.branch,from:s.head,to:await this.head(),mode:'hard'}});
 });});}
 // Move a branch atual para outro commit. soft: o que sai fica no próximo commit; mixed: fica no WIP;
 // hard: os arquivos ficam como no commit (o WIP de antes vai para um stash, para dar para desfazer).
 async reset({sha,mode='mixed'}={}){return this.mutate(async()=>{
  if(!['soft','mixed','hard'].includes(mode))throw new GitError('Modo de reset inválido.');
  const c=await this.commitInfo(sha);const s=await this.status();
  if(s.merging)throw new GitError('Conclua ou aborte o {kind} em andamento primeiro.',409,{kind:s.merging.kind});
  if(!s.branch)throw new GitError('Faça checkout de uma branch antes: o HEAD está destacado.');
  if(c.sha===s.head)throw new GitError('{branch} já está em {sha}.',400,{branch:s.branch,sha:c.short});
  let stash=null;
  if(mode==='hard'&&s.files.some(f=>!f.untracked)){
   const before=await this.stashTop();
   await this.git(['stash','push','-m',`GitBriar: antes do reset de ${s.branch} para ${c.short}`],{audit:true,literal:false});
   stash=await this.stashTop();if(stash===before)stash=null;
  }
  await this.git(['reset',`--${mode}`,c.sha,'--'],{audit:true});
  const text={soft:msg('{branch} agora aponta para {sha}. O que saiu ficou no próximo commit.'),mixed:msg('{branch} agora aponta para {sha}. O que saiu ficou no WIP.'),hard:stash?msg('{branch} agora aponta para {sha}. As alterações que estavam no WIP foram guardadas num stash.'):msg('{branch} agora aponta para {sha}, com os arquivos como nesse commit.')}[mode];
  return reply(text,{branch:s.branch,sha:c.short},{undo:{branch:s.branch,from:s.head,to:c.sha,mode,stash}});
 });}
 // Desfaz reset, cherry-pick, revert ou rebase recém-feitos: a branch volta para onde estava, se nada mudou desde então.
 async undoMove({branch,from,to,mode,stash,autoStash=false}={}){return this.mutate(async()=>{
  const hex=v=>typeof v==='string'&&/^[a-f0-9]{40,64}$/.test(v);
  if(typeof branch!=='string'||!hex(from)||!hex(to)||!['soft','mixed','hard'].includes(mode)||(stash!=null&&!hex(stash)))throw new GitError('Nada para desfazer.');
  const s=await this.status();
  if(s.merging)throw new GitError('Conclua ou aborte o {kind} em andamento primeiro.',409,{kind:s.merging.kind});
  if(s.branch!==branch||s.head!==to)throw new GitError('{branch} mudou depois disso: não dá mais para desfazer automaticamente.',409,{branch});
  if(mode==='hard'&&!autoStash&&s.files.some(f=>!f.untracked))throw new GitError('Há alterações novas no WIP. Faça commit ou stash delas antes de desfazer.',409);
  await this.git(['cat-file','-e',from+'^{commit}']).catch(()=>{throw new GitError('O commit de antes não existe mais neste clone.',409);});
  const run=async()=>{
  await this.git(['reset',`--${mode}`,from,'--'],{audit:true});
  if(stash){
   const n=(await this.stashes()).findIndex(x=>x.sha===stash);
   if(n>=0){
    try{await this.git(['stash','apply','--index',`stash@{${n}}`],{audit:true});}
    catch{throw new GitError('{branch} voltou para {sha}, mas as alterações guardadas não voltaram sozinhas. Elas continuam no stash.',409,{branch,sha:from.slice(0,7)});}
    await this.git(['stash','drop',`stash@{${n}}`],{audit:true});
   }
  }
  return reply(msg('Desfeito: {branch} voltou para {sha}.'),{branch,sha:from.slice(0,7)});
  };
  return mode==='hard'?this.aroundWip(s,run):run();
 });}
 // Rebase da branch atual sobre outra: quantos commits serão reaplicados, quantos já estão publicados
 // (reescrevê-los exige push forçado depois) e os arquivos com conflito provável.
 async rebasePreview({onto}={}){
  const {s,target}=await this.resolveRef(onto);
  if(!s.branch)throw new GitError('Faça checkout de uma branch antes: o HEAD está destacado.');
  if(!target.remote&&target.name===s.branch)throw new GitError('Não dá para fazer rebase de uma branch sobre ela mesma.');
  const count=async(...args)=>Number((await this.git(['rev-list','--count',...args])).trim());
  const replay=await count('--no-merges',`${target.sha}..HEAD`);
  const incoming=await count(`HEAD..${target.sha}`);
  const local=replay?await count('--no-merges',`${target.sha}..HEAD`,'--not','--remotes'):0;
  let conflicts=[];
  if(replay&&incoming){const analysis=await simulateMerge(this,s.head,target.sha);if(analysis.state==='unrelated')throw new GitError('As branches não têm ancestral comum neste clone.',409);conflicts=analysis.files.map(f=>f.path);}
  return {branch:s.branch,onto:target.name,replay,incoming,published:replay-local,conflicts};
 }
 async rebase({onto,autoStash=false}={}){return this.mutate(async()=>{
  const {target,ref}=await this.resolveRef(onto);const s=await this.readyFor(!autoStash);
  if(!target.remote&&target.name===s.branch)throw new GitError('Não dá para fazer rebase de uma branch sobre ela mesma.');
  if(await this.isAncestor(target.sha,'HEAD'))throw new GitError('{branch} já contém {onto}: não há nada para reaplicar.',409,{branch:s.branch,onto:target.name});
  return this.aroundWip(s,async()=>{
  try{await this.git(['rebase',ref],{audit:true,timeout:120000,env:{GIT_EDITOR:'true'}});}
  catch(e){
   if(!(await this.files()).some(f=>f.conflicted)&&(await this.mergeState())?.kind==='rebase')await this.git(['rebase','--abort'],{audit:true}).catch(()=>{});
   const conflicts=await this.stoppedWith(e);
   return reply(conflicts.length===1?msg('O rebase parou com conflito em {n} arquivo.'):msg('O rebase parou com conflito em {n} arquivos.'),{n:conflicts.length},{conflicts});
  }
  return reply(msg('{branch} agora está sobre {onto} (rebase).'),{branch:s.branch,onto:target.name},{conflicts:[],undo:{branch:s.branch,from:s.head,to:await this.head(),mode:'hard'}});
 });});}
 // Acompanhar (ou parar de acompanhar) uma branch remota, sem mexer em commits.
 async setUpstream({branch,upstream}={}){return this.mutate(async()=>{
  const s=await this.status();
  if(typeof branch!=='string'||branch.startsWith('-')||!s.branches.some(b=>!b.remote&&b.name===branch))throw new GitError('Branch local não encontrada.');
  if(!upstream){await this.git(['branch','--unset-upstream',branch],{audit:true});return reply(msg('{branch} não acompanha mais um remoto.'),{branch});}
  if(typeof upstream!=='string'||!s.branches.some(b=>b.remote&&b.name===upstream))throw new GitError('Branch remota não encontrada.');
  await this.git(['branch','--set-upstream-to=refs/remotes/'+upstream,branch],{audit:true});
  return reply(msg('{branch} agora acompanha {upstream}.'),{branch,upstream});
 });}
 async renameBranch({branch,name}={}){return this.mutate(async()=>{
  const s=await this.status();
  if(s.merging)throw new GitError('Conclua ou aborte o {kind} em andamento primeiro.',409,{kind:s.merging.kind});
  const b=s.branches.find(x=>!x.remote&&x.name===branch);if(!b)throw new GitError('Branch local não encontrada.');
  const clean=await this.validBranchName(name);
  if(clean===branch)throw new GitError('Escolha um nome diferente do atual.');
  if(s.branches.some(x=>!x.remote&&x.name===clean))throw new GitError('A branch {name} já existe.',400,{name:clean});
  await this.git(['branch','-m','--',branch,clean],{audit:true});
  return b.upstream?reply(msg('{old} agora se chama {name}. No remoto continua {upstream}.'),{old:branch,name:clean,upstream:b.upstream}):reply(msg('{old} agora se chama {name}.'),{old:branch,name:clean});
 });}
 // Checkout de um commit solto (HEAD destacado), para olhar ou testar uma versão antiga.
 // autoStash: o WIP fica guardado na branch de onde se saiu (já em HEAD destacado, ele vai junto).
 async checkoutCommit({sha,autoStash=false}={}){return this.mutate(async()=>{
  const c=await this.commitInfo(sha);const s=await this.status();
  if(s.merging)throw new GitError('Conclua ou aborte o {kind} em andamento primeiro.',409,{kind:s.merging.kind});
  if(!autoStash&&s.files.some(f=>!f.untracked))throw new GitError('Há alterações locais. Faça commit ou organize os arquivos antes de trocar de branch.',409);
  const stashed=autoStash?await this.autoStash(s):null;
  try{await this.git(['switch','--detach',c.sha],{audit:true});}catch(e){if(stashed)await this.restoreAutoStash(stashed.sha);throw e;}
  const out=reply(msg('HEAD destacado em {sha}. Para fazer commits aqui, crie uma branch.'),{sha:c.short});
  if(stashed&&!stashed.branch)return this.withRestored(out,await this.restoreAutoStash(stashed.sha));
  return Object.assign(out,{stashed,conflicts:[]});
 });}
 // Push de uma branch local que não é a atual (a atual usa push()). Nunca força.
 async pushBranch({branch,force=false}={}){return this.mutate(async()=>{
  force=force===true;
  const s=await this.status();
  const b=s.branches.find(x=>!x.remote&&x.name===branch);
  if(!b||branch.startsWith('-'))throw new GitError('Branch local não encontrada.');
  const configured=(await this.git(['config','--get',`branch.${branch}.remote`],{allow:[0,1]})).trim();
  const url=async r=>(await this.git(['remote','get-url','--push',r]).catch(()=>'')).trim();
  if(b.upstream&&configured&&configured!=='.'&&!configured.startsWith('-')){
   if(b.behind&&!force)throw new GitError('{upstream} tem commits que {branch} ainda não tem. Atualize {branch} antes do push.',409,{upstream:b.upstream,branch});
   const merge=(await this.git(['config','--get',`branch.${branch}.merge`],{allow:[0,1]})).trim()||`refs/heads/${branch}`;
   if(force)await this.forcePush(branch,configured,merge);
   else await this.git(['push','--',configured,`refs/heads/${branch}:${merge}`],{audit:true,timeout:120000});
   return {...reply(force?msg('{branch} enviada para {upstream} (push forçado).'):msg('{branch} enviada para {upstream}.'),{branch,upstream:b.upstream}),pushed:{remote:configured,url:await url(configured),ref:merge,sha:b.sha}};
  }
  const remote=s.remotes.includes('origin')?'origin':s.remotes[0];
  if(!remote||remote.startsWith('-'))throw new GitError('Este clone não tem remoto configurado.');
  await this.git(['push','--set-upstream','--',remote,`refs/heads/${branch}:refs/heads/${branch}`],{audit:true,timeout:120000});
  return {...reply(msg('{branch} enviada para {upstream}.'),{branch,upstream:`${remote}/${branch}`}),pushed:{remote,url:await url(remote),ref:`refs/heads/${branch}`,sha:b.sha}};
 });}
 async resolve({path:filename,side,content}={}){return this.mutate(async()=>{
  if(!['ours','theirs','mark','content'].includes(side))throw new GitError('Escolha como resolver o conflito.');
  const files=await this.files();const f=files.find(x=>x.path===filename);
  if(!f||!f.conflicted)throw new GitError('Esse arquivo não está mais em conflito. Atualize a tela.',409);
  const markers=t=>/^(<{7}|>{7})( |$)/m.test(t)||/^={7}\r?$/m.test(t);
  if(side==='content'){
   if(typeof content!=='string'||content.length>2000000||content.includes('\0'))throw new GitError('Conteúdo inválido.');
   if(markers(content))throw new GitError('O resultado ainda contém marcadores de conflito (<<<<<<<, =======, >>>>>>>).');
   const target=path.resolve(this.root,filename);
   if(!target.startsWith(this.root+path.sep))throw new GitError('Arquivo fora do repositório.');
   try{if((await lstat(target)).isSymbolicLink())throw new GitError('Link simbólico em conflito: escolha um dos lados.');}catch(e){if(e instanceof GitError)throw e;}
   await writeFile(target,content);
  }else if(side==='mark'){
   const target=path.resolve(this.root,filename);
   if(!target.startsWith(this.root+path.sep))throw new GitError('Arquivo fora do repositório.');
   try{const text=await readFile(target,'utf8');if(/^(<{7}|>{7}) /m.test(text)||/^={7}$/m.test(text))throw new GitError('O arquivo ainda contém marcadores de conflito (<<<<<<<, =======, >>>>>>>). Edite e salve antes de marcar como resolvido.');}
   catch(e){if(e instanceof GitError)throw e;}
  }else{
   await this.git(['checkout',side==='ours'?'--ours':'--theirs','--',filename],{audit:true}).catch(async e=>{
    if(/does not have/i.test(e.message))return this.git(['rm','--',filename],{audit:true});throw e;});
  }
  return this.git(['add','-A','--',filename],{audit:true});
 });}
 // ---- Worktrees ----
 // As worktrees do repositório, de `git worktree list --porcelain` (a principal vem primeiro; a bare fica de fora).
 // branch: nome curto, ou null com o HEAD destacado; current: é a pasta aberta nesta aba; main: a principal;
 // prunable: a pasta não existe mais. path vem no formato do sistema (no Windows, o Git escreve com barras normais).
 async worktrees(){
  const raw=await this.git(['worktree','list','--porcelain'],{allow:[0,128,129]}).catch(()=>'');
  const list=[];
  for(const block of raw.split(/\n\s*\n/)){
   const lines=block.split('\n').filter(Boolean);if(!lines[0]?.startsWith('worktree '))continue;
   const w={path:path.normalize(lines[0].slice(9)),head:null,branch:null,detached:false,bare:false,locked:false,prunable:false,main:list.length===0,current:false};
   for(const l of lines.slice(1)){
    if(l.startsWith('HEAD '))w.head=/^0+$/.test(l.slice(5))?null:l.slice(5);
    else if(l.startsWith('branch '))w.branch=l.slice(7).replace(/^refs\/heads\//,'');
    else if(l==='detached')w.detached=true;else if(l==='bare')w.bare=true;
    else if(l==='locked'||l.startsWith('locked '))w.locked=true;else if(l==='prunable'||l.startsWith('prunable '))w.prunable=true;
   }
   list.push(w);
  }
  const real=async p=>{try{return await realpath(p);}catch{return path.resolve(p);}};
  // Git anterior ao 2.31 não marca "prunable": confere a pasta no disco.
  for(const w of list){if(!w.prunable&&!w.bare&&!(await lstat(w.path).then(()=>true,()=>false)))w.prunable=true;w.current=!w.prunable&&(await real(w.path))===this.root;}
  return list.filter(w=>!w.bare);
 }
 // Pasta do repositório principal quando esta é uma worktree ligada (o .git dela é um arquivo que aponta para
 // <principal>/.git/worktrees/<nome>); null no próprio repositório principal.
 async mainWorktree(){
  try{
   const [dir,common]=(await this.git(['rev-parse','--absolute-git-dir','--git-common-dir'])).trim().split('\n');
   const real=async p=>{try{return await realpath(p);}catch{return path.resolve(p);}};
   const c=await real(path.resolve(this.root,common));if(await real(dir)===c)return null;
   return path.basename(c)==='.git'?path.dirname(c):c;
  }catch{return null;}
 }
 async findWorktree(p){
  if(typeof p!=='string'||!p||p.includes('\0'))throw new GitError('Worktree não encontrada.');
  const w=(await this.worktrees()).find(x=>x.path===p);if(!w)throw new GitError('Worktree não encontrada.',404);return w;
 }
 // Argumentos para rodar um comando dentro de outra worktree: com dois -C, vale o segundo (caminho absoluto).
 at(w){return ['-C',w.path];}
 // Arquivos não commitados de outra worktree (no -z, renomeado/copiado traz o caminho antigo na entrada seguinte).
 async worktreeFiles(w){if(w.prunable)return 0;const parts=(await this.git([...this.at(w),'status','--porcelain','-z','--untracked-files=all'])).split('\0');let n=0;for(let i=0;i<parts.length;i++){const v=parts[i];if(!v)continue;n++;if(/[RC]/.test(v.slice(0,2)))i++;}return n;}
 // O que a conversão vai fazer: branch atual da worktree (ou nome sugerido, se destacada) e alterações não commitadas.
 async worktreePreview({path:p}={}){
  const w=await this.findWorktree(p);
  const files=await this.worktreeFiles(w).catch(()=>0);
  const taken=new Set((await this.refs()).branches.filter(b=>!b.remote).map(b=>b.name));
  let suggested=null;
  if(!w.branch){const base=path.basename(w.path).replace(/[^\w./-]+/g,'-').replace(/^[-.]+|[-.]+$/g,'')||'worktree';suggested=base;for(let i=2;taken.has(suggested)&&i<100;i++)suggested=`${base}-${i}`;}
  return {...w,files,suggested};
 }
 // Converte uma worktree em branch comum: com o HEAD destacado, cria a branch na ponta dela (e a worktree
 // passa a estar nela); se a worktree já está numa branch, a branch fica como está. Com remove, guarda as
 // alterações não commitadas num stash (compartilhado entre as worktrees) e apaga a pasta da worktree,
 // liberando a branch para checkout aqui. Nunca força: worktree trancada ou com submódulos é recusada pelo Git.
 async convertWorktree({path:p,name,remove=true}={}){return this.mutate(async()=>{
  remove=remove!==false;
  const w=await this.findWorktree(p);
  if(w.main)throw new GitError('A worktree principal é o próprio repositório: não dá para convertê-la.');
  if(w.current)throw new GitError('Esta é a worktree aberta nesta aba. Abra o repositório principal para convertê-la.');
  if(!w.head)throw new GitError('A worktree ainda não tem commits.');
  if(remove&&w.locked)throw new GitError('A worktree está trancada (git worktree lock). Destranque antes de apagar.',409);
  let branch=w.branch,created=false,stashed=false;
  if(!branch){
   const clean=await this.validBranchName(name);
   if((await this.refs()).branches.some(b=>!b.remote&&b.name===clean))throw new GitError('A branch {name} já existe.',400,{name:clean});
   // Pasta que não existe mais: só a branch, no último commit conhecido da worktree.
   if(w.prunable)await this.git(['branch','--',clean,w.head],{audit:true});
   else await this.git([...this.at(w),'switch','-c',clean],{audit:true});
   branch=clean;created=true;
  }else if(!remove)throw new GitError('A worktree já está na branch {branch}. Marque "Apagar a worktree" para liberar a branch.',400,{branch});
  if(remove){
   try{
    if(await this.worktreeFiles(w)){await this.git([...this.at(w),'stash','push','--include-untracked','-m',`Briar: worktree ${path.basename(w.path)}`],{audit:true,literal:false});stashed=true;} // com --literal-pathspecs o -u não limpa os arquivos novos
    await this.git(['worktree','remove','--',w.path],{audit:true});
   }catch(e){
    if(created)throw new GitError('{branch} foi criada, mas a worktree não pôde ser apagada:\n\n{output}',409,{branch,output:e.message});
    throw e;
   }
  }
  const vars={branch,path:w.path};
  if(!remove)return reply(msg('{branch} criada. A worktree continua em {path}, agora nessa branch.'),vars,{branch});
  if(created)return stashed?reply(msg('{branch} criada e worktree apagada. As alterações não commitadas foram guardadas num stash.'),vars,{branch,stashed}):reply(msg('{branch} criada e worktree apagada.'),vars,{branch});
  return stashed?reply(msg('Worktree apagada: {branch} está livre para checkout aqui. As alterações não commitadas foram guardadas num stash.'),vars,{branch,stashed}):reply(msg('Worktree apagada: {branch} está livre para checkout aqui.'),vars,{branch});
 });}
 // Tira o registro de worktrees cuja pasta não existe mais: a do caminho dado, ou todas (git worktree prune).
 // Só mexe nos metadados em .git/worktrees; a branch e os commits ficam, e a branch volta a poder ter checkout.
 async pruneWorktrees({path:p}={}){return this.mutate(async()=>{
  if(p!==undefined){
   const w=await this.findWorktree(p);
   if(!w.prunable)throw new GitError('A pasta da worktree ainda existe: use "Converter worktree em branch" para apagá-la.');
   if(w.locked)throw new GitError('A worktree está trancada (git worktree lock). Destranque antes de apagar.',409);
   await this.git(['worktree','remove','--',w.path],{audit:true});
   return w.branch?reply(msg('Registro da worktree removido: {branch} está livre para checkout aqui.'),{branch:w.branch}):reply(msg('Registro da worktree removido.'));
  }
  const gone=(await this.worktrees()).filter(w=>w.prunable&&!w.locked);
  if(!gone.length)throw new GitError('Nenhuma worktree sem pasta para limpar.');
  await this.git(['worktree','prune','--verbose'],{audit:true});
  const left=new Set((await this.worktrees()).map(w=>w.path));const n=gone.filter(w=>!left.has(w.path)).length;
  return n===1?reply(msg('Registro da worktree removido.')):reply(msg('{n} registros de worktree removidos.'),{n});
 });}
 // ---- Tags e exclusão de branches (menu do botão direito) ----
 defaultRemote(s){const r=s.remote&&s.remote!=='.'?s.remote:s.remotes.includes('origin')?'origin':s.remotes[0];if(!r||r.startsWith('-'))throw new GitError('Este clone não tem remoto configurado.');return r;}
 async validTagName(name){
  if(typeof name!=='string')throw new GitError('Nome de tag inválido.');
  const clean=name.trim();
  if(!clean||clean.length>200||clean.startsWith('-')||clean.includes('\0'))throw new GitError('Nome de tag inválido.');
  try{await this.git(['check-ref-format','refs/tags/'+clean]);}catch{throw new GitError('Nome de tag inválido para o Git (evite espaços, "..", "~", "^", ":" e "?").');}
  return clean;
 }
 async createTag({name,sha,message,push=false}={}){return this.mutate(async()=>{
  const clean=await this.validTagName(name);
  const s=await this.status();
  if(s.tags.some(t=>t.name===clean))throw new GitError('A tag {name} já existe. Escolha outro nome (por exemplo, o próximo número).',409,{name:clean});
  if(typeof sha!=='string'||!/^[a-f0-9]{40,64}$/.test(sha))throw new GitError('Commit da tag inválido.');
  await this.git(['cat-file','-e',sha+'^{commit}']).catch(()=>{throw new GitError('Commit da tag não encontrado.');});
  if(message!==undefined&&(typeof message!=='string'||message.length>10000||message.includes('\0')))throw new GitError('Mensagem da tag inválida.');
  const text=(message||'').trim();
  await this.git(text?['tag','-a','-m',text,'--',clean,sha]:['tag','--',clean,sha],{audit:true});
  if(!push)return reply(msg('Tag {name} criada (só local).'),{name:clean});
  const remote=this.defaultRemote(s);
  try{await this.git(['push','--',remote,`refs/tags/${clean}`],{audit:true,timeout:120000});}
  catch(e){throw new GitError('A tag {name} foi criada aqui, mas o push para {remote} falhou. Tente de novo pelo botão direito na tag → Push.\n\n{output}',409,{name:clean,remote,output:e.message});}
  return {...reply(msg('Tag {name} criada e enviada para {remote}.'),{name:clean,remote}),pushed:{remote,url:(await this.git(['remote','get-url','--push',remote]).catch(()=>'')).trim(),ref:`refs/tags/${clean}`,sha}};
 });}
 async pushTag(name){return this.mutate(async()=>{
  const s=await this.status();
  if(!s.tags.some(t=>t.name===name))throw new GitError('Tag não encontrada.');
  const remote=this.defaultRemote(s);
  await this.git(['push','--',remote,`refs/tags/${name}`],{audit:true,timeout:120000});
  return {...reply(msg('Tag {name} enviada para {remote}.'),{name,remote}),pushed:{remote,url:(await this.git(['remote','get-url','--push',remote]).catch(()=>'')).trim(),ref:`refs/tags/${name}`,sha:s.tags.find(t=>t.name===name).sha}};
 });}
 async deleteTag({name,local=false,remote=false}={}){return this.mutate(async()=>{
  if(!local&&!remote)throw new GitError('Escolha onde apagar a tag.');
  const s=await this.status();
  if(typeof name!=='string'||!s.tags.some(t=>t.name===name))throw new GitError('Tag não encontrada.');
  let r=null;
  if(remote){r=this.defaultRemote(s);await this.git(['push','--',r,`:refs/tags/${name}`],{audit:true,timeout:120000});}
  if(local)await this.git(['tag','-d','--',name],{audit:true});
  return r&&local?reply(msg('Tag {name} apagada (no {remote} e local).'),{name,remote:r}):r?reply(msg('Tag {name} apagada (no {remote}).'),{name,remote:r}):reply(msg('Tag {name} apagada (local).'),{name});
 });}
 // Apaga a branch local, a remota ou as duas. Se os commits dela não estiverem em nenhuma outra
 // branch (local ou remota), recusa sem "force" para não perder trabalho.
 async deleteBranch({branch,scope='local',force=false}={}){return this.mutate(async()=>{
  if(!['local','remote','both'].includes(scope))throw new GitError('Escolha onde apagar a branch.');
  const s=await this.status();
  const entry=s.branches.find(b=>b.name===branch);
  if(!entry)throw new GitError('Branch não encontrada.');
  let local=null,remote=null;
  if(entry.remote){
   const r=[...s.remotes].sort((a,b)=>b.length-a.length).find(r=>branch.startsWith(r+'/'));
   if(!r)throw new GitError('Referência remota inválida.');
   remote={remote:r,name:branch.slice(r.length+1),full:branch,sha:entry.sha};
   const ln=remote.name;const l=s.branches.find(b=>!b.remote&&b.name===ln);if(l)local={name:ln,sha:l.sha};
  }else{
   local={name:branch,sha:entry.sha};
   const up=(await this.git(['rev-parse','--abbrev-ref','--symbolic-full-name',`refs/heads/${branch}@{upstream}`],{allow:[0,128]})).trim();
   const r=s.remotes.find(r=>up.startsWith(r+'/'))||null;
   const full=r?up:s.remotes.map(r=>`${r}/${branch}`).find(n=>s.branches.some(b=>b.remote&&b.name===n));
   if(full){const rr=s.remotes.find(r=>full.startsWith(r+'/'));const rb=s.branches.find(b=>b.remote&&b.name===full);if(rb)remote={remote:rr,name:full.slice(rr.length+1),full,sha:rb.sha};}
  }
  const delLocal=scope!=='remote',delRemote=scope!=='local';
  if(delLocal&&!local)throw new GitError('Não existe branch local {name}.',400,{name:entry.remote?branch.slice(branch.indexOf('/')+1):branch});
  if(delRemote&&!remote)throw new GitError('A branch {name} não existe no remoto (faça fetch se acabou de ser criada).',400,{name:branch});
  if(delLocal&&local.name===s.branch)throw new GitError('{name} é a branch atual. Faça checkout de outra branch antes de apagá-la.',409,{name:local.name});
  if(delRemote&&remote.name.startsWith('-'))throw new GitError('Nome de branch inválido.');
  if(!force){
   const gone=new Set([...(delLocal?['refs/heads/'+local.name]:[]),...(delRemote?['refs/remotes/'+remote.full]:[])]);
   for(const sha of new Set([delLocal&&local.sha,delRemote&&remote.sha].filter(Boolean))){
    const holders=(await this.git(['for-each-ref','--contains',sha,'--format=%(refname)','refs/heads/','refs/remotes/'])).split('\n').filter(r=>r&&!r.endsWith('/HEAD')&&!gone.has(r));
    if(!holders.length&&!(s.head&&await this.isAncestor(sha,'HEAD')))throw new GitError('Os commits de {name} não estão em nenhuma outra branch: apagar faria perder esse trabalho. Faça merge antes, ou marque "Apagar mesmo assim".',409,{name:branch});
   }
  }
  if(delRemote)await this.git(['push','--',remote.remote,`:refs/heads/${remote.name}`],{audit:true,timeout:120000});
  if(delLocal)await this.git(['branch','-D','--',local.name],{audit:true});
  return delRemote&&delLocal?reply(msg('Apagada: {remote} e {local} (local).'),{remote:remote.full,local:local.name}):delRemote?reply(msg('Apagada: {remote}.'),{remote:remote.full}):reply(msg('Apagada: {local} (local).'),{local:local.name});
 });}
 // Liga o repositório a um remoto novo (publicar no GitHub), só se ainda não existe remoto com esse nome.
 async addRemote(name,url){return this.mutate(async()=>{
  if(typeof name!=='string'||!/^[\w.-]{1,100}$/.test(name)||name.startsWith('-'))throw new GitError('Nome de remoto inválido.');
  if(typeof url!=='string'||!url||url.length>2000||url.startsWith('-')||/[\s\0]/.test(url))throw new GitError('URL inválida.');
  if((await this.git(['remote'])).split('\n').includes(name))throw new GitError('Já existe um remoto {name}.',409,{name});
  await this.git(['remote','add',name,url],{audit:true});
 });}
 // Push forçado "seguro" (--force-with-lease): só sobrescreve o remoto se ele ainda estiver onde o último
 // fetch viu. Se alguém enviou algo depois, o Git recusa e nada se perde. Serve para depois de um rebase
 // ou reset de commits que já estavam publicados.
 async forcePush(branch,remote,merge){
  const upstream=(await this.git(['for-each-ref','--format=%(upstream)',`refs/heads/${branch}`])).trim();
  const expected=upstream?(await this.git(['rev-parse','--verify','--quiet',upstream],{allow:[0,1,128]})).trim():'';
  if(!expected)throw new GitError('A branch precisa acompanhar um remoto para o push forçado. Faça fetch e tente de novo.',409);
  try{return await this.git(['push',`--force-with-lease=${merge}:${expected}`,'--',remote,`refs/heads/${branch}:${merge}`],{audit:true,timeout:120000});}
  catch(e){if(/stale info|fetch first|rejected/i.test(e.message))throw new GitError('O remoto mudou desde o seu último fetch: o push forçado foi recusado para não apagar commits de outra pessoa. Faça fetch, confira o grafo e tente de novo.',409);throw e;}
 }
 async push({force=false}={}){return this.mutate(async()=>{
  const s=await this.status();
  if(!s.branch)throw new GitError('Selecione uma branch antes do push.');
  if(s.merging)throw new GitError('Conclua o merge antes do push.',409);
  if(s.branch.startsWith('-'))throw new GitError('Nome de branch inválido.');
  if(s.upstream&&s.remote&&s.remote!=='.'){
   if(s.behind&&!force)throw new GitError('O remoto tem commits que você ainda não tem. Faça pull antes do push.',409);
   const merge=(await this.git(['config','--get',`branch.${s.branch}.merge`],{allow:[0,1]})).trim()||`refs/heads/${s.branch}`;
   const out=force?await this.forcePush(s.branch,s.remote,merge):await this.git(['push','--',s.remote,`refs/heads/${s.branch}:${merge}`],{audit:true,timeout:120000});
   return {output:out,pushed:{remote:s.remote,url:(await this.git(['remote','get-url','--push',s.remote]).catch(()=>'')).trim(),ref:merge,sha:s.head}};
  }
  const remote=s.remotes.includes('origin')?'origin':s.remotes[0];
  if(!remote||remote.startsWith('-'))throw new GitError('Este clone não tem remoto configurado.');
  const out=await this.git(['push','--set-upstream','--',remote,`refs/heads/${s.branch}:refs/heads/${s.branch}`],{audit:true,timeout:120000});
  return {output:out,pushed:{remote,url:(await this.git(['remote','get-url','--push',remote]).catch(()=>'')).trim(),ref:`refs/heads/${s.branch}`,sha:s.head}};
 });}
 // lang: idioma dos avisos que vão no lugar do diff (arquivo binário, grande demais…). O nome do arquivo
 // entra com fill(), sem passar pelo dicionário.
 async diff({path:filename,staged=false,sha,stash=false},lang){
  if(typeof filename!=='string'||filename.length>2000||filename.includes('\0'))throw new GitError('Caminho inválido.');
  if(stash)return this.stashDiff(sha,filename,lang);
  if(sha){if(!/^[a-f0-9]{40,64}$/.test(sha))throw new GitError('Hash inválido.');const h=await this.history();if(!h.commits.some(c=>c.sha===sha))throw new GitError('Commit fora do histórico carregado.');const result=await this.git(['show','--format=','--no-ext-diff','--no-textconv',sha,'--',filename]);return result.slice(0,250000);}
  const files=await this.files(),f=files.find(f=>f.path===filename);if(!f)throw new GitError('Arquivo não está mais na lista de alterações.');
  if(f.conflicted){const target=path.resolve(this.root,filename);if(!target.startsWith(this.root+path.sep))throw new GitError('Arquivo fora do repositório.');let b;try{const actual=await realpath(target);if(!actual.startsWith(this.root+path.sep))throw new Error();b=await readFile(actual);}catch{return tr(msg('O arquivo foi removido em um dos lados do merge. Escolha a sua versão ou a versão deles.'),lang);}if(b.length>250000)return tr(msg('Arquivo maior que 250 KB. Resolva o conflito no seu editor.'),lang);return b.includes(0)?tr(msg('Arquivo binário em conflito. Escolha a sua versão ou a versão deles.'),lang):b.toString('utf8');}
  if(f.untracked){const target=path.resolve(this.root,filename);if(!target.startsWith(this.root+path.sep))throw new GitError('Arquivo fora do repositório.');const info=await lstat(target);if(info.isSymbolicLink())return fill(tr(msg('Novo link simbólico: {name}'),lang),{name:filename})+`\n→ ${await readlink(target)}`;const actual=await realpath(target);if(!actual.startsWith(this.root+path.sep))throw new GitError('Arquivo aponta para fora do repositório.');if(info.size>250000)return tr(msg('Arquivo novo maior que 250 KB. Abra-o no seu editor para revisar.'),lang);const b=await readFile(target);return b.includes(0)?tr(msg('Arquivo binário novo. Revise no aplicativo apropriado.'),lang):fill(tr(msg('Arquivo novo: {name}'),lang),{name:filename})+`\n\n${b.toString('utf8')}`;}
  const out=await this.git(['diff','--no-ext-diff','--no-textconv',...(staged?['--cached']:[]),'--',filename]);return out.length>250000?out.slice(0,250000)+'\n'+tr(msg('[diff truncado em 250 KB]'),lang):out||tr(msg('Nenhuma diferença textual nesta seleção.'),lang);
 }
 async commitFiles(sha){if(!/^[a-f0-9]{40,64}$/.test(sha))throw new GitError('Hash inválido.');const h=await this.history();const commit=h.commits.find(c=>c.sha===sha);if(!commit)throw new GitError('Commit fora do histórico carregado.');if(commit.parents.length>1)return {files:[],merge:true};const raw=await this.git(['diff-tree','--root','--no-commit-id','--numstat','-r','-z',sha]);const files=[];const parts=raw.split('\0');for(let i=0;i<parts.length;i++){const row=parts[i].split('\t');if(row.length<3)continue;let filename=row.slice(2).join('\t');if(!filename){i++;filename=parts[++i];}files.push({path:filename,additions:Number(row[0])||0,deletions:Number(row[1])||0,binary:row[0]==='-'});}return {files,merge:false};}
}
