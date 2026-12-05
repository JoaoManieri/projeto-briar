// Read-only GitHub Actions state, isolated per open repository. No Git mutation here.
import {githubRead} from './github.mjs';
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
 return {repository,id:Number(r.id),attempt:Number(r.run_attempt)||1,workflow:r.name||r.display_title||'GitHub Actions',branch:r.head_branch||'',sha:r.head_sha||'',event:r.event||'',status:r.status,conclusion:r.conclusion||null,created:r.created_at,started:r.run_started_at||null,updated:r.updated_at,url:safeURL(r.html_url),actor:typeof (r.triggering_actor||r.actor)?.login==='string'?String((r.triggering_actor||r.actor).login).slice(0,100):null};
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

// Bounded conditional cache; promises deduplicate concurrent reads. Token changes invalidate private data.
export class ActionsClient{
 constructor(token,options={}){this.token=token;this.options=options;this.cache=new Map();this.pending=new Map();this.retryAt=0;this.failures=0;this.auth=undefined;}
 async get(route,signal,{force=false}={}){
  const token=await this.token();signal?.throwIfAborted();
  if(token!==this.auth){this.cache.clear();this.auth=token;this.retryAt=0;}
  if(Date.now()<this.retryAt){const e=new GitError('Limite de consultas ao GitHub atingido. Tente de novo em alguns minutos.',429);e.retryAt=this.retryAt;throw e;}
  const hit=this.cache.get(route);
  if(hit&&!force&&Date.now()-hit.at<10000)return hit;
  if(this.pending.has(route))return this.pending.get(route);
  const promise=(async()=>{
   try{
    const value=await githubRead(token,route,{...this.options,signal,etag:hit?.etag});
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
export class GitHubActions{
 constructor(repo,token,settings,options={}){
  this.repo=repo;this.settings=cleanActionsSettings(settings);this.client=new ActionsClient(token,options);
  this.interval=options.interval||15000;this.wait=options.wait||120000;
  this.remotes=[];this.repository=null;this.branch=null;this.filter='';this.page=1;this.more=false;this.listed=[];this.context=null;this.initialized=false;
  this.workflows=new Map();this.runs=new Map();this.tracked=new Map();this.watches=new Map();this.notices=[];this.announced=new Set();this.seq=0;
  this.error=null;this.checked=null;this.visibleUntil=0;this.disposed=false;this.controller=new AbortController();this.logs=new Map();
 }
 async inventory(){
  const names=(await this.repo.git(['remote'])).trim().split('\n').filter(Boolean);
  const remotes=await Promise.all(names.map(async name=>({name,repository:githubRemote((await this.repo.git(['remote','get-url',name])).trim()),pushRepository:githubRemote((await this.repo.git(['remote','get-url','--push',name])).trim())})));
  this.remotes=remotes.flatMap(r=>[...(r.repository?[{...r,refRemote:r.name}]:[]),...(r.pushRepository&&r.pushRepository!==r.repository?[{name:r.name+' (push)',refRemote:r.name,repository:r.pushRepository,pushRepository:r.pushRepository}]:[])]);
  const current=(await this.repo.git(['branch','--show-current'])).trim();
  const remote=(await this.repo.git(['config','--get',`branch.${current}.remote`],{allow:[0,1]})).trim();
  const selected=this.remotes.find(r=>r.name===this.settings.remote)||this.remotes.find(r=>r.name===remote)||this.remotes.find(r=>r.name==='origin')||this.remotes[0];
  this.repository=selected?.repository||null;
  const refs=await this.repo.refs();
  const merge=(await this.repo.git(['config','--get',`branch.${current}.merge`],{allow:[0,1]})).trim();
  const branch=selected?.refRemote===remote&&merge.startsWith('refs/heads/')?merge.slice(11):current;
  this.branch=selected&&refs.branches.some(b=>b.remote&&b.name===`${selected.refRemote}/${branch}`)?branch:null;
 }
 async configure(input){
  if(input.remote!==undefined&&!this.remotes.some(r=>r.name===input.remote))throw new GitError('Remoto GitHub inválido.');
  if(input.remote!==undefined&&input.remote!==this.settings.remote){this.controller.abort();this.controller=new AbortController();await this.refreshing;this.settings.remote=input.remote;this.page=1;this.filter='';this.error=null;this.checked=null;await this.inventory();this.filter=this.branch||'';this.context=JSON.stringify([this.repository,this.branch]);}
  if(typeof input.notifications==='boolean'){this.settings.notifications=input.notifications;if(!input.notifications)this.notices=[];}
 }
 accept(raw,repository,{observe=true}={}){
  for(const item of raw){
   if(!positive(item.id))continue;
   const next=normalizeRun(item,repository),key=runKey(next),prev=this.runs.get(key);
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
   for(const [k,r] of this.tracked)if(r.repository===repository&&r.id===next.id&&r.attempt<next.attempt)this.tracked.delete(k);
  }
  while(this.runs.size>300){const key=[...this.runs.keys()].find(k=>!this.tracked.has(k))||this.runs.keys().next().value;this.runs.delete(key);this.tracked.delete(key);}
 }
 async list(repository,query,signal,force=false){
  const result=await this.client.get(`/repos/${repository}/actions/runs?${new URLSearchParams({per_page:'50',...query})}`,signal,{force});
  signal.throwIfAborted();this.accept(result.data.workflow_runs||[],repository);
  return result;
 }
 async checkWorkflows(repository,signal,force=false){
  const cached=this.workflows.get(repository);
  if(cached&&!force&&Date.now()-cached.at<60000)return;
  let active=null;
  try{
   for(let page=1;page<=10;page++){
    const result=await this.client.get(`/repos/${repository}/actions/workflows?per_page=100&page=${page}`,signal,{force});
    signal.throwIfAborted();
    if(!Array.isArray(result.data.workflows))break;
    if(result.data.workflows.some(workflow=>workflow.state==='active')){active=true;break;}
    if(!/rel="next"/.test(result.link)){active=false;break;}
   }
   this.workflows.set(repository,{active,at:Date.now()});
   while(this.workflows.size>32)this.workflows.delete(this.workflows.keys().next().value);
  }catch(error){
   if(!signal.aborted&&[401,403,404].includes(error.status))this.workflows.set(repository,{active:null,at:Date.now()});
   throw error;
  }
 }
 async refresh({force=false}={}){
  if(this.disposed)return;
  if(this.refreshing)return this.refreshing;
  const signal=this.controller.signal;
  this.refreshing=(async()=>{
   await Promise.resolve(); // Set the shared promise even when there are no remote requests.
   const problems=new Map();
   const read=async(repository,task)=>{
    try{await task();}catch(e){if(signal.aborted)throw e;problems.set(repository,e);}
   };
   try{
    if(this.repository)await read(this.repository,()=>this.checkWorkflows(this.repository,signal,force));
    if(this.repository)await read(this.repository,async()=>{
     const result=await this.list(this.repository,{page:String(this.page),...(this.filter?{branch:this.filter}:{})},signal,force);
     this.listed=(result.data.workflow_runs||[]).map(r=>runKey(normalizeRun(r,this.repository)));
     this.more=/rel="next"/.test(result.link);this.checked=new Date().toISOString();
    });
    for(const watch of this.watches.values()){
     if(Date.now()<watch.until)await read(watch.repository,()=>this.list(watch.repository,{head_sha:watch.sha,...(watch.ref.startsWith('refs/heads/')?{branch:watch.ref.slice(11)}:{}),page:'1'},signal,force));
     watch.waiting=Date.now()<watch.until&&!runsForCommit([...this.runs.values()],watch.repository,watch.sha).some(r=>r.branch===watch.ref.replace(/^refs\/(heads|tags)\//,''));
    }
    for(const [key,tracked] of [...this.tracked]){
     if(Date.now()>tracked.until){this.tracked.delete(key);continue;}
     await read(tracked.repository,async()=>{
      const result=await this.client.get(`/repos/${tracked.repository}/actions/runs/${tracked.id}`,signal,{force});
      signal.throwIfAborted();this.accept([result.data],tracked.repository);
     });
    }
    this.error=problems.get(this.repository)||null;this.anyError=problems.size>0;
   }catch(e){if(!signal.aborted)this.error=e;}
   finally{this.refreshing=null;if(!signal.aborted){clearTimeout(this.timer);this.timer=null;this.schedule();}}
  })();
  return this.refreshing;
 }
 schedule(){
  const work=this.tracked.size||[...this.watches.values()].some(w=>Date.now()<w.until)||Date.now()<this.visibleUntil;
  if(this.disposed||!work){clearTimeout(this.timer);this.timer=null;return;}
  if(this.timer)return;
  const delay=Math.max(this.interval,this.client.retryAt-Date.now(),this.error||this.anyError?Math.min(300000,this.interval*2**Math.min(5,this.errors=(this.errors||0)+1)):0);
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
  const repository=githubRemote(url);if(!repository||this.disposed)return;
  const key=commitKey(repository,sha)+'#'+ref;
  this.watches.set(key,{repository,remote,ref,sha,since:Date.now(),until:Date.now()+this.wait,waiting:true});
  while(this.watches.size>30)this.watches.delete(this.watches.keys().next().value);
  void this.refresh({force:true});this.schedule();
 }
 async jobs({repository,id,attempt,page=1},signal){
  if(!positive(id)||!positive(attempt)||!positive(page)||Number(page)>100||!this.runs.has(runKey({repository,id,attempt})))throw new GitError('Execução fora do cache. Atualize o painel.',404);
  const result=await this.client.get(`/repos/${repository}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=50&page=${page}`,AbortSignal.any([this.controller.signal,signal]));
  return {jobs:(result.data.jobs||[]).map(j=>({id:j.id,name:j.name,status:j.status,conclusion:j.conclusion,url:safeURL(j.html_url),started:time(j.started_at),completed:time(j.completed_at),steps:(j.steps||[]).map(s=>({number:s.number,name:s.name,status:s.status,conclusion:s.conclusion,started:time(s.started_at),completed:time(s.completed_at)}))})),more:/rel="next"/.test(result.link)};
 }
 // Fim do log de um job concluído da execução em cache (para mostrar onde falhou). Logs concluídos não mudam: ficam em cache.
 async jobLog({repository,id,attempt,job},signal){
  if(!positive(id)||!positive(attempt)||!positive(job)||!this.runs.has(runKey({repository,id,attempt})))throw new GitError('Execução fora do cache. Atualize o painel.',404);
  const key=`${repository}/${Number(job)}`,hit=this.logs.get(key);if(hit)return hit;
  const scope=AbortSignal.any([this.controller.signal,signal]);
  const info=await this.client.get(`/repos/${repository}/actions/jobs/${Number(job)}`,scope);
  if(Number(info.data.run_id)!==Number(id)||Number(info.data.run_attempt||1)!==Number(attempt))throw new GitError('Esse job não pertence à execução.',404);
  if(info.data.status!=='completed')return {lines:[],pending:true};
  const text=await githubLog(await this.client.token(),`/repos/${repository}/actions/jobs/${Number(job)}/logs`,{signal:scope,api:this.client.options.api,fetcher:this.client.options.fetcher});
  const result={lines:logTail(text),pending:false};
  this.logs.set(key,result);while(this.logs.size>16)this.logs.delete(this.logs.keys().next().value);
  return result;
 }
 view(lang){
  return {remotes:this.remotes,repository:this.repository,branch:this.branch,filter:this.filter,page:this.page,more:this.more,
   settings:this.settings,hasWorkflows:this.workflows.get(this.repository)?.active??null,listed:this.listed,runs:[...this.runs.values()].filter(r=>r.repository===this.repository).reverse(),watches:[...this.watches.values()].filter(w=>w.repository===this.repository).map(w=>({...w,waiting:w.waiting&&Date.now()<w.until})),
   notices:this.notices,checked:this.checked,busy:!!this.refreshing,following:!!(this.tracked.size||[...this.watches.values()].some(w=>Date.now()<w.until)),
   error:this.error?{message:errorText(this.error,lang),status:this.error.status||502,retryAt:this.client.retryAt||null}:null};
 }
 reset(){this.controller.abort();this.controller=new AbortController();this.client.cache.clear();this.workflows.clear();this.runs.clear();this.tracked.clear();this.notices=[];this.announced.clear();this.logs.clear();this.checked=null;this.initialized=false;this.schedule();}
 dispose(){this.disposed=true;clearTimeout(this.timer);this.controller.abort();this.runs.clear();this.workflows.clear();this.client.cache.clear();this.watches.clear();this.tracked.clear();this.announced.clear();this.logs.clear();}
}
