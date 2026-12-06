// Read-only CI/CD state, isolated per open repository. No Git mutation here.
// Três fontes no mesmo formato de execução: GitHub Actions e GitLab CI (pelo remoto escolhido) e os deploys
// da Vercel ligados a esse repositório. Cada execução leva provider ('github' | 'gitlab' | 'vercel').
import {githubRead} from './github.mjs';
import {gitlabRead,gitlabRemote,projectRoute,GITLAB_HOST} from './gitlab.mjs';
import {vercelRead,vercelProjects,vercelDeployments,normalizeDeployment,vercelLogLines,validDeployId} from './vercel.mjs';
import {GitError} from './git.mjs';
import {errorText} from './i18n.mjs';

export function githubRemote(url){
 const match=/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url||'').trim());
 return match?`${match[1]}/${match[2]}`.toLowerCase():null;
}
export const runKey=r=>`${r.repository}/${r.id}/${r.attempt}`;
export const commitKey=(repository,sha)=>`${repository}@${sha}`;
export const running=r=>r.status!=='completed';
export function cleanActionsSettings(value={}){if(!value||typeof value!=='object')value={};return {remote:typeof value.remote==='string'?value.remote:null,notifications:value.notifications!==false};}
const positive=value=>Number.isSafeInteger(Number(value))&&Number(value)>0;
const safeURL=url=>typeof url==='string'&&url.startsWith('https://github.com/')?url:null;
export function normalizeRun(r,repository){
 return {provider:'github',repository,id:Number(r.id),attempt:Number(r.run_attempt)||1,workflow:r.name||r.display_title||'GitHub Actions',branch:r.head_branch||'',sha:r.head_sha||'',event:r.event||'',status:r.status,conclusion:r.conclusion||null,created:r.created_at,started:r.run_started_at||null,updated:r.updated_at,url:safeURL(r.html_url),actor:typeof (r.triggering_actor||r.actor)?.login==='string'?String((r.triggering_actor||r.actor).login).slice(0,100):null};
}
export function runsForCommit(runs,repository,sha){return runs.filter(r=>r.repository===repository&&r.sha===sha);}
const time=value=>typeof value==='string'&&!Number.isNaN(Date.parse(value))?value:null;

