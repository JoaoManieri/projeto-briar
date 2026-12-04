import {test} from 'node:test';
import assert from 'node:assert/strict';
import {releaseTarget} from '../scripts/release-target.mjs';
const sha='a'.repeat(40);

test('an existing version tag is used verbatim and resolves to its immutable commit',()=>{
 const calls=[];
 const result=releaseTarget('v1.0.1',{git:args=>{calls.push(args);return sha;},next:()=>{assert.fail('must not advance an explicitly requested tag');}});
 assert.deepEqual(result,{version:'1.0.1',sha});
 assert.deepEqual(calls,[['rev-parse','--verify','refs/tags/v1.0.1^{commit}']]);
});

test('automatic releases keep next-version behavior and pin the checked-out source commit',()=>{
 assert.deepEqual(releaseTarget('',{git:args=>{assert.deepEqual(args,['rev-parse','--verify','HEAD^{commit}']);return sha;},next:()=> '1.0.2'}),{version:'1.0.2',sha});
});

test('invalid version tags fail before executing Git and missing tags do not fall back to HEAD',()=>{
 for(const tag of ['main','--help','v1.0','v1.0.1\ninjected=1','v1.0.1^{commit}'])assert.throws(()=>releaseTarget(tag,{git:()=>assert.fail('invalid ref reached Git')}),/format/);
 assert.throws(()=>releaseTarget('v1.0.1',{git:()=>{throw new Error('missing');},next:()=>assert.fail('must not calculate another version')}),/does not exist/);
});

test('invalid output cannot inject additional workflow outputs',()=>{
 assert.throws(()=>releaseTarget('',{git:()=> 'not a SHA',next:()=> '1.0.2'}),/SHA/);
 assert.throws(()=>releaseTarget('',{git:()=>sha,next:()=> '1.0.2\nsha=other'}),/version/);
});
