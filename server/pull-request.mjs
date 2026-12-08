// Pull request (GitHub) e merge request (GitLab) de uma branch de feature: tudo o que ela tem e o destino
// ainda não tem vira um PR/MR, com título e descrição sugeridos a partir dos commits. Antes de abrir, a
// branch é enviada ao remoto (push, nunca force). Sem conta conectada, o GitBriar envia a branch e abre a
// página de criação no navegador, já preenchida.
// Também reconhece a recusa de push por branch protegida, para a interface oferecer o PR/MR no lugar.
import {GitError,reply} from './git.mjs';
import {msg,tr} from './i18n.mjs';
import {githubRemote} from './actions.mjs';
import {gitlabRemote,projectRoute,GITLAB_HOST} from './gitlab.mjs';

const GH_API='https://api.github.com';
const SHA_RE=/^[a-f0-9]{40,64}$/;
export const MAX_COMMITS=250;

// Push recusado porque a branch de destino só aceita alterações por PR/MR.
// GitHub: "GH006: Protected branch update failed" e, com rulesets, "Changes must be made through a pull request".
// GitLab: "You are not allowed to push code to protected branches on this project."
// Outros servidores: "protected branch hook declined". O GH013 sozinho não basta: ele também é usado
// para segredos no código (push protection), que não se resolvem com PR.
export function protectedRejection(text){
 const s=String(text||'');
 return /GH006|protected branch|not allowed to (?:force )?push (?:code )?to protected|must be made through a (?:pull|merge) request/i.test(s);
}

// Serviço do remoto: github.com ou o GitLab conectado (e gitlab.com). null para outros servidores.
export function forgeOf(url,gitlabHost=GITLAB_HOST){
 const gh=githubRemote(url);
 if(gh){const [owner,name]=gh.split('/');return {kind:'github',repository:gh,owner,name,host:'github.com',web:`https://github.com/${gh}`};}
 for(const host of [...new Set([gitlabHost||GITLAB_HOST,GITLAB_HOST])]){
  const lab=gitlabRemote(url,host);
  if(lab)return {kind:'gitlab',repository:lab,host,web:`https://${host}/${lab}`};
 }
 return null;
}

// "feature/login-social" → "Login social"
export function titleFromBranch(name){
 const last=String(name||'').split('/').filter(Boolean).pop()||'';
 const words=last.replace(/^(?:\d+[-_])?/,'').replace(/[-_.]+/g,' ').replace(/\s+/g,' ').trim();
 return words?words[0].toLocaleUpperCase()+words.slice(1):String(name||'');
}

const CC=/^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/;
const GROUPS=[
 {types:['feat'],title:msg('Funcionalidades')},
 {types:['fix'],title:msg('Correções')},
 {types:['perf','refactor'],title:msg('Melhorias internas')},
 {types:['docs'],title:msg('Documentação')},
 {types:['test'],title:msg('Testes')},
];
// Título e descrição a partir dos commits (do mais antigo ao mais novo). Commits no formato
// Conventional Commits ficam agrupados por tipo; os outros entram numa lista só.
export function suggestPullRequest(branch,commits,lang='pt'){
 const list=commits.filter(c=>!c.merge);
 const title=list.length===1?list[0].subject:titleFromBranch(branch);
 const groups=new Map();let conventional=0;
 for(const c of list){
  const m=CC.exec(c.subject);
  const group=m?GROUPS.find(g=>g.types.includes(m[1].toLowerCase())):null;
  if(m)conventional++;
  const key=group?group.title:msg('Outras alterações');
  const text=m?`${m[2]?`**${m[2]}:** `:''}${m[4]}${m[3]?' ⚠️':''}`:c.subject;
  groups.set(key,[...(groups.get(key)||[]),`- ${text} (${c.sha.slice(0,7)})`]);
 }
 const order=[...GROUPS.map(g=>g.title),msg('Outras alterações')];
 const sections=!list.length?[]:!conventional?[`## ${tr(msg('Commits'),lang)}`,'',...list.map(c=>`- ${c.subject} (${c.sha.slice(0,7)})`)]
  :order.filter(k=>groups.has(k)).flatMap((k,i)=>[...(i?['']:[]),`## ${tr(k,lang)}`,'',...groups.get(k)]);
 const more=commits.length>=MAX_COMMITS?['',tr(msg('(lista limitada aos {n} commits mais recentes)'),lang,{n:MAX_COMMITS})]:[];
 return {title:title.slice(0,250),body:[...sections,...more].join('\n')};
}

