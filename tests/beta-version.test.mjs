import {test} from 'node:test';
import assert from 'node:assert/strict';
import {betaVersion} from '../scripts/beta-version.mjs';

test('beta-version: próxima estável com -beta.N, seguindo as tags beta dessa versão',()=>{
 assert.equal(betaVersion('1.0.18',[]),'1.0.18-beta.1');
 assert.equal(betaVersion('1.0.18',['v1.0.18-beta.1','v1.0.18-beta.2','']),'1.0.18-beta.3');
 // betas de outra versão e tags parecidas não contam; a numeração não depende da ordem
 assert.equal(betaVersion('1.0.18',['v1.0.17-beta.9','v1.0.180-beta.4','v1.0.18-beta.10','v1.0.18-beta.2','v1.0.18-alpha.30']),'1.0.18-beta.11');
 assert.throws(()=>betaVersion('1.0',[]));
});
