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
// O GitHub aceita labels e responsáveis no endereço (revisores não); o GitLab aceita os três, por id.
export function compareUrl(forge,{source,target,title,body,reviewers=[],assignees=[],labels=[],labelIds=[]}){
 const limit=2000;
 const build=withBody=>{
  if(forge.kind==='github'){
   const q=new URLSearchParams({expand:'1',...(title?{title}:{}),...(withBody&&body?{body}:{}),...(labels.length?{labels:labels.join(',')}:{}),...(assignees.length?{assignees:assignees.join(',')}:{})});
   return `${forge.web}/compare/${encodeURIComponent(target)}...${encodeURIComponent(source)}?${q}`;
  }
  const q=new URLSearchParams({'merge_request[source_branch]':source,'merge_request[target_branch]':target,...(title?{'merge_request[title]':title}:{}),...(withBody&&body?{'merge_request[description]':body}:{})});
  for(const id of assignees)q.append('merge_request[assignee_ids][]',String(id));
  for(const id of reviewers)q.append('merge_request[reviewer_ids][]',String(id));
  for(const id of labelIds)q.append('merge_request[label_ids][]',String(id));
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

// extras: reviewers e assignees (GitHub: logins; GitLab: ids), labels (nomes) e subscribe (true/false:
// receber ou não as notificações do pedido; undefined deixa como o serviço fizer). No GitHub, revisores,
// responsáveis, labels e notificações vão em chamadas depois da criação: se uma falhar, o PR continua
// aberto e o motivo volta em warnings.
export async function createPullRequest(forge,token,{source,target,title,body,draft,removeSource,reviewers=[],assignees=[],labels=[],subscribe},options){
 if(forge.kind==='github'){
  const r=await request(forge,token,`/repos/${forge.repository}/pulls`,{method:'POST',body:{title,head:source,base:target,body,draft:!!draft},options});
  if(r.ok&&typeof r.data?.html_url==='string'){
   const number=Number(r.data.number),warnings=[];
   const step=async(text,fn)=>{try{const x=await fn();if(!x.ok)warnings.push({text,reason:reasonsOf(x.data)||String(x.status)});}catch(e){warnings.push({text,reason:e.message});}};
   const author=String(r.data.user?.login||'').toLowerCase();
   const review=reviewers.filter(l=>l.toLowerCase()!==author);
   if(assignees.length||labels.length)await step(msg('O pull request foi aberto, mas o GitHub não aceitou os responsáveis e as labels: {reason}'),()=>request(forge,token,`/repos/${forge.repository}/issues/${number}`,{method:'PATCH',body:{...(assignees.length?{assignees}:{}),...(labels.length?{labels}:{})},options}));
   if(review.length)await step(msg('O pull request foi aberto, mas o GitHub não aceitou os revisores: {reason}'),()=>request(forge,token,`/repos/${forge.repository}/pulls/${number}/requested_reviewers`,{method:'POST',body:{reviewers:review},options}));
   // Quem abre o PR já fica inscrito; para sair, só pelo GraphQL (updateSubscription).
   if(subscribe===false&&typeof r.data.node_id==='string')await step(msg('O pull request foi aberto, mas não deu para desligar as notificações: {reason}'),async()=>{
    const x=await request(forge,token,'/graphql',{method:'POST',body:{query:'mutation($id:ID!){updateSubscription(input:{subscribableId:$id,state:UNSUBSCRIBED}){subscribable{viewerSubscription}}}',variables:{id:r.data.node_id}},options});
    return x.ok&&Array.isArray(x.data?.errors)&&x.data.errors.length?{ok:false,status:x.status,data:x.data}:x;
   });
   return {number,url:r.data.html_url,warnings};
  }
  const reasons=reasonsOf(r.data);
  if(r.status===401)throw new GitError('O GitHub recusou o acesso: o token é inválido ou expirou.',401);
  if(/already exists/i.test(reasons))throw Object.assign(new GitError('Já existe um pull request aberto de {source} para {target}.',409,{source,target}),{existing:true});
  if(/no commits between/i.test(reasons))throw new GitError('{target} já tem tudo o que está em {source}: não há o que pôr no pull request.',409,{source,target});
  if(/draft pull requests are not supported/i.test(reasons))throw new GitError('Este repositório não aceita pull request como rascunho. Desmarque Rascunho e tente de novo.',422);
  if(r.status===403||r.status===404)throw new GitError('A conta conectada não pode abrir pull request em {repo}. Confira o acesso ao repositório (em organizações, o GitBriar também precisa estar autorizado).',403,{repo:forge.repository});
  throw new GitError('O GitHub recusou: {reason}',400,{reason:reasons||String(r.status)});
 }
 const extra={...(reviewers.length?{reviewer_ids:reviewers.map(Number)}:{}),...(assignees.length?{assignee_ids:assignees.map(Number)}:{}),...(labels.length?{labels:labels.join(',')}:{})};
 const r=await request(forge,token,`${projectRoute(forge.repository)}/merge_requests`,{method:'POST',body:{source_branch:source,target_branch:target,title:draft&&!/^draft:/i.test(title)?`Draft: ${title}`:title,description:body,remove_source_branch:!!removeSource,...extra},options});
 if(r.ok&&typeof r.data?.web_url==='string'){
  const number=Number(r.data.iid),warnings=[];
  // O MR já diz se quem abriu está inscrito; só muda quando é diferente do pedido.
  if(typeof subscribe==='boolean'&&r.data.subscribed!==subscribe){
   const x=await request(forge,token,`${projectRoute(forge.repository)}/merge_requests/${number}/${subscribe?'subscribe':'unsubscribe'}`,{method:'POST',options}).catch(e=>({ok:false,status:0,data:{message:e.message}}));
   if(!x.ok&&x.status!==304)warnings.push({text:subscribe?msg('O merge request foi aberto, mas não deu para ligar as notificações: {reason}'):msg('O merge request foi aberto, mas não deu para desligar as notificações: {reason}'),reason:reasonsOf(x.data)||String(x.status)});
  }
  return {number,url:r.data.web_url,warnings};
 }
 const reasons=reasonsOf(r.data);
 if(r.status===401)throw new GitError('O GitLab recusou o acesso: o token é inválido ou expirou.',401);
 if(r.status===409||/already exists/i.test(reasons))throw Object.assign(new GitError('Já existe um merge request aberto de {source} para {target}.',409,{source,target}),{existing:true});
 if(r.status===403||r.status===404)throw new GitError('A conta conectada não pode abrir merge request em {repo}. Confira se ela é pelo menos developer no projeto e se o token tem o escopo api.',403,{repo:forge.repository});
 throw new GitError('O GitLab recusou: {reason}',400,{reason:reasons||String(r.status)});
}

// ---- Revisores, responsáveis e labels ----
// Tipo do pedido: o prefixo da branch (feature/…, fix/…) ou, senão, o tipo mais comum entre os commits no
// formato Conventional Commits. null quando não dá para dizer.
const TYPE_OF={feat:'feat',feature:'feat',features:'feat',fix:'fix',bugfix:'fix',hotfix:'fix',bug:'fix',docs:'docs',doc:'docs',refactor:'refactor',perf:'perf',test:'test',tests:'test',chore:'chore',ci:'ci',build:'build'};
export function pullRequestType(branch,commits=[]){
 const parts=String(branch||'').toLowerCase().split('/');
 if(parts.length>1&&TYPE_OF[parts[0]])return TYPE_OF[parts[0]];
 const count=new Map();
 for(const c of commits){
  if(c.merge)continue;
  const m=CC.exec(c.subject||'');if(!m)continue;
  const k=TYPE_OF[m[1].toLowerCase()]||m[1].toLowerCase();count.set(k,(count.get(k)||0)+1);
 }
 let best=null,n=0;for(const [k,v] of count)if(v>n){best=k;n=v;}
 return best;
}
// Nomes comuns de label para cada tipo. "type::feature", "kind/bug" e "Type: Bug" contam pelo que vem depois do escopo.
const LABEL_WORDS={
 feat:['feature','feat','features','enhancement','new feature','funcionalidade','nova funcionalidade','melhoria','story'],
 fix:['bug','fix','bugfix','hotfix','correção','correcao','defect','defeito','erro'],
 docs:['documentation','docs','doc','documentação','documentacao'],
 refactor:['refactor','refactoring','tech debt','technical debt','refatoração','refatoracao'],
 perf:['performance','perf'],
 test:['test','tests','testing','teste','testes'],
 chore:['chore','maintenance','manutenção','manutencao'],
 ci:['ci','ci/cd','pipeline'],
 build:['build','dependencies','dependências','dependencias'],
};
const TYPE_SCOPE=/^(?:type|kind|tipo|category|categoria)\s*(?:::|\/|:)\s*/i;
// Label do repositório que corresponde ao tipo; a com escopo de tipo (type::feature) ganha da solta.
export function suggestedLabels(labels,type){
 const words=LABEL_WORDS[type];if(!words)return [];
 const hits=labels.filter(l=>words.includes(String(l.name).replace(TYPE_SCOPE,'').trim().toLowerCase()));
 hits.sort((a,b)=>Number(TYPE_SCOPE.test(b.name))-Number(TYPE_SCOPE.test(a.name)));
 return hits.length?[hits[0].name]:[];
}
const color=c=>{const v=String(c||'').trim();return /^#?[0-9a-f]{6}$/i.test(v)?(v.startsWith('#')?v:'#'+v):null;};
// Até 5 páginas de 100 de uma lista da API; a primeira página com erro vira GitError.
async function listAll(forge,token,route,options){
 const out=[];
 for(let page=1;page<=5;page++){
  const r=await request(forge,token,`${route}${route.includes('?')?'&':'?'}per_page=100&page=${page}`,{options});
  if(!r.ok){
   if(page>1)break;
   if(r.status===401)throw forge.kind==='github'?new GitError('O GitHub recusou o acesso: o token é inválido ou expirou.',401):new GitError('O GitLab recusou o acesso: o token é inválido ou expirou.',401);
   throw new GitError('Não deu para carregar revisores e labels de {repo} ({status}).',r.status===404?404:403,{repo:forge.repository,status:r.status});
  }
  if(!Array.isArray(r.data))break;
  out.push(...r.data);
  if(r.data.length<100)break;
 }
 return out;
}
// Pessoas e labels do repositório para o pedido. key: o que vai para a API (GitHub: login; GitLab: id).
// type: tipo do pedido (pullRequestType), para já sugerir a label certa.
export async function pullRequestOptions(forge,token,options,{type}={}){
 const lab=forge.kind==='gitlab';
 if(!lab){
  const [me,users,labels]=await Promise.all([
   request(forge,token,'/user',{options}),
   listAll(forge,token,`/repos/${forge.repository}/assignees`,options),
   listAll(forge,token,`/repos/${forge.repository}/labels`,options),
  ]);
  const list=labels.filter(l=>typeof l?.name==='string').map(l=>({name:l.name,color:color(l.color),description:String(l.description||'')}));
  return {
   me:me.ok&&typeof me.data?.login==='string'?{key:me.data.login,login:me.data.login}:null,
   users:users.filter(u=>typeof u?.login==='string').map(u=>({key:u.login,login:u.login,name:null})).sort((a,b)=>a.login.localeCompare(b.login)),
   labels:list,suggested:suggestedLabels(list,type),selfReview:false,
  };
 }
 const route=projectRoute(forge.repository);
 const [me,users,labels]=await Promise.all([
  request(forge,token,'/user',{options}),
  listAll(forge,token,`${route}/members/all`,options),
  listAll(forge,token,`${route}/labels?include_ancestor_groups=true`,options),
 ]);
 const seen=new Set();
 const people=users.filter(u=>Number.isInteger(u?.id)&&typeof u.username==='string'&&(!u.state||u.state==='active')&&!seen.has(u.id)&&seen.add(u.id))
  .map(u=>({key:String(u.id),login:u.username,name:u.name?String(u.name):null})).sort((a,b)=>a.login.localeCompare(b.login));
 const list=labels.filter(l=>typeof l?.name==='string').map(l=>({name:l.name,color:color(l.color),description:String(l.description||''),id:Number.isInteger(l.id)?l.id:null}));
 return {
  me:me.ok&&Number.isInteger(me.data?.id)?{key:String(me.data.id),login:String(me.data.username||'')}:null,
  users:people,labels:list,suggested:suggestedLabels(list,type),selfReview:true,
 };
}

// PRs/MRs abertos do repositório, pela branch de origem. Só os que saem do próprio repositório: os de
// forks têm nomes de branch que não são os deste remoto.
export async function listOpen(forge,token,options){
 if(forge.kind==='github'){
  const all=await listAll(forge,token,`/repos/${forge.repository}/pulls?state=open`,options);
  const repo=forge.repository.toLowerCase();
  return all.filter(p=>typeof p?.html_url==='string'&&typeof p.head?.ref==='string'&&String(p.head.repo?.full_name||'').toLowerCase()===repo)
   .map(p=>({source:p.head.ref,number:Number(p.number),url:p.html_url,title:String(p.title||''),target:String(p.base?.ref||''),draft:!!p.draft}));
 }
 const all=await listAll(forge,token,`${projectRoute(forge.repository)}/merge_requests?state=opened`,options);
 return all.filter(m=>typeof m?.web_url==='string'&&typeof m.source_branch==='string'&&m.source_project_id===m.target_project_id)
  .map(m=>({source:m.source_branch,number:Number(m.iid),url:m.web_url,title:String(m.title||''),target:String(m.target_branch||''),draft:!!(m.draft||m.work_in_progress)}));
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
// Revisores, responsáveis e labels do repositório do remoto (o da branch do pedido).
export async function optionsFor(repo,{remote,type},ctx){
 const s=await repo.status();
 if(typeof remote!=='string'||!s.remotes.includes(remote))throw new GitError('Remoto não encontrado.');
 const forge=forgeOf((await repo.git(['remote','get-url',remote],{allow:[0,2,128]})).trim(),ctx.gitlabHost);
 if(!forge)throw new GitError('O remoto {remote} não é do GitHub nem do GitLab conectado ao GitBriar. Abra o pull request pelo site do servidor.',400,{remote});
 const token=await ctx.token(forge.kind).catch(()=>null);
 if(!token)throw forge.kind==='gitlab'?new GitError('Conecte o GitLab primeiro.',401):new GitError('Conecte o GitHub primeiro.',401);
 return {kind:forge.kind,...await pullRequestOptions(forge,token,ctx.options(forge.kind),{type:typeof type==='string'?type:null})};
}
// PRs/MRs abertos em todos os remotos do GitHub/GitLab com conta conectada. ref: "remoto/branch de origem",
// para a interface achar a branch remota (e a local que a acompanha).
export async function openRequests(repo,ctx){
 const s=await repo.status(),out=[];
 for(const remote of s.remotes.slice(0,6)){
  if(remote.startsWith('-'))continue;
  const forge=forgeOf((await repo.git(['remote','get-url',remote],{allow:[0,2,128]})).trim(),ctx.gitlabHost);
  if(!forge)continue;
  const token=await ctx.token(forge.kind).catch(()=>null);
  if(!token)continue;
  const list=await listOpen(forge,token,ctx.options(forge.kind)).catch(()=>null);
  for(const p of list||[])out.push({...p,ref:`${remote}/${p.source}`,remote,kind:forge.kind});
 }
 return {requests:out};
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
 if(!chosen)return {...base,commits:[],total:0,needsPush:false,diverged:false,protected:null,suggestion:{title:titleFromBranch(source.name),body:'',type:pullRequestType(source.name)},browserUrl:null};
 const targetRef=`refs/remotes/${source.remote}/${chosen}`;
 const remoteSourceSha=await refSha(repo,`refs/remotes/${source.remote}/${source.remoteName}`);
 const diverged=!!remoteSourceSha&&remoteSourceSha!==source.sha&&!await repo.isAncestor(remoteSourceSha,source.sha);
 const needsPush=source.local&&remoteSourceSha!==source.sha&&!diverged;
 const total=Number((await repo.git(['rev-list','--count',`${targetRef}..${source.sha}`])).trim())||0;
 const raw=await repo.git(['log',`--max-count=${MAX_COMMITS}`,'--format=%H%x00%P%x00%an%x00%s',`${targetRef}..${source.sha}`]);
 const commits=raw.split('\n').filter(Boolean).map(l=>{const [sha,parents,author,subject]=l.split('\0');return {sha,author,subject,merge:parents.trim().includes(' ')};}).reverse();
 const prot=token?await safe(()=>isProtected(forge,token,chosen,options)):null;
 const suggestion={...suggestPullRequest(source.name,commits,lang),type:pullRequestType(source.name,commits)};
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
 const keys=(v,error)=>{
  if(v==null)return [];
  if(!Array.isArray(v)||v.length>20||v.some(k=>typeof k!=='string'||!/^[\w.-]{1,100}$/.test(k)))throw error();
  return [...new Set(v)];
 };
 const labels=input.labels==null?[]:input.labels;
 if(!Array.isArray(labels)||labels.length>30||labels.some(l=>typeof l!=='string'||!l.trim()||l.length>255||/[\0,\r\n]/.test(l)))throw new GitError('Lista de labels inválida.');
 const labelIds=input.labelIds==null?[]:input.labelIds;
 if(!Array.isArray(labelIds)||labelIds.length>30||labelIds.some(n=>!Number.isSafeInteger(n)||n<1))throw new GitError('Lista de labels inválida.');
 return {title,body,draft:input.draft===true,removeSource:input.removeSource===true,browser:input.browser===true,
  reviewers:keys(input.reviewers,()=>new GitError('Lista de revisores inválida.')),assignees:keys(input.assignees,()=>new GitError('Lista de responsáveis inválida.')),labels:[...new Set(labels)],labelIds,
  subscribe:typeof input.subscribe==='boolean'?input.subscribe:undefined};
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
 if(data.browser)return done(msg('{source} está no remoto. Termine de abrir o pedido no navegador.'),{url:compareUrl(info.forge,{source:info.source.remoteName,target:info.target,title:data.title,body:data.body,reviewers:data.reviewers,assignees:data.assignees,labels:data.labels,labelIds:data.labelIds}),browser:true});
 try{
  const created=await createPullRequest(info.forge,token,{source:info.source.remoteName,target:info.target,title:data.title,body:data.body,draft:data.draft,removeSource:data.removeSource,reviewers:data.reviewers,assignees:data.assignees,labels:data.labels,subscribe:data.subscribe},ctx.options(info.forge.kind));
  const warnings=(created.warnings||[]).map(w=>tr(w.text,lang,{reason:w.reason}));
  return done(lab?msg('Merge request !{number} aberto: {source} → {target}.'):msg('Pull request #{number} aberto: {source} → {target}.'),{url:created.url,number:created.number,...(warnings.length?{warnings}:{})});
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
