import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import {normalizeRun} from '../server/actions.mjs';
import {run,sha,otherSha} from './fixtures/actions.mjs';
const source=await readFile(new URL('../src/actions-state.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {latestAttempts,runsForCommit,runKey}=await import('data:text/javascript,'+encodeURIComponent(outputText));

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