// Endereço da página de criação no navegador, com origem, destino e título (e a descrição, se couber).
export function compareUrl(forge,{source,target,title,body}){
 const limit=2000;
 const build=withBody=>{
  if(forge.kind==='github'){
   const q=new URLSearchParams({expand:'1',...(title?{title}:{}),...(withBody&&body?{body}:{})});
   return `${forge.web}/compare/${encodeURIComponent(target)}...${encodeURIComponent(source)}?${q}`;
  }
  const q=new URLSearchParams({'merge_request[source_branch]':source,'merge_request[target_branch]':target,...(title?{'merge_request[title]':title}:{}),...(withBody&&body?{'merge_request[description]':body}:{})});
  return `${forge.web}/-/merge_requests/new?${q}`;
 };
 const full=build(true);
 return full.length<=limit?full:build(false).slice(0,limit);
}

// ---- API ----
async function request(forge,token,route,{method='GET',body,options={}}={}){
 const github=forge.kind==='github';
 const base=options.api||(github?GH_API:`https://${forge.host}/api/v4`);
 const headers={Accept:github?'application/vnd.github+json':'application/json','User-Agent':'Briar-Git-Client',...(token?{Authorization:`Bearer ${token}`}:{}),...(github?{'X-GitHub-Api-Version':'2022-11-28'}:{}),...(body?{'Content-Type':'application/json'}:{})};
 let r;
 try{r=await (options.fetcher||fetch)(base+route,{method,headers,...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});}
 catch{throw github?new GitError('Não foi possível falar com o GitHub. Verifique a internet.',502):new GitError('Não foi possível falar com o GitLab. Verifique a internet e o endereço do servidor.',502);}
 let data=null;try{data=await r.json();}catch{}
 return {status:r.status,ok:r.ok,data};
}
const reasonsOf=data=>{
 const flat=v=>typeof v==='string'?[v]:Array.isArray(v)?v.flatMap(flat):v&&typeof v==='object'?Object.values(v).flatMap(flat):[];
 return [...flat(data?.message),...flat(data?.error),...(Array.isArray(data?.errors)?data.errors.flatMap(e=>typeof e==='string'?[e]:[e?.message].filter(Boolean)):[])].join(' · ');
};

// PR/MR aberto com essa branch de origem, se houver.
export async function findOpen(forge,token,source,options){
 if(forge.kind==='github'){
  const r=await request(forge,token,`/repos/${forge.repository}/pulls?state=open&per_page=5&head=${encodeURIComponent(`${forge.owner}:${source}`)}`,{options});
  const p=r.ok&&Array.isArray(r.data)?r.data[0]:null;
  return p&&typeof p.html_url==='string'?{number:Number(p.number),url:p.html_url,title:String(p.title||''),target:String(p.base?.ref||''),draft:!!p.draft}:null;
 }
 const r=await request(forge,token,`${projectRoute(forge.repository)}/merge_requests?state=opened&per_page=5&source_branch=${encodeURIComponent(source)}`,{options});
 const m=r.ok&&Array.isArray(r.data)?r.data[0]:null;
 return m&&typeof m.web_url==='string'?{number:Number(m.iid),url:m.web_url,title:String(m.title||''),target:String(m.target_branch||''),draft:!!(m.draft||m.work_in_progress)}:null;
}
// Branch padrão do repositório no serviço (null se não deu para saber).
export async function defaultBranch(forge,token,options){
 const r=await request(forge,token,forge.kind==='github'?`/repos/${forge.repository}`:projectRoute(forge.repository),{options});
 return r.ok&&typeof r.data?.default_branch==='string'?r.data.default_branch:null;
}
// A branch é protegida no serviço? null quando não deu para saber (sem acesso, branch só local…).
export async function isProtected(forge,token,branch,options){
 const r=await request(forge,token,forge.kind==='github'?`/repos/${forge.repository}/branches/${encodeURIComponent(branch)}`:`${projectRoute(forge.repository)}/repository/branches/${encodeURIComponent(branch)}`,{options});
 return r.ok&&typeof r.data?.protected==='boolean'?r.data.protected:null;
}