// Log de um job: a API responde com um redirecionamento para um endereço assinado. Só seguimos para os
// hosts de log do GitHub, sem mandar o token adiante, e guardamos no máximo `limit` bytes (o fim do log).
const LOG_HOSTS=/(^|\.)(blob\.core\.windows\.net|actions\.githubusercontent\.com)$/i;
export async function githubLog(token,route,{signal,api='https://api.github.com',fetcher=fetch,limit=4<<20}={}){
 const timed=()=>signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000);
 const request=async(url,options)=>{try{return await fetcher(url,{...options,signal:timed()});}catch(e){if(signal?.aborted)throw e;throw new GitError('Não foi possível falar com o GitHub. Verifique a internet.',502);}};
 let r=await request(api+route,{headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Briar-Git-Client',...(token?{Authorization:`Bearer ${token}`}:{})},redirect:'manual'});
 if([301,302,303,307,308].includes(r.status)){
  let target;try{target=new URL(r.headers.get('location')||'');}catch{target=null;}
  if(!target||target.protocol!=='https:'||!LOG_HOSTS.test(target.hostname))throw new GitError('O GitHub indicou um endereço inesperado para o log.',502);
  r=await request(target.href,{headers:{'User-Agent':'Briar-Git-Client'},redirect:'error'});
 }
 if(r.status===401)throw new GitError('O GitHub recusou o acesso: o token é inválido ou expirou.',401);
 if(r.status===403)throw new GitError('Sem permissão para ler o log. Conecte o GitHub com acesso ao repositório.',403);
 if(r.status===404||r.status===410)throw new GitError('O log deste job não está disponível.',404);
 if(!r.ok||!r.body)throw new GitError('O GitHub respondeu com erro {status}.',502,{status:r.status});
 const chunks=[];let size=0;
 for await(const chunk of r.body){chunks.push(chunk);size+=chunk.length;while(size>limit&&chunks.length>1)size-=chunks.shift().length;}
 return Buffer.concat(chunks).toString('utf8');
}
// Últimas linhas úteis antes do primeiro erro do job (a saída do passo que falhou), sem carimbo de hora nem cores.
export function logTail(text,max=14){
 const lines=String(text).replace(/\r/g,'').split('\n').map(l=>l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/,'').replace(/\x1b\[[0-9;?]*[A-Za-z]/g,''));
 const useful=l=>l.trim()&&!/^##\[(group|endgroup|debug)\]/.test(l)&&!/^\[command\]/.test(l);
 const first=lines.findIndex(l=>l.startsWith('##[error]'));
 let picked;
 if(first<0)picked=lines.filter(useful).slice(-max);
 else{
  let start=first;while(start>0&&!/^##\[(end)?group\]/.test(lines[start-1]))start--;
  picked=[...lines.slice(start,first).filter(useful).slice(-(max-1)),lines[first]];
 }
 return picked.map(l=>{
  const error=l.startsWith('##[error]'),warning=l.startsWith('##[warning]'),text=l.replace(/^##\[(error|warning|notice)\]/,'').slice(0,300);
  return {text,kind:error||/(✖|✗|\bnot ok\b|\bfail(ed|ure|s|ing)?\b|\b\w*error\b)/i.test(text)?'error':warning?'warning':/^\s+at\s/.test(text)?'dim':'normal'};
 });
}

// Fim de um log sem os marcadores do GitHub (GitLab CI, build da Vercel): sem cores nem seções do GitLab,
// até a linha "ERROR: Job failed" quando ela existe. lines: textos ou {text, error}.
export function plainTail(lines,max=14){
 const clean=String.raw`section_(?:start|end):\d+:[\w.-]+(?:\[[^\]]*\])?`;
 const list=lines.map(l=>typeof l==='string'?{text:l,error:false}:l).flatMap(l=>String(l.text).split('\n').map(text=>({error:!!l.error,text:text.replace(new RegExp(clean,'g'),'').split('\r').filter(p=>p.replace(/\x1b\[[0-9;?]*[A-Za-z]/g,'').trim()).pop()||''})))
  .map(l=>({...l,text:l.text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g,'').replace(/^\uFEFF/,'').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s+\d+[OE]\+?\s?/,'').trimEnd()}))
  .filter(l=>l.text.trim());
 const end=list.findIndex(l=>/^ERROR: Job failed/.test(l.text));
 return list.slice(0,end<0?list.length:end+1).slice(-max).map(({text,error})=>{
  text=text.slice(0,300);
  return {text,kind:error||/(✖|✗|\bnot ok\b|\bfail(ed|ure|s|ing)?\b|\b\w*error\b)/i.test(text)?'error':/\bwarn(ing)?\b/i.test(text)?'warning':/^\s+at\s/.test(text)?'dim':'normal'};
 });
}
// Texto de um log por HTTP (trace do GitLab): só GET, guarda o fim (limit bytes). Redirecionamento só para https e sem o token.
export async function textLog(url,headers,{signal,fetcher=fetch,limit=4<<20,unreachable}={}){
 const timed=()=>signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000);
 const request=async(target,h,redirect)=>{try{return await fetcher(target,{headers:h,redirect,signal:timed()});}catch(e){if(signal?.aborted)throw e;throw unreachable();}};
 let r=await request(url,headers,'manual');
 if([301,302,303,307,308].includes(r.status)){
  let target;try{target=new URL(r.headers.get('location')||'',url);}catch{target=null;}
  if(!target||target.protocol!=='https:')throw new GitError('O servidor indicou um endereço inesperado para o log.',502);
  r=await request(target.href,{'User-Agent':'Briar-Git-Client'},'error');
 }
 if(r.status===401||r.status===403)throw new GitError('Sem permissão para ler o log deste job.',403);
 if(r.status===404||r.status===410)throw new GitError('O log deste job não está disponível.',404);
 if(!r.ok||!r.body)throw new GitError('O servidor respondeu com erro {status} ao ler o log.',502,{status:r.status});
 const chunks=[];let size=0;
 for await(const chunk of r.body){chunks.push(chunk);size+=chunk.length;while(size>limit&&chunks.length>1)size-=chunks.shift().length;}
 return Buffer.concat(chunks).toString('utf8');
}

// Bounded conditional cache; promises deduplicate concurrent reads. Token changes invalidate private data.
const LIMITED={
 github:()=>new GitError('Limite de consultas ao GitHub atingido. Tente de novo em alguns minutos.',429),
 gitlab:()=>new GitError('Limite de consultas ao GitLab atingido. Tente de novo em alguns minutos.',429),
 vercel:()=>new GitError('Limite de consultas à Vercel atingido. Tente de novo em alguns minutos.',429),
};
export class ActionsClient{
 // read(token, route, options): githubRead, gitlabRead ou vercelRead. kind escolhe a mensagem do limite de consultas.
 constructor(token,options={},read=githubRead,kind='github'){this.token=token;this.options=options;this.read=read;this.kind=kind;this.cache=new Map();this.pending=new Map();this.retryAt=0;this.failures=0;this.auth=undefined;}
 async get(route,signal,{force=false}={}){
  const token=await this.token();signal?.throwIfAborted();
  if(token!==this.auth){this.cache.clear();this.auth=token;this.retryAt=0;}
  if(Date.now()<this.retryAt){const e=LIMITED[this.kind]();e.retryAt=this.retryAt;throw e;}
  const hit=this.cache.get(route);
  if(hit&&!force&&Date.now()-hit.at<10000)return hit;
  if(this.pending.has(route))return this.pending.get(route);
  const promise=(async()=>{
   try{
    const value=await this.read(token,route,{...this.options,signal,etag:hit?.etag});
    signal?.throwIfAborted();
    const result=value.unchanged?{...hit,at:Date.now()}:{...value,at:Date.now()};
    this.cache.delete(route);this.cache.set(route,result);
    while(this.cache.size>64)this.cache.delete(this.cache.keys().next().value);
    this.failures=0;return result;
   }catch(e){if(e.status===429){this.retryAt=Math.max(e.retryAt||0,Date.now()+Math.min(300000,15000*2**++this.failures));}throw e;}
   finally{this.pending.delete(route);}
  })();
  this.pending.set(route,promise);return promise;
 }
}
const validId=id=>positive(id)||validDeployId(id);

// ---- GitHub Actions ----
class GitHubSource{
 constructor(client){this.kind='github';this.client=client;}
 // true: há workflow ativo · false: nenhum · null: não deu para saber.
 async active(repository,signal,force){
  for(let page=1;page<=10;page++){
   const result=await this.client.get(`/repos/${repository}/actions/workflows?per_page=100&page=${page}`,signal,{force});
   signal.throwIfAborted();
   if(!Array.isArray(result.data.workflows))return null;
   if(result.data.workflows.some(workflow=>workflow.state==='active'))return true;
   if(!/rel="next"/.test(result.link))return false;
  }
  return null;
 }
 async list(repository,{page=1,branch,sha},signal,force){
  const query=sha?{per_page:'50',head_sha:sha,...(branch?{branch}:{}),page:'1'}:{per_page:'50',page:String(page),...(branch?{branch}:{})};
  const result=await this.client.get(`/repos/${repository}/actions/runs?${new URLSearchParams(query)}`,signal,{force});
  return {runs:(result.data.workflow_runs||[]).filter(r=>positive(r.id)).map(r=>normalizeRun(r,repository)),more:/rel="next"/.test(result.link)};
 }
 async run(run,signal,force){
  const result=await this.client.get(`/repos/${run.repository}/actions/runs/${run.id}`,signal,{force});
  return positive(result.data?.id)?normalizeRun(result.data,run.repository):null;
 }
 async jobs({repository,id,attempt},page,signal){
  const result=await this.client.get(`/repos/${repository}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=50&page=${page}`,signal);
  return {jobs:(result.data.jobs||[]).map(j=>({id:j.id,name:j.name,status:j.status,conclusion:j.conclusion,url:safeURL(j.html_url),started:time(j.started_at),completed:time(j.completed_at),steps:(j.steps||[]).map(s=>({number:s.number,name:s.name,status:s.status,conclusion:s.conclusion,started:time(s.started_at),completed:time(s.completed_at)}))})),more:/rel="next"/.test(result.link)};
 }
 async log({repository,id,attempt},job,signal){
  const info=await this.client.get(`/repos/${repository}/actions/jobs/${Number(job)}`,signal);
  if(Number(info.data.run_id)!==Number(id)||Number(info.data.run_attempt||1)!==Number(attempt))throw new GitError('Esse job não pertence à execução.',404);
  if(info.data.status!=='completed')return {lines:[],pending:true};
  const text=await githubLog(await this.client.token(),`/repos/${repository}/actions/jobs/${Number(job)}/logs`,{signal,api:this.client.options.api,fetcher:this.client.options.fetcher});
  return {lines:logTail(text),pending:false};
 }
}

// ---- GitLab CI ----
const GITLAB_STATES={created:['queued',null],waiting_for_resource:['queued',null],preparing:['queued',null],pending:['queued',null],scheduled:['queued',null],running:['in_progress',null],canceling:['in_progress',null],
 success:['completed','success'],failed:['completed','failure'],canceled:['completed','cancelled'],skipped:['completed','skipped'],manual:['completed','action_required']};
const gitlabState=s=>GITLAB_STATES[s]||['completed','neutral'];
const gitlabURL=(url,host)=>typeof url==='string'&&url.startsWith(`https://${host}/`)?url:null;
export function normalizePipeline(p,repository,host=GITLAB_HOST){
 const [status,conclusion]=gitlabState(p.status);
 const created=time(p.created_at)||new Date(0).toISOString();
 return {provider:'gitlab',repository,id:Number(p.id),attempt:1,workflow:typeof p.name==='string'&&p.name.trim()?p.name.trim().slice(0,200):'GitLab CI',branch:String(p.ref||''),sha:String(p.sha||'').toLowerCase(),event:String(p.source||''),
  status,conclusion,created,started:time(p.started_at)||(status==='queued'?null:created),updated:time(p.finished_at)&&status==='completed'?time(p.updated_at)||time(p.finished_at):time(p.updated_at)||created,
  url:gitlabURL(p.web_url,host),actor:typeof p.user?.username==='string'?p.user.username.slice(0,100):null};
}
class GitLabSource{
 constructor(token,host,options){
  this.kind='gitlab';this.host=host;this.options=options;
  this.client=new ActionsClient(token,options,(t,route,o)=>gitlabRead(t,route,{...o,host:this.host()}),'gitlab');
 }
 // Projeto com pipeline, ou ainda sem nenhuma mas com .gitlab-ci.yml no commit atual.
 async active(repository,signal,force,repo){
  const result=await this.client.get(`${projectRoute(repository)}/pipelines?per_page=1`,signal,{force});
  signal.throwIfAborted();
  if(Array.isArray(result.data)&&result.data.length)return true;
  try{return !!(await repo.git(['ls-tree','--name-only','HEAD','.gitlab-ci.yml','.gitlab-ci.yaml'])).trim();}catch{return false;}
 }
 async list(repository,{page=1,branch,sha},signal,force){
  const query=new URLSearchParams({per_page:'50',page:String(sha?1:page),...(branch?{ref:branch}:{}),...(sha?{sha}:{})});
  const result=await this.client.get(`${projectRoute(repository)}/pipelines?${query}`,signal,{force});
  return {runs:(Array.isArray(result.data)?result.data:[]).filter(p=>positive(p?.id)).map(p=>normalizePipeline(p,repository,this.host())),more:!!result.next};
 }
 async run(run,signal,force){
  const result=await this.client.get(`${projectRoute(run.repository)}/pipelines/${Number(run.id)}`,signal,{force});
  return positive(result.data?.id)?normalizePipeline(result.data,run.repository,this.host()):null;
 }
 // Jobs do GitLab não têm passos: o job é a unidade (com o estágio no nome) e o log vem do trace.
 async jobs(run,page,signal){
  const result=await this.client.get(`${projectRoute(run.repository)}/pipelines/${Number(run.id)}/jobs?per_page=50&page=${page}`,signal);
  const host=this.host();
  const jobs=(Array.isArray(result.data)?result.data:[]).filter(j=>positive(j?.id)).sort((a,b)=>a.id-b.id).map(j=>{const [status,conclusion]=gitlabState(j.status);
   return {id:j.id,name:typeof j.stage==='string'&&j.stage?`${j.stage} › ${j.name}`:String(j.name||j.id),status,conclusion,url:gitlabURL(j.web_url,host),started:time(j.started_at),completed:time(j.finished_at),steps:[]};});
  return {jobs,more:!!result.next};
 }
 async log(run,job,signal){
  const route=`${projectRoute(run.repository)}/jobs/${Number(job)}`;
  const info=await this.client.get(route,signal);
  if(Number(info.data?.pipeline?.id)!==Number(run.id))throw new GitError('Esse job não pertence à execução.',404);
  if(gitlabState(info.data.status)[0]!=='completed')return {lines:[],pending:true};
  const token=await this.client.token();
  const text=await textLog(`${this.options.api||`https://${this.host()}/api/v4`}${route}/trace`,{Accept:'text/plain','User-Agent':'Briar-Git-Client',...(token?{Authorization:`Bearer ${token}`}:{})},{signal,fetcher:this.options.fetcher,unreachable:()=>new GitError('Não foi possível falar com o GitLab. Verifique a internet e o endereço do servidor.',502)});
  return {lines:plainTail(text.split('\n')),pending:false};
 }
}

// ---- Vercel ----
class VercelSource{
 constructor(token,options){this.kind='vercel';this.options=options;this.client=new ActionsClient(token,options,vercelRead,'vercel');this.catalog=null;this.loading=null;}
 // Projetos da Vercel ligados a este repositório ({provider, host, repository}). Sem conta conectada: nenhum.
 async projects(remote,signal){
  const token=await this.client.token();
  if(!token){this.catalog=null;return [];}
  if(!this.catalog||this.catalog.token!==token||Date.now()-this.catalog.at>300000){
   if(Date.now()<this.client.retryAt){const e=new GitError('Limite de consultas à Vercel atingido. Tente de novo em alguns minutos.',429);e.retryAt=this.client.retryAt;throw e;}
   this.loading??=vercelProjects(token,this.options).then(list=>{this.catalog={token,list,at:Date.now()};},e=>{
    // Falhou: tenta de novo em 1 minuto, mantendo a lista que já existia.
    this.catalog={token,list:this.catalog?.token===token?this.catalog.list:[],at:Date.now()-240000};
    if(e?.status===429)this.client.retryAt=Math.max(this.client.retryAt,e.retryAt||0);
    throw e;
   }).finally(()=>{this.loading=null;});
   await this.loading;
  }
  signal?.throwIfAborted();
  return this.catalog.list.filter(p=>p.provider===remote.provider&&p.repository===remote.repository&&(p.provider!=='gitlab'||p.host===remote.host));
 }
 async list(remote,projects,{branch,sha},signal,force){
  const out=[];
  for(const project of projects.slice(0,5)){
   out.push(...await vercelDeployments((route,s,o)=>this.client.get(route,s,o),project,remote.repository,{branch,sha,limit:sha?10:20},signal,force));
   signal.throwIfAborted();
  }
  return out;
 }
 project(run){return this.catalog?.list.find(p=>p.id===run.project)||null;}
 async run(run,signal,force){
  const project=this.project(run);if(!project)return null;
  const result=await this.client.get(`/v13/deployments/${encodeURIComponent(run.id)}${project.teamId?`?teamId=${encodeURIComponent(project.teamId)}`:''}`,signal,{force});
  return validDeployId(String(result.data?.uid||result.data?.id||''))?normalizeDeployment(result.data,project,run.repository):null;
 }
 // Um deploy é um job só ("Build"), sem passos; o log é o do build.
 async jobs(run){
  return {jobs:[{id:1,name:'Build',status:run.status,conclusion:run.conclusion,url:run.url,started:run.started,completed:run.status==='completed'?run.updated:null,steps:[]}],more:false};
 }
 async log(run,job,signal){
  if(Number(job)!==1)throw new GitError('Esse job não pertence à execução.',404);
  if(run.status!=='completed')return {lines:[],pending:true};
  const project=this.project(run);
  const result=await this.client.get(`/v3/deployments/${encodeURIComponent(run.id)}/events?builds=1&direction=backward&limit=300&follow=0${project?.teamId?`&teamId=${encodeURIComponent(project.teamId)}`:''}`,signal);
  const lines=plainTail(vercelLogLines(result.data));
  if(run.error&&run.conclusion==='failure'&&!lines.some(l=>l.text.includes(run.error)))lines.push({text:run.error,kind:'error'});
  return {lines,pending:false};
 }
}

export class GitHubActions{
 // options: {fetcher, api, interval, wait} e, para as outras fontes,
 //  gitlab: {token: async ()=>token|null, host: ()=>'gitlab.com'} · vercel: {token: async ()=>token|null}
 //  gitlabApi / vercelApi (testes): base das APIs.
 constructor(repo,token,settings,options={}){
  this.repo=repo;this.settings=cleanActionsSettings(settings);this.client=new ActionsClient(token,options);
  this.gitlabHost=options.gitlab?.host||(()=>GITLAB_HOST);
  this.sources={
   github:new GitHubSource(this.client),
   gitlab:new GitLabSource(options.gitlab?.token||(async()=>null),this.gitlabHost,{fetcher:options.fetcher,api:options.gitlabApi}),
   vercel:new VercelSource(options.vercel?.token||(async()=>null),{fetcher:options.fetcher,api:options.vercelApi}),
  };
  this.interval=options.interval||15000;this.wait=options.wait||120000;
  this.remotes=[];this.repository=null;this.provider=null;this.branch=null;this.filter='';this.page=1;this.more=false;this.listed=[];this.listedHost=[];this.listedDeploys=[];this.context=null;this.initialized=false;
  this.workflows=new Map();this.deploys=[];this.deployError=null;this.runs=new Map();this.tracked=new Map();this.watches=new Map();this.notices=[];this.announced=new Set();this.seq=0;
  this.error=null;this.checked=null;this.visibleUntil=0;this.disposed=false;this.controller=new AbortController();this.logs=new Map();
 }
 // Servidor de CI do remoto: GitHub ou GitLab (o servidor do GitLab conectado no Briar).
 detect(url){
  const github=githubRemote(url);if(github)return {provider:'github',repository:github};
  const gitlab=gitlabRemote(url,this.gitlabHost());return gitlab?{provider:'gitlab',repository:gitlab}:null;
 }
 hostOf(provider){return provider==='gitlab'?this.gitlabHost():'github.com';}
 async inventory(){
  const names=(await this.repo.git(['remote'])).trim().split('\n').filter(Boolean);
  const remotes=await Promise.all(names.map(async name=>({name,fetch:this.detect((await this.repo.git(['remote','get-url',name])).trim()),push:this.detect((await this.repo.git(['remote','get-url','--push',name])).trim())})));
  this.remotes=remotes.flatMap(({name,fetch,push})=>[
   ...(fetch?[{name,repository:fetch.repository,pushRepository:push?.repository||null,provider:fetch.provider,refRemote:name}]:[]),
   ...(push&&(push.repository!==fetch?.repository||push.provider!==fetch?.provider)?[{name:name+' (push)',refRemote:name,repository:push.repository,pushRepository:push.repository,provider:push.provider}]:[]),
  ]);
  const current=(await this.repo.git(['branch','--show-current'])).trim();
  const remote=(await this.repo.git(['config','--get',`branch.${current}.remote`],{allow:[0,1]})).trim();
  const selected=this.remotes.find(r=>r.name===this.settings.remote)||this.remotes.find(r=>r.name===remote)||this.remotes.find(r=>r.name==='origin')||this.remotes[0];
  this.repository=selected?.repository||null;this.provider=selected?.provider||null;
  const refs=await this.repo.refs();
  const merge=(await this.repo.git(['config','--get',`branch.${current}.merge`],{allow:[0,1]})).trim();
  const branch=selected?.refRemote===remote&&merge.startsWith('refs/heads/')?merge.slice(11):current;
  this.branch=selected&&refs.branches.some(b=>b.remote&&b.name===`${selected.refRemote}/${branch}`)?branch:null;
 }
 async configure(input){
  if(input.remote!==undefined&&!this.remotes.some(r=>r.name===input.remote))throw new GitError('Remoto GitHub inválido.');
  if(input.remote!==undefined&&input.remote!==this.settings.remote){this.controller.abort();this.controller=new AbortController();await this.refreshing;this.settings.remote=input.remote;this.page=1;this.filter='';this.error=null;this.deployError=null;this.checked=null;await this.inventory();this.filter=this.branch||'';this.context=JSON.stringify([this.repository,this.branch]);}
  if(typeof input.notifications==='boolean'){this.settings.notifications=input.notifications;if(!input.notifications)this.notices=[];}
 }
 // Execuções do GitHub como a API devolve (normaliza aqui).
 accept(raw,repository,options){this.acceptRuns(raw.filter(item=>positive(item?.id)).map(item=>normalizeRun(item,repository)),options);}
 // Execuções já normalizadas, de qualquer fonte.
 acceptRuns(list,{observe=true}={}){
  for(const next of list){
   if(!validId(next.id))continue;
   const key=runKey(next),prev=this.runs.get(key),repository=next.repository;
   if(prev&&(Date.parse(prev.updated)>Date.parse(next.updated)||prev.status==='completed'&&next.status!=='completed'))continue;
   // The run id stays the same across reruns; attempts have independent state/jobs.
   this.runs.delete(key);this.runs.set(key,next);
   if(observe&&running(next))this.tracked.set(key,{...next,until:this.tracked.get(key)?.until||Date.now()+86400000});
   const watched=[...this.watches.values()].some(w=>Date.now()<w.until&&w.repository===repository&&w.sha===next.sha&&w.ref.replace(/^refs\/(heads|tags)\//,'')===next.branch&&Date.parse(next.updated)>=w.since);
   if((prev&&running(prev)&&this.tracked.has(key)||!prev&&watched)&&!running(next)&&['success','failure'].includes(next.conclusion)&&this.settings.notifications&&!this.announced.has(key)){
    this.announced.add(key);while(this.announced.size>512)this.announced.delete(this.announced.values().next().value);
    this.notices.push({seq:++this.seq,run:next});this.notices=this.notices.slice(-20);
   }
   if(!running(next))this.tracked.delete(key);
   // A newer attempt supersedes monitoring the old attempt without changing its cached jobs.
   for(const [k,r] of this.tracked)if(r.repository===repository&&r.provider===next.provider&&r.id===next.id&&r.attempt<next.attempt)this.tracked.delete(k);
  }
  while(this.runs.size>300){const key=[...this.runs.keys()].find(k=>!this.tracked.has(k))||this.runs.keys().next().value;this.runs.delete(key);this.tracked.delete(key);}
 }
 async checkWorkflows(repository,signal,force=false,provider=this.provider||'github'){
  const cached=this.workflows.get(repository);
  if(cached&&!force&&Date.now()-cached.at<60000)return;
  try{
   const active=await this.sources[provider].active(repository,signal,force,this.repo);
   this.workflows.set(repository,{active,at:Date.now()});
   while(this.workflows.size>32)this.workflows.delete(this.workflows.keys().next().value);
  }catch(error){
   if(!signal.aborted&&[401,403,404].includes(error.status))this.workflows.set(repository,{active:null,at:Date.now()});
   throw error;
  }
 }
 // Ordem da lista: GitHub/GitLab e deploys juntos, do mais novo para o mais velho.
 mergeListed(){
  if(!this.listedDeploys.length){this.listed=this.listedHost;return;}
  const created=key=>Date.parse(this.runs.get(key)?.created)||0;
  this.listed=[...new Set([...this.listedHost,...this.listedDeploys])].sort((a,b)=>created(b)-created(a));
 }
 async refresh({force=false}={}){
  if(this.disposed)return;
  if(this.refreshing)return this.refreshing;
  const signal=this.controller.signal;
  this.refreshing=(async()=>{
   await Promise.resolve(); // Set the shared promise even when there are no remote requests.
   const problems=new Map();
   const read=async(key,task)=>{
    try{await task();}catch(e){if(signal.aborted)throw e;problems.set(key,e);}
   };
   const deploys=async(remote,query)=>{
    const projects=await this.sources.vercel.projects(remote,signal);
    if(!projects.length)return [];
    const runs=await this.sources.vercel.list(remote,projects,query,signal,force);
    signal.throwIfAborted();this.acceptRuns(runs);return runs;
   };
   try{
    const remote=this.repository?{provider:this.provider,host:this.hostOf(this.provider),repository:this.repository}:null;
    if(remote)await read(this.repository,()=>this.checkWorkflows(this.repository,signal,force));
    if(remote)await read('vercel',async()=>{this.deploys=await this.sources.vercel.projects(remote,signal);});
    else this.deploys=[];
    if(remote)await read(this.repository,async()=>{
     const result=await this.sources[this.provider].list(this.repository,{page:this.page,branch:this.filter||undefined},signal,force);
     signal.throwIfAborted();this.acceptRuns(result.runs);
     this.listedHost=result.runs.map(runKey);
     this.more=result.more;this.checked=new Date().toISOString();
    });
    if(remote&&this.page===1&&this.deploys.length)await read('vercel',async()=>{this.listedDeploys=(await deploys(remote,{branch:this.filter||undefined})).map(runKey);});
    else this.listedDeploys=[];
    this.mergeListed();
    for(const watch of this.watches.values()){
     if(Date.now()<watch.until){
      const provider=watch.provider||'github',branch=watch.ref.startsWith('refs/heads/')?watch.ref.slice(11):undefined;
      await read(watch.repository,async()=>{const result=await this.sources[provider].list(watch.repository,{sha:watch.sha,branch},signal,force);signal.throwIfAborted();this.acceptRuns(result.runs);});
      await read('vercel',()=>deploys({provider,host:this.hostOf(provider),repository:watch.repository},{sha:watch.sha}));
     }
     watch.waiting=Date.now()<watch.until&&!runsForCommit([...this.runs.values()],watch.repository,watch.sha).some(r=>r.branch===watch.ref.replace(/^refs\/(heads|tags)\//,''));
    }
    for(const [key,tracked] of [...this.tracked]){
     if(Date.now()>tracked.until){this.tracked.delete(key);continue;}
     const provider=tracked.provider||'github';
     await read(provider==='vercel'?'vercel':tracked.repository,async()=>{
      const next=await this.sources[provider].run(tracked,signal,force);
      signal.throwIfAborted();if(next)this.acceptRuns([next]);else if(provider==='vercel')this.tracked.delete(key);
     });
    }
    this.error=problems.get(this.repository)||null;this.deployError=problems.get('vercel')||null;this.anyError=problems.size>0;
   }catch(e){if(!signal.aborted)this.error=e;}
   finally{this.refreshing=null;if(!signal.aborted){clearTimeout(this.timer);this.timer=null;this.schedule();}}
  })();
  return this.refreshing;
 }
 schedule(){
  const work=this.tracked.size||[...this.watches.values()].some(w=>Date.now()<w.until)||Date.now()<this.visibleUntil;
  if(this.disposed||!work){clearTimeout(this.timer);this.timer=null;return;}
  if(this.timer)return;
  const retryAt=Math.max(this.client.retryAt,this.sources.gitlab.client.retryAt,this.sources.vercel.client.retryAt);
  const delay=Math.max(this.interval,retryAt-Date.now(),this.error||this.anyError?Math.min(300000,this.interval*2**Math.min(5,this.errors=(this.errors||0)+1)):0);
  if(!this.error&&!this.anyError)this.errors=0;
  this.timer=setTimeout(()=>{this.timer=null;void this.refresh();},delay);this.timer.unref?.();
 }
 async open({visible=false,refresh=false,branch,page,current=false}={}){
  const initial=!this.initialized;
  await this.inventory();
  const context=JSON.stringify([this.repository,this.branch]);
  if(initial||current||this.context!==context){branch=this.branch||'';page=1;refresh=true;}
  this.context=context;this.initialized=true;
  if(visible)this.visibleUntil=Date.now()+40000;
  else this.visibleUntil=0;
  if(branch!==undefined&&branch!==this.filter||page!==undefined&&Number(page)!==this.page){
   this.controller.abort();this.controller=new AbortController();
   // Wait for obsolete refresh to settle before starting the next scope.
   await this.refreshing;
   if(branch!==undefined)this.filter=String(branch).slice(0,1024);
   this.page=positive(page)?Math.min(100,Number(page)):1;
   refresh=true;
  }
  if(initial||refresh)await this.refresh({force:refresh});
  this.schedule();return this;
 }
 async pushed({remote,url,ref,sha}){
  const found=this.detect(url);if(!found||this.disposed)return;
  const {repository,provider}=found;
  const key=commitKey(repository,sha)+'#'+ref;
  this.watches.set(key,{repository,provider,remote,ref,sha,since:Date.now(),until:Date.now()+this.wait,waiting:true});
  while(this.watches.size>30)this.watches.delete(this.watches.keys().next().value);
  void this.refresh({force:true});this.schedule();
 }
 cached({repository,id,attempt}){
  if(!validId(id)||!positive(attempt))return null;
  return this.runs.get(runKey({repository,id,attempt}))||null;
 }
 async jobs({repository,id,attempt,page=1},signal){
  const run=this.cached({repository,id,attempt});
  if(!run||!positive(page)||Number(page)>100)throw new GitError('Execução fora do cache. Atualize o painel.',404);
  return this.sources[run.provider||'github'].jobs(run,Number(page),AbortSignal.any([this.controller.signal,signal]));
 }
 // Fim do log de um job concluído da execução em cache (para mostrar onde falhou). Logs concluídos não mudam: ficam em cache.
 async jobLog({repository,id,attempt,job},signal){
  const run=this.cached({repository,id,attempt});
  if(!run||!positive(job))throw new GitError('Execução fora do cache. Atualize o painel.',404);
  const provider=run.provider||'github';
  const key=provider==='github'?`${repository}/${Number(job)}`:`${provider}:${repository}/${run.id}/${Number(job)}`,hit=this.logs.get(key);if(hit)return hit;
  const result=await this.sources[provider].log(run,job,AbortSignal.any([this.controller.signal,signal]));
  if(!result.pending){this.logs.set(key,result);while(this.logs.size>16)this.logs.delete(this.logs.keys().next().value);}
  return result;
 }
 view(lang){
  const host=this.workflows.get(this.repository)?.active??null;
  return {remotes:this.remotes,repository:this.repository,provider:this.provider,branch:this.branch,filter:this.filter,page:this.page,more:this.more,
   settings:this.settings,hasWorkflows:this.deploys.length?true:host,hasPipelines:host,deploys:this.deploys.map(p=>({name:p.name,team:p.team||null})),listed:this.listed,runs:[...this.runs.values()].filter(r=>r.repository===this.repository).reverse(),watches:[...this.watches.values()].filter(w=>w.repository===this.repository).map(w=>({...w,waiting:w.waiting&&Date.now()<w.until})),
   notices:this.notices,checked:this.checked,busy:!!this.refreshing,following:!!(this.tracked.size||[...this.watches.values()].some(w=>Date.now()<w.until)),
   error:this.error?{message:errorText(this.error,lang),status:this.error.status||502,retryAt:this.client.retryAt||this.sources.gitlab.client.retryAt||null}:null,
   deployError:this.deployError?{message:errorText(this.deployError,lang),status:this.deployError.status||502,retryAt:this.sources.vercel.client.retryAt||null}:null};
 }
 clearSources(){for(const source of Object.values(this.sources))source.client.cache.clear();this.sources.vercel.catalog=null;this.deploys=[];this.listedDeploys=[];}
 reset(){this.controller.abort();this.controller=new AbortController();this.clearSources();this.workflows.clear();this.runs.clear();this.tracked.clear();this.notices=[];this.announced.clear();this.logs.clear();this.checked=null;this.initialized=false;this.schedule();}
 dispose(){this.disposed=true;clearTimeout(this.timer);this.controller.abort();this.runs.clear();this.workflows.clear();this.clearSources();this.watches.clear();this.tracked.clear();this.announced.clear();this.logs.clear();}
}
