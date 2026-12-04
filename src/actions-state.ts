// Shared commit/run identity rules, independent of UI rendering and request timing.
export type Run={repository:string;id:number;attempt:number;workflow:string;branch:string;sha:string;event:string;status:string;conclusion:string|null;created:string;started:string|null;updated:string;url:string|null};
export const runKey=(r:Run)=>`${r.repository}/${r.id}/${r.attempt}`;
export function runsForCommit(runs:Run[],repository:string|null,sha:string){return runs.filter(r=>r.repository===repository&&r.sha===sha);}
export function latestAttempts(runs:Run[]){
 const latest=new Map<string,Run>();
 for(const run of runs){const key=`${run.repository}/${run.id}`;if((latest.get(key)?.attempt||0)<run.attempt)latest.set(key,run);}
 return [...latest.values()];
}
