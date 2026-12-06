// A shared request per repository/run attempt/page, even when panel and overlay are both visible.
export type Step={number:number;name:string;status:string;conclusion:string|null;started?:string|null;completed?:string|null};
export type Job={id:number;name:string;status:string;conclusion:string|null;url:string|null;started?:string|null;completed?:string|null;steps:Step[]};
export type JobsResult={jobs:Job[];more:boolean};
export type JobsView=JobsResult&{loading:boolean;loaded:boolean;error:string};
export type JobsRequest={root:string;repository:string;id:number|string;attempt:number;page:number};
const empty:JobsView={jobs:[],more:false,loading:false,loaded:false,error:''};
type Entry={request:JobsRequest;view:JobsView;at:number;listeners:Map<()=>void,boolean>;controller?:AbortController;timer?:ReturnType<typeof setTimeout>;pending?:Promise<void>};
export class ActionsJobsStore{
 private entries=new Map<string,Entry>();
 constructor(private fetchJobs:(request:JobsRequest,signal:AbortSignal)=>Promise<JobsResult>,private interval=15000,private limit=32){}
 key(request:JobsRequest){return JSON.stringify([request.root,request.repository,request.id,request.attempt,request.page]);}
 private entry(request:JobsRequest){
  const key=this.key(request);let entry=this.entries.get(key);
  if(!entry){entry={request,view:empty,at:0,listeners:new Map()};this.entries.set(key,entry);}
  return entry;
 }
 snapshot(request:JobsRequest){return this.entries.get(this.key(request))?.view||empty;}
 subscribe(request:JobsRequest,listener:()=>void,following:boolean){
  const entry=this.entry(request);entry.listeners.set(listener,following);
  if(Date.now()-entry.at>=10000||entry.view.error)void this.load(entry);else this.schedule(entry);
  this.prune();
  return()=>{
   entry.listeners.delete(listener);
   if(!entry.listeners.size){clearTimeout(entry.timer);entry.timer=undefined;entry.controller?.abort();entry.controller=undefined;entry.pending=undefined;}
   else this.schedule(entry);
   this.prune();
  };
 }
 refresh(request:JobsRequest){void this.load(this.entry(request),true);}
 private update(entry:Entry,view:JobsView){entry.view=view;for(const listener of entry.listeners.keys())listener();}
 private schedule(entry:Entry){
  clearTimeout(entry.timer);entry.timer=undefined;
  if(entry.pending||!entry.listeners.size||![...entry.listeners.values()].some(Boolean))return;
  entry.timer=setTimeout(()=>{entry.timer=undefined;void this.load(entry);},this.interval);
 }
 private load(entry:Entry,force=false){
  if(entry.pending)return entry.pending;
  if(!entry.listeners.size&&!force)return Promise.resolve();
  const controller=new AbortController();entry.controller=controller;
  this.update(entry,{...entry.view,loading:true});
  entry.pending=(async()=>{
   await Promise.resolve();
   try{
    const result=await this.fetchJobs(entry.request,controller.signal);
    if(!controller.signal.aborted){entry.at=Date.now();this.update(entry,{...result,loaded:true,loading:false,error:''});}
   }catch(e){if(!controller.signal.aborted)this.update(entry,{...entry.view,loading:false,error:(e as Error).message});}
   finally{if(entry.controller===controller){entry.pending=undefined;entry.controller=undefined;this.schedule(entry);}}
  })();
  return entry.pending;
 }
 private prune(){
  for(const [key,entry] of this.entries){
   if(this.entries.size<=this.limit)break;
   if(!entry.listeners.size){entry.controller?.abort();clearTimeout(entry.timer);this.entries.delete(key);}
  }
 }
 disposeRoot(root:string){
  for(const [key,entry] of this.entries)if(entry.request.root===root){entry.listeners.clear();entry.controller?.abort();clearTimeout(entry.timer);this.entries.delete(key);}
 }
}
