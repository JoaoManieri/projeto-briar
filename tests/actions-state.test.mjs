import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import {normalizeRun} from '../server/actions.mjs';
import {run,sha,otherSha} from './fixtures/actions.mjs';
const source=await readFile(new URL('../src/actions-state.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {latestAttempts,runsForCommit,runKey,progressContext}=await import('data:text/javascript,'+encodeURIComponent(outputText));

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