export async function createPullRequest(forge,token,{source,target,title,body,draft,removeSource},options){
 if(forge.kind==='github'){
  const r=await request(forge,token,`/repos/${forge.repository}/pulls`,{method:'POST',body:{title,head:source,base:target,body,draft:!!draft},options});
  if(r.ok&&typeof r.data?.html_url==='string')return {number:Number(r.data.number),url:r.data.html_url};
  const reasons=reasonsOf(r.data);
  if(r.status===401)throw new GitError('O GitHub recusou o acesso: o token é inválido ou expirou.',401);
  if(/already exists/i.test(reasons))throw Object.assign(new GitError('Já existe um pull request aberto de {source} para {target}.',409,{source,target}),{existing:true});
  if(/no commits between/i.test(reasons))throw new GitError('{target} já tem tudo o que está em {source}: não há o que pôr no pull request.',409,{source,target});
  if(/draft pull requests are not supported/i.test(reasons))throw new GitError('Este repositório não aceita pull request como rascunho. Desmarque Rascunho e tente de novo.',422);
  if(r.status===403||r.status===404)throw new GitError('A conta conectada não pode abrir pull request em {repo}. Confira o acesso ao repositório (em organizações, o GitBriar também precisa estar autorizado).',403,{repo:forge.repository});
  throw new GitError('O GitHub recusou: {reason}',400,{reason:reasons||String(r.status)});
 }
 const r=await request(forge,token,`${projectRoute(forge.repository)}/merge_requests`,{method:'POST',body:{source_branch:source,target_branch:target,title:draft&&!/^draft:/i.test(title)?`Draft: ${title}`:title,description:body,remove_source_branch:!!removeSource},options});
 if(r.ok&&typeof r.data?.web_url==='string')return {number:Number(r.data.iid),url:r.data.web_url};
 const reasons=reasonsOf(r.data);
 if(r.status===401)throw new GitError('O GitLab recusou o acesso: o token é inválido ou expirou.',401);
 if(r.status===409||/already exists/i.test(reasons))throw Object.assign(new GitError('Já existe um merge request aberto de {source} para {target}.',409,{source,target}),{existing:true});
 if(r.status===403||r.status===404)throw new GitError('A conta conectada não pode abrir merge request em {repo}. Confira se ela é pelo menos developer no projeto e se o token tem o escopo api.',403,{repo:forge.repository});
 throw new GitError('O GitLab recusou: {reason}',400,{reason:reasons||String(r.status)});
}

// ---- Git local ----
const refSha=async(repo,ref)=>(await repo.git(['rev-parse','--verify','--quiet',ref+'^{commit}'],{allow:[0,1,128]})).trim()||null;
// Remoto onde a branch vive: o do upstream dela, senão origin, senão o primeiro.
function remoteFor(s,branch){
 const local=s.branches.find(b=>!b.remote&&b.name===branch);
 const up=local?.upstream&&s.remotes.find(r=>local.upstream.startsWith(r+'/'));
 const r=up||(s.remotes.includes('origin')?'origin':s.remotes[0]);
 if(!r||r.startsWith('-'))throw new GitError('Este clone não tem remoto configurado.');
 return r;
}
// Nome da branch no remoto: o do upstream (pode ser outro), senão o mesmo nome.
function remoteName(s,branch,remote){
 const local=s.branches.find(b=>!b.remote&&b.name===branch);
 return local?.upstream?.startsWith(remote+'/')?local.upstream.slice(remote.length+1):branch;
}
// Branch digitada (local ou remota, como "origin/feature/x") → {name local, remoto, nome lá, sha}.
async function sourceOf(repo,s,branch,from){
 if(typeof branch!=='string'||!branch||branch.length>250||branch.startsWith('-')||branch.includes('\0'))throw new GitError('Nome de branch inválido.');
 if(from){
  if(typeof from!=='string'||!SHA_RE.test(from)||!await refSha(repo,from))throw new GitError('Commit de origem não encontrado.');
  const clean=await repo.validBranchName(branch);
  if(s.branches.some(b=>!b.remote&&b.name===clean))throw new GitError('A branch {name} já existe.',400,{name:clean});
  const remote=remoteFor(s,'');
  return {name:clean,remote,remoteName:clean,sha:from,local:true,create:true};
 }
 const local=s.branches.find(b=>!b.remote&&b.name===branch);
 if(local){const remote=remoteFor(s,branch);return {name:branch,remote,remoteName:remoteName(s,branch,remote),sha:local.sha,local:true,create:false};}
 const remoteRef=s.branches.find(b=>b.remote&&b.name===branch);
 const remote=remoteRef&&[...s.remotes].sort((a,b)=>b.length-a.length).find(r=>branch.startsWith(r+'/'));
 if(!remoteRef||!remote)throw new GitError('Branch não encontrada.');
 return {name:branch.slice(remote.length+1),remote,remoteName:branch.slice(remote.length+1),sha:remoteRef.sha,local:false,create:false};
}
async function remoteHead(repo,remote){
 const h=(await repo.git(['symbolic-ref','--quiet','--short',`refs/remotes/${remote}/HEAD`],{allow:[0,1,128]})).trim();
 return h.startsWith(remote+'/')?h.slice(remote.length+1):null;
}

