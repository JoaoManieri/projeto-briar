// Shared commit/run identity rules, independent of UI rendering and request timing.
export type Run={repository:string;id:number;attempt:number;workflow:string;branch:string;sha:string;event:string;status:string;conclusion:string|null;created:string;started:string|null;updated:string;url:string|null};
export const runKey=(r:Run)=>`${r.repository}/${r.id}/${r.attempt}`;
export function runsForCommit(runs:Run[],repository:string|null,sha:string){return runs.filter(r=>r.repository===repository&&r.sha===sha);}
export function latestAttempts(runs:Run[]){
 const latest=new Map<string,Run>();
 for(const run of runs){const key=`${run.repository}/${run.id}`;if((latest.get(key)?.attempt||0)<run.attempt)latest.set(key,run);}
 return [...latest.values()];
}

export type ProgressWatch={repository:string;ref:string;sha:string;until:number;waiting:boolean};
// An overlay may keep following the last pushed commit while local work advances. Always expose its SHA.
export function progressContext(runs:Run[],repository:string|null,head:string|null,branch:string|null,watches:ProgressWatch[],now=Date.now()){
 const available=latestAttempts(runs.filter(run=>run.repository===repository));
 const newest=(items:Run[])=>items.sort((a,b)=>Date.parse(b.created)-Date.parse(a.created)||b.id-a.id);
 const headRuns=available.filter(run=>run.sha===head);
 const watched=watches.filter(w=>w.repository===repository&&(w.sha===head||w.ref==='refs/heads/'+branch)).sort((a,b)=>b.until-a.until);
 const pending=watched.find(w=>w.waiting&&now<w.until);
 const followed=watched.find(w=>available.some(r=>r.sha===w.sha&&r.status!=='completed'));
 const latest=newest(available.filter(run=>branch&&run.branch===branch))[0];
 const sha=headRuns.length?head:pending?.sha||followed?.sha||latest?.sha||head;
 const candidates=newest(available.filter(run=>run.sha===sha));
 return {sha,runs:candidates,waiting:!!pending&&pending.sha===sha,previous:!!sha&&sha!==head};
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
