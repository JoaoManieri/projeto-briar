import {useCallback,useEffect,useSyncExternalStore} from 'react';
import {api} from './api';
import {ActionsJobsStore,type JobsRequest,type JobsResult} from './actions-jobs-store';
import {type Run} from './actions-state';
export type {Job,Step} from './actions-jobs-store';
export const actionsJobs=new ActionsJobsStore((request,signal)=>api('actions/jobs',{
 repository:request.repository,id:request.id,attempt:request.attempt,page:request.page,
},signal,request.root) as Promise<JobsResult>);
const idle={jobs:[],more:false,loading:false,loaded:false,error:''};
export function useActionsJobs(root:string,run:Run|null,page=1,active=true){
 const repository=run?.repository||'',id=run?.id||0,attempt=run?.attempt||0,following=run?.status!=='completed';
 const enabled=active&&!!run;
 const subscribe=useCallback((listener:()=>void)=>enabled?actionsJobs.subscribe({root,repository,id,attempt,page},listener,following):()=>{},[root,repository,id,attempt,page,enabled,following]);
 const snapshot=useCallback(()=>enabled?actionsJobs.snapshot({root,repository,id,attempt,page}):idle,[root,repository,id,attempt,page,enabled]);
 const view=useSyncExternalStore(subscribe,snapshot);
 // A terminal run gets one final job read, even if a queued snapshot was cached moments ago.
 useEffect(()=>{if(enabled&&!following)actionsJobs.refresh({root,repository,id,attempt,page});},[root,repository,id,attempt,page,enabled,following]);
 const refresh=()=>actionsJobs.refresh({root,repository,id,attempt,page} satisfies JobsRequest);
 return {...view,refresh};
}