// Serviço do remoto da branch atual (para a interface dizer "pull request" ou "merge request").
export async function forgeFor(repo,gitlabHost){
 const s=await repo.status();
 let remote;try{remote=remoteFor(s,s.branch||'');}catch{return {kind:null,remote:null};}
 const url=(await repo.git(['remote','get-url',remote],{allow:[0,2,128]})).trim();
 return {kind:forgeOf(url,gitlabHost)?.kind||null,remote};
}
// Proteção da branch de destino de um merge: a remota ("origin/main") ou a que a local acompanha.
export async function protectionFor(repo,branch,ctx){
 const none={protected:null,kind:null,remote:null,target:null};
 if(typeof branch!=='string'||!branch||branch.startsWith('-'))return none;
 const s=await repo.status();
 let remote=null,target=null;
 const entry=s.branches.find(b=>b.name===branch);
 if(entry?.remote){remote=[...s.remotes].sort((a,b)=>b.length-a.length).find(r=>branch.startsWith(r+'/'))||null;target=remote?branch.slice(remote.length+1):null;}
 else if(entry?.upstream){remote=s.remotes.find(r=>entry.upstream.startsWith(r+'/'))||null;target=remote?entry.upstream.slice(remote.length+1):null;}
 if(!remote||!target)return none;
 const forge=forgeOf((await repo.git(['remote','get-url',remote],{allow:[0,2,128]})).trim(),ctx.gitlabHost);
 if(!forge)return {...none,remote,target};
 const token=await ctx.token(forge.kind).catch(()=>null);
 const prot=token?await isProtected(forge,token,target,ctx.options(forge.kind)).catch(()=>null):null;
 return {protected:prot,kind:forge.kind,remote,target};
}

// Tudo o que a tela precisa: serviço, origem, destinos possíveis, commits, sugestão, PR já aberto e proteção.
// ctx: {token(kind) → token|null, gitlabHost, options(kind) → {api, fetcher}}
export async function pullRequestInfo(repo,{branch,target,from}={},ctx,lang='pt'){
 const s=await repo.status();
 const source=await sourceOf(repo,s,branch||s.branch,from);
 const url=(await repo.git(['remote','get-url',source.remote],{allow:[0,2,128]})).trim();
 const forge=forgeOf(url,ctx.gitlabHost);
 if(!forge)throw new GitError('O remoto {remote} não é do GitHub nem do GitLab conectado ao GitBriar. Abra o pull request pelo site do servidor.',400,{remote:source.remote});
 const token=await ctx.token(forge.kind).catch(()=>null),options=ctx.options(forge.kind);
 const prefix=source.remote+'/';
 const targets=s.branches.filter(b=>b.remote&&b.name.startsWith(prefix)&&b.name!==prefix+'HEAD').map(b=>b.name.slice(prefix.length)).filter(n=>n!==source.remoteName);
 let warning='';
 const safe=async fn=>{try{return await fn();}catch(e){warning||=e instanceof GitError?e.message:'';return null;}};
 const [apiDefault,existing]=token?await Promise.all([safe(()=>defaultBranch(forge,token,options)),safe(()=>findOpen(forge,token,source.remoteName,options))]):[null,null];
 const head=await remoteHead(repo,source.remote);
 const fallback=['main','master','develop','trunk'].find(n=>targets.includes(n));
 const defaultTarget=[apiDefault,head,fallback,targets[0]].find(n=>n&&n!==source.remoteName&&targets.includes(n))||null;
 const chosen=typeof target==='string'&&target?target:existing?.target&&targets.includes(existing.target)?existing.target:defaultTarget;
 if(chosen&&!targets.includes(chosen))throw new GitError('A branch {name} não existe em {remote}. Faça fetch se ela acabou de ser criada.',400,{name:chosen,remote:source.remote});
 const base={forge:{kind:forge.kind,repository:forge.repository,web:forge.web,host:forge.host},remote:source.remote,connected:!!token,
  source:{name:source.name,remoteName:source.remoteName,local:source.local,create:source.create,sha:source.sha},targets,defaultTarget,target:chosen,existing,warning};
 if(!chosen)return {...base,commits:[],total:0,needsPush:false,diverged:false,protected:null,suggestion:{title:titleFromBranch(source.name),body:''},browserUrl:null};
 const targetRef=`refs/remotes/${source.remote}/${chosen}`;
 const remoteSourceSha=await refSha(repo,`refs/remotes/${source.remote}/${source.remoteName}`);
 const diverged=!!remoteSourceSha&&remoteSourceSha!==source.sha&&!await repo.isAncestor(remoteSourceSha,source.sha);
 const needsPush=source.local&&remoteSourceSha!==source.sha&&!diverged;
 const total=Number((await repo.git(['rev-list','--count',`${targetRef}..${source.sha}`])).trim())||0;
 const raw=await repo.git(['log',`--max-count=${MAX_COMMITS}`,'--format=%H%x00%P%x00%an%x00%s',`${targetRef}..${source.sha}`]);
 const commits=raw.split('\n').filter(Boolean).map(l=>{const [sha,parents,author,subject]=l.split('\0');return {sha,author,subject,merge:parents.trim().includes(' ')};}).reverse();
 const prot=token?await safe(()=>isProtected(forge,token,chosen,options)):null;
 const suggestion=suggestPullRequest(source.name,commits,lang);
 return {...base,commits,total,needsPush,diverged,ahead:remoteSourceSha?Number((await repo.git(['rev-list','--count',`${remoteSourceSha}..${source.sha}`])).trim())||0:total,protected:prot,suggestion,
  browserUrl:compareUrl(forge,{source:source.remoteName,target:chosen,title:suggestion.title,body:''})};
}

