import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import {normalizeRun} from '../server/actions.mjs';
import {run,sha,otherSha} from './fixtures/actions.mjs';
const source=await readFile(new URL('../src/actions-state.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {latestAttempts,runsForCommit,runKey,progressContext,canShowProgress,hasGraphActions,formatDuration,runHistory,focusJob,currentStep,jobFraction,runElapsed}=await import('data:text/javascript,'+encodeURIComponent(outputText));

test('graph identity uses exact repository/SHA and retains multiple workflows, independent of branch name',()=>{
 const runs=[normalizeRun(run(),'fork/repo'),normalizeRun(run({id:102}),'fork/repo'),normalizeRun(run({id:103,head_sha:otherSha}),'fork/repo'),normalizeRun(run(),'upstream/repo')];
 assert.equal(runsForCommit(runs,'fork/repo',sha).length,2);assert.equal(runsForCommit(runs,'upstream/repo',sha).length,1);
 assert.equal(runsForCommit(runs,'fork/repo','d'.repeat(40)).length,0);
});

test('graph aggregate uses latest attempt; old failure cannot mask a successful rerun; attempt lists keep independent keys',()=>{
 const old=normalizeRun(run(),'fork/repo'),rerun=normalizeRun(run({run_attempt:2,conclusion:'success'}),'fork/repo'),other=normalizeRun(run({id:102,name:'Lint',conclusion:'success'}),'fork/repo');
 assert.notEqual(runKey(old),runKey(rerun));assert.equal(latestAttempts([rerun,other,old]).length,2);
 assert.deepEqual(latestAttempts([rerun,other,old]).map(r=>r.conclusion),['success','success']);
});


test('progress chooses the current commit and keeps parallel workflows separate',()=>{
 const runs=[normalizeRun(run(),'fork/repo'),normalizeRun(run({id:102,name:'Deploy'}),'fork/repo'),normalizeRun(run({id:103,head_sha:otherSha}),'fork/repo'),normalizeRun(run(),'upstream/repo')];
 const context=progressContext(runs,'fork/repo',sha,'main',[]);
 assert.equal(context.runs.length,2);assert.equal(context.sha,sha);assert.equal(context.previous,false);
});

test('progress never presents an old commit as the current result and ignores obsolete attempts',()=>{
 const runs=[normalizeRun(run(),'fork/repo'),normalizeRun(run({run_attempt:2,conclusion:'success'}),'fork/repo')];
 const context=progressContext(runs,'fork/repo',otherSha,'main',[]);
 assert.equal(context.previous,true);assert.equal(context.sha,sha);assert.equal(context.runs.length,1);assert.equal(context.runs[0].attempt,2);
 assert.equal(progressContext(runs,'upstream/repo',otherSha,'main',[]).runs.length,0);
 assert.equal(progressContext(runs,'fork/repo',otherSha,null,[]).runs.length,0);
});

test('progress waits for the pushed SHA rather than showing a previous success',()=>{
 const runs=[normalizeRun(run({conclusion:'success'}),'fork/repo')];
 const context=progressContext(runs,'fork/repo',otherSha,'main',[{repository:'fork/repo',ref:'refs/heads/main',sha:otherSha,until:200,waiting:true}],100);
 assert.equal(context.waiting,true);assert.equal(context.runs.length,0);assert.equal(context.sha,otherSha);
 const expired=progressContext([], 'fork/repo',otherSha,'main',[{repository:'fork/repo',ref:'refs/heads/main',sha:otherSha,until:50,waiting:true}],100);
 assert.equal(expired.waiting,false);
});


test('active workflows without a run on this branch do not display an empty overlay',()=>{
 const runs=[normalizeRun(run(),'fork/repo')];
 const context=progressContext(runs,'fork/repo',otherSha,'feature/no-ci',[]);
 assert.equal(context.runs.length,0);assert.equal(canShowProgress(context,true),false);
 assert.equal(canShowProgress(progressContext([], 'fork/repo',otherSha,'main',[]),true),false);
});

test('overlay shows an applicable run or an active push wait, then hides after waiting expires',()=>{
 const runs=[normalizeRun(run(),'fork/repo')];
 assert.equal(canShowProgress(progressContext(runs,'fork/repo',sha,'main',[]),true),true);
 const watches=[{repository:'fork/repo',ref:'refs/heads/feature',sha:otherSha,waiting:true,until:200}];
 assert.equal(canShowProgress(progressContext([], 'fork/repo',otherSha,'feature',watches,100),true),true);
 assert.equal(canShowProgress(progressContext([], 'fork/repo',otherSha,'feature',watches,201),true),false);
 assert.equal(canShowProgress({runs,waiting:false},false),false);
 assert.equal(canShowProgress({runs,waiting:false},null),false);
});

test('graph Actions column requires a result or live wait matching a visible commit and remote',()=>{
 const runs=[normalizeRun(run(),'fork/repo')];
 assert.equal(hasGraphActions(runs,'fork/repo',[otherSha],[]),false);
 assert.equal(hasGraphActions(runs,'upstream/repo',[sha],[]),false);
 assert.equal(hasGraphActions(runs,'fork/repo',[sha],[]),true);
 const watches=[{repository:'fork/repo',ref:'refs/heads/main',sha:otherSha,waiting:true,until:200}];
 assert.equal(hasGraphActions([], 'fork/repo',[otherSha],watches,100),true);
 assert.equal(hasGraphActions([], 'fork/repo',[otherSha],watches,201),false);
 assert.equal(hasGraphActions([], 'upstream/repo',[otherSha],watches,100),false);
});

test('progress bar: durations, history of the same workflow and branch, focused job and step',()=>{
 assert.equal(formatDuration(null),'—');assert.equal(formatDuration(134000),'2m 14s');assert.equal(formatDuration(2000),'0m 02s');assert.equal(formatDuration(3900000),'1h 05m');
 const at=(m,s)=>`2026-12-04T${String(10+m).padStart(2,'0')}:00:${String(s).padStart(2,'0')}Z`;
 const r=(id,over)=>normalizeRun(run({id,created_at:at(id-100,0),run_started_at:at(id-100,0),updated_at:at(id-100,40),conclusion:'success',...over}),'fork/repo');
 const current=r(110,{status:'in_progress',conclusion:null});
 const runs=[r(101),r(102,{conclusion:'failure'}),r(103),r(104,{name:'Lint'}),r(105,{head_branch:'other'}),r(106,{run_attempt:2}),r(106,{run_attempt:1,conclusion:'failure'}),current,r(111)];
 const h=runHistory(runs,current);
 assert.deepEqual(h.previous.map(x=>x.id),[106,103,102,101]);assert.equal(h.successes,3);assert.equal(h.average,40000);assert.equal(h.lastFailure.id,102);
 assert.equal(runElapsed(current,Date.parse(at(10,30))),30000);
 const step=(number,status,conclusion=null)=>({number,name:'s'+number,status,conclusion});
 const jobs=[{id:1,name:'A',status:'completed',conclusion:'success',steps:[step(1,'completed','success')]},{id:2,name:'B',status:'in_progress',conclusion:null,steps:[step(1,'completed','success'),step(2,'in_progress'),step(3,'queued'),step(4,'queued')]}];
 assert.equal(focusJob(jobs).id,2);assert.equal(currentStep(jobs[1].steps).number,2);assert.equal(jobFraction(jobs[1]),.25);assert.equal(jobFraction(jobs[0]),1);
 jobs.push({id:3,name:'C',status:'completed',conclusion:'failure',steps:[step(1,'completed','success'),step(2,'completed','failure')]});
 assert.equal(focusJob(jobs).id,3);assert.equal(currentStep(jobs[2].steps).number,2);
 const ctx=progressContext([], 'fork/repo',otherSha,'main',[{repository:'fork/repo',ref:'refs/heads/main',sha:otherSha,until:200,waiting:true}],100);
 assert.equal(ctx.until,200);
});
