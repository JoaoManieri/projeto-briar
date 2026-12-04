import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const source=await readFile(new URL('../src/actions-jobs-store.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {ActionsJobsStore}=await import('data:text/javascript,'+encodeURIComponent(outputText));
const request={root:'/repo/a',repository:'fork/a',id:1,attempt:1,page:1};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const result={jobs:[{id:2,name:'Build',status:'completed',conclusion:'success',steps:[]}],more:false};

test('overlay and panel share jobs; closing one consumer does not cancel the other',async()=>{
 let count=0,signal,finish;
 const store=new ActionsJobsStore(async(req,s)=>{count++;signal=s;return new Promise(resolve=>{finish=resolve;});});
 const first=store.subscribe(request,()=>{},true),second=store.subscribe(request,()=>{},true);
 await tick();assert.equal(count,1);first();assert.equal(signal.aborted,false);
 finish(result);await tick();assert.deepEqual(store.snapshot(request).jobs,result.jobs);second();
 store.disposeRoot(request.root);
});

test('repository, run attempt and page isolate cached jobs',async()=>{
 const store=new ActionsJobsStore(async req=>({jobs:[{id:req.id,name:`${req.root}/${req.repository}/${req.attempt}/${req.page}`}],more:false}));
 const requests=[request,{...request,attempt:2},{...request,root:'/repo/b'},{...request,repository:'upstream/a'},{...request,page:2}];
 const stops=requests.map(req=>store.subscribe(req,()=>{},false));await tick();
 assert.equal(new Set(requests.map(req=>store.snapshot(req).jobs[0].name)).size,requests.length);
 for(const stop of stops)stop();for(const req of requests)store.disposeRoot(req.root);
});

test('last consumer aborts requests and a superseded response cannot populate a new attempt',async()=>{
 const pending=[];const store=new ActionsJobsStore((req,signal)=>new Promise(resolve=>pending.push({req,signal,resolve})));
 const stop=store.subscribe(request,()=>{},true);await tick();stop();assert.equal(pending[0].signal.aborted,true);
 const next={...request,attempt:2};const stopNext=store.subscribe(next,()=>{},false);await tick();
 pending[0].resolve(result);pending[1].resolve({jobs:[{id:9,name:'Attempt 2'}],more:false});await tick();
 assert.equal(store.snapshot(request).loaded,false);assert.equal(store.snapshot(next).jobs[0].name,'Attempt 2');
 stopNext();store.disposeRoot(request.root);
});

test('network errors retain loaded stages and refresh recovers',async()=>{
 let offline=false;const store=new ActionsJobsStore(async()=>{if(offline)throw new Error('offline');return result;});
 const stop=store.subscribe(request,()=>{},false);await tick();offline=true;store.refresh(request);await tick();
 assert.equal(store.snapshot(request).error,'offline');assert.deepEqual(store.snapshot(request).jobs,result.jobs);
 offline=false;store.refresh(request);await tick();assert.equal(store.snapshot(request).error,'');
 stop();store.disposeRoot(request.root);
});

test('only active consumers poll; bounded cache and close discard repository data',async()=>{
 let count=0;const store=new ActionsJobsStore(async()=>{count++;return result;},5,2);
 const stop=store.subscribe(request,()=>{},true);await new Promise(resolve=>setTimeout(resolve,20));assert.ok(count>=2);stop();
 const countAtClose=count;await new Promise(resolve=>setTimeout(resolve,15));assert.equal(count,countAtClose);
 for(let i=0;i<5;i++){const unsub=store.subscribe({...request,id:i+10},()=>{},false);await tick();unsub();}
 assert.equal(store.snapshot(request).loaded,false,'old unused entries are evicted');
 store.disposeRoot(request.root);assert.equal(store.snapshot({...request,id:14}).loaded,false);
});