// Envia a branch de origem (cria o upstream se ela ainda não tem). Nunca faz force push.
async function pushSource(repo,info){
 const src=info.source;
 return repo.mutate(async()=>{
  if(src.create)await repo.git(['branch',src.name,src.sha],{audit:true});
  const s=await repo.status();
  const local=s.branches.find(b=>!b.remote&&b.name===src.name);
  if(!local)throw new GitError('Branch não encontrada.');
  if(local.sha!==src.sha)throw new GitError('A branch {name} mudou enquanto o pull request era preparado. Confira e tente de novo.',409,{name:src.name});
  const args=['push',...(local.upstream?[]:['--set-upstream']),'--',info.remote,`refs/heads/${src.name}:refs/heads/${src.remoteName}`];
  await repo.git(args,{audit:true,timeout:120000});
  return {remote:info.remote,url:(await repo.git(['remote','get-url','--push',info.remote]).catch(()=>'')).trim(),ref:`refs/heads/${src.remoteName}`,sha:src.sha};
 });
}

export function checkPullRequestInput(input={}){
 const title=typeof input.title==='string'?input.title.replace(/[\r\n]+/g,' ').trim():'';
 const body=typeof input.body==='string'?input.body.replace(/\r\n/g,'\n'):'';
 if(!title)throw new GitError('Informe o título.');
 if(title.length>250)throw new GitError('O título pode ter até 250 caracteres.');
 if(body.length>60000||body.includes('\0'))throw new GitError('A descrição está grande demais.');
 if(typeof input.target!=='string'||!input.target)throw new GitError('Escolha a branch de destino.');
 return {title,body,draft:input.draft===true,removeSource:input.removeSource===true,browser:input.browser===true};
}

