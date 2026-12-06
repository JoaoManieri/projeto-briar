// Shared commit/run identity rules, independent of UI rendering and request timing.
// provider: de onde veio (sem ele, GitHub). site: endereço do deploy da Vercel. error: motivo da falha do deploy.
export type Run={provider?:'github'|'gitlab'|'vercel';site?:string|null;error?:string|null;repository:string;id:number|string;attempt:number;workflow:string;branch:string;sha:string;event:string;status:string;conclusion:string|null;created:string;started:string|null;updated:string;url:string|null;actor?:string|null};
export const runKey=(r:Run)=>`${r.repository}/${r.id}/${r.attempt}`;
export function runsForCommit(runs:Run[],repository:string|null,sha:string){return runs.filter(r=>r.repository===repository&&r.sha===sha);}
export function latestAttempts(runs:Run[]){
 const latest=new Map<string,Run>();
 for(const run of runs){const key=`${run.repository}/${run.id}`;if((latest.get(key)?.attempt||0)<run.attempt)latest.set(key,run);}
 return [...latest.values()];
}

const compareIds=(a:number|string,b:number|string)=>typeof a==='number'&&typeof b==='number'?a-b:String(a).localeCompare(String(b));

export type ProgressWatch={repository:string;ref:string;sha:string;until:number;waiting:boolean};
// An overlay may keep following the last pushed commit while local work advances. Always expose its SHA.
export function progressContext(runs:Run[],repository:string|null,head:string|null,branch:string|null,watches:ProgressWatch[],now=Date.now()){
 const available=latestAttempts(runs.filter(run=>run.repository===repository));
 const newest=(items:Run[])=>items.sort((a,b)=>Date.parse(b.created)-Date.parse(a.created)||compareIds(b.id,a.id));
 const headRuns=available.filter(run=>run.sha===head);
 const watched=watches.filter(w=>w.repository===repository&&(w.sha===head||w.ref==='refs/heads/'+branch)).sort((a,b)=>b.until-a.until);
 const pending=watched.find(w=>w.waiting&&now<w.until);
 const followed=watched.find(w=>available.some(r=>r.sha===w.sha&&r.status!=='completed'));
 const latest=newest(available.filter(run=>branch&&run.branch===branch))[0];
 const sha=headRuns.length?head:pending?.sha||followed?.sha||latest?.sha||head;
 const candidates=newest(available.filter(run=>run.sha===sha));
 return {sha,runs:candidates,waiting:!!pending&&pending.sha===sha,until:pending&&pending.sha===sha?pending.until:null,previous:!!sha&&sha!==head};
}

// Registered workflows alone do not mean there is a run to show on the current screen.
export function canShowProgress(context:{runs:Run[];waiting:boolean},hasWorkflows:boolean|null){
 return hasWorkflows===true&&(context.runs.length>0||context.waiting);
}
export function hasGraphActions(runs:Run[],repository:string|null,shas:Iterable<string>,watches:ProgressWatch[],now=Date.now()){
 const commits=new Set(shas);
 return runs.some(run=>run.repository===repository&&commits.has(run.sha))
  ||watches.some(watch=>watch.repository===repository&&watch.waiting&&watch.until>now&&commits.has(watch.sha));
}

// Tempos, histórico e foco da barra de progresso. Funções puras: sem pedidos nem relógio próprio (recebem `now`).
export type Timed={status:string;conclusion:string|null;started?:string|null;completed?:string|null};
export type StepLike=Timed&{number:number;name:string};
export type JobLike=Timed&{id:number;name:string;steps:StepLike[]};
export const failed=(item:{conclusion:string|null})=>item.conclusion==='failure'||item.conclusion==='timed_out';
export function elapsed(start:string|null|undefined,end:string|null|undefined,now=Date.now()){
 if(!start)return null;const from=Date.parse(start),to=end?Date.parse(end):now;
 return Number.isNaN(from)||Number.isNaN(to)?null:Math.max(0,to-from);
}
export const runElapsed=(run:Run,now=Date.now())=>elapsed(run.started||run.created,run.status==='completed'?run.updated:null,now);
export const itemElapsed=(item:Timed,now=Date.now())=>elapsed(item.started,item.status==='completed'?item.completed||item.started:null,now);
export function formatDuration(ms:number|null){
 if(ms==null)return '—';const s=Math.round(ms/1000);
 if(s>=3600)return `${Math.floor(s/3600)}h ${String(Math.floor(s%3600/60)).padStart(2,'0')}m`;
 return `${Math.floor(s/60)}m ${String(s%60).padStart(2,'0')}s`;
}
// Execuções anteriores do mesmo workflow na mesma branch (última tentativa de cada), da mais nova para a mais velha.
export function runHistory(runs:Run[],run:Run,limit=9){
 const previous=latestAttempts(runs.filter(r=>r.repository===run.repository&&r.workflow===run.workflow&&r.branch===run.branch&&r.id!==run.id&&r.status==='completed'&&Date.parse(r.created)<Date.parse(run.created)))
  .sort((a,b)=>Date.parse(b.created)-Date.parse(a.created)).slice(0,limit);
 const ok=previous.filter(r=>r.conclusion==='success'),times=ok.map(r=>runElapsed(r)).filter((n):n is number=>n!=null);
 return {previous,successes:ok.length,average:times.length?times.reduce((a,b)=>a+b,0)/times.length:null,lastFailure:previous.find(failed)||null};
}
// Job em destaque: o que falhou, senão o que está rodando, senão o primeiro que falta, senão o primeiro.
export const focusJob=<J extends JobLike>(jobs:J[])=>jobs.find(failed)||jobs.find(j=>j.status==='in_progress')||jobs.find(j=>j.status!=='completed')||jobs[0]||null;
export const currentStep=<S extends StepLike>(steps:S[])=>steps.find(failed)||steps.find(s=>s.status==='in_progress')||null;
export function jobFraction(job:JobLike){
 if(job.status==='completed')return 1;
 const total=job.steps.length;return total?job.steps.filter(s=>s.status==='completed').length/total:0;
}