// Abre o PR/MR: confere tudo de novo, envia a branch se preciso e cria pelo serviço (ou devolve o
// endereço da página de criação, com browser: true).
export async function openPullRequest(repo,input,ctx,lang='pt'){
 const data=checkPullRequestInput(input);
 const info=await pullRequestInfo(repo,{branch:input.branch,target:input.target,from:input.from},ctx,lang);
 const lab=info.forge.kind==='gitlab';
 if(info.existing)return reply(lab?msg('Já existe um merge request aberto para {source}: !{number}.'):msg('Já existe um pull request aberto para {source}: #{number}.'),{source:info.source.remoteName,number:info.existing.number},{url:info.existing.url,number:info.existing.number,existing:true});
 if(info.diverged)throw new GitError('{branch} e {remote}/{name} divergiram. Faça pull (ou merge) antes de abrir o pull request.',409,{branch:info.source.name,remote:info.remote,name:info.source.remoteName});
 if(!info.total)throw new GitError('{target} já tem tudo o que está em {source}: não há o que pôr no pull request.',409,{source:info.source.name,target:info.target});
 const token=data.browser?null:await ctx.token(info.forge.kind).catch(()=>null);
 if(!data.browser&&!token)throw lab?new GitError('Conecte o GitLab primeiro.',401):new GitError('Conecte o GitHub primeiro.',401);
 let pushed=null;
 if(info.needsPush||info.source.create){
  try{pushed=await pushSource(repo,info);}
  catch(e){throw new GitError('Não foi possível enviar {branch} para {remote}, então o pull request não foi aberto.\n\n{output}',409,{branch:info.source.name,remote:info.remote,output:e.message});}
 }
 const done=(text,extra)=>({...reply(text,{source:info.source.remoteName,target:info.target,number:extra.number??''},extra),pushed});
 if(data.browser)return done(msg('{source} está no remoto. Termine de abrir o pedido no navegador.'),{url:compareUrl(info.forge,{source:info.source.remoteName,target:info.target,title:data.title,body:data.body}),browser:true});
 try{
  const created=await createPullRequest(info.forge,token,{source:info.source.remoteName,target:info.target,title:data.title,body:data.body,draft:data.draft,removeSource:data.removeSource},ctx.options(info.forge.kind));
  return done(lab?msg('Merge request !{number} aberto: {source} → {target}.'):msg('Pull request #{number} aberto: {source} → {target}.'),{url:created.url,number:created.number});
 }catch(e){
  if(e?.existing){const open=await findOpen(info.forge,token,info.source.remoteName,ctx.options(info.forge.kind)).catch(()=>null);if(open)return done(lab?msg('Já existe um merge request aberto para {source}: !{number}.'):msg('Já existe um pull request aberto para {source}: #{number}.'),{url:open.url,number:open.number,existing:true});}
  if(pushed)throw new GitError('{branch} foi enviada para {remote}, mas o pedido não foi aberto: {reason}',e?.status||409,{branch:info.source.name,remote:info.remote,reason:e.message});
  throw e;
 }
}

// Push recusado por branch protegida: de qual branch fazer o PR? Primeiro a branch que entrou no merge
// mais recente (segundo pai do HEAD); senão, a branch local com mais commits que o remoto ainda não tem.
// Sem nenhuma, a interface sugere criar uma branch nova a partir do HEAD.
export async function protectedContext(repo){
 const s=await repo.status();
 if(!s.branch||!s.head)return null;
 const remote=s.remote&&s.remote!=='.'?s.remote:s.remotes.includes('origin')?'origin':s.remotes[0];
 if(!remote)return null;
 const target=remoteName(s,s.branch,remote);
 const upstream=`refs/remotes/${remote}/${target}`;
 const hasUpstream=!!await refSha(repo,upstream);
 const outside=async sha=>!hasUpstream||!await repo.isAncestor(sha,upstream);
 const candidates=s.branches.filter(b=>b.name!==s.branch&&b.name!==`${remote}/${target}`&&!b.name.endsWith('/HEAD')&&(b.remote?!s.branches.some(l=>!l.remote&&`${remote}/${l.name}`===b.name):true));
 let source=null;
 const second=(await repo.git(['rev-parse','--verify','--quiet','HEAD^2'],{allow:[0,1,128]})).trim();
 if(second&&await outside(second)){const hit=candidates.find(b=>!b.remote&&b.sha===second)||candidates.find(b=>b.sha===second);if(hit)source=hit.name;}
 if(!source){
  let best=0;
  for(const b of candidates.filter(b=>!b.remote).slice(0,60)){
   if(!await repo.isAncestor(b.sha,'HEAD')||!await outside(b.sha))continue;
   const n=Number((await repo.git(['rev-list','--count',hasUpstream?`${upstream}..${b.sha}`:b.sha])).trim())||0;
   if(n>best){best=n;source=b.name;}
  }
 }
 const ahead=hasUpstream?Number((await repo.git(['rev-list','--count',`${upstream}..HEAD`])).trim())||0:0;
 return {branch:s.branch,remote,target,source,head:s.head,ahead};
}
