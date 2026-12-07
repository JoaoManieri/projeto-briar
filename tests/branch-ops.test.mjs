import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {GitRepository} from '../server/git.mjs';
const exec=promisify(execFile);
// Operações avançadas do menu do botão direito: cherry-pick, revert, rebase, reset, renomear, upstream e push de outra branch.
Object.assign(process.env,{GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.autocrlf',GIT_CONFIG_VALUE_0:'false'});
const git=async(p,...args)=>(await exec('git',['-C',p,...args],{encoding:'utf8'})).stdout.trim();
async function fixture(){
 const parent=await mkdtemp(path.join(os.tmpdir(),'briar-branch-ops-')),root=path.join(parent,'work');await mkdir(root);
 await git(root,'init','-b','main');await git(root,'config','user.name','Local Test');await git(root,'config','user.email','test@example.invalid');
 await writeFile(path.join(root,'README.md'),'initial\n');await git(root,'add','.');await git(root,'commit','-m','Initial commit');
 return {root,parent,repo:await GitRepository.open(root)};
}
const commitFile=async(root,file,text,message)=>{await writeFile(path.join(root,file),text);await git(root,'add','--',file);await git(root,'commit','-m',message);return git(root,'rev-parse','HEAD');};
const finish=async repo=>{const s=await repo.status();return repo.commit({message:s.merging.message,expectedHead:s.head,expectedIndex:s.indexFingerprint});};

test('cherry-pick aplica o commit da ponta de outra branch e recusa o que já está na atual',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-c','feature');const tip=await commitFile(root,'feature.txt','feature\n','Add feature file');
 await git(root,'switch','main');await commitFile(root,'main.txt','main\n','Main moves on');
 const r=await repo.cherryPick({sha:tip});
 assert.deepEqual(r.conflicts,[]);assert.match(r.message,/cherry-pick/);
 assert.equal(await readFile(path.join(root,'feature.txt'),'utf8'),'feature\n');
 assert.equal(await git(root,'log','-1','--format=%s'),'Add feature file');
 const head=await git(root,'rev-parse','HEAD');
 await assert.rejects(()=>repo.cherryPick({sha:head}),/já está em main/);
 await assert.rejects(()=>repo.cherryPick({sha:'not-a-sha'}),/Hash inválido/);
 // Mesmas mudanças já aplicadas por outro commit: avisa e não deixa operação pendurada.
 await assert.rejects(()=>repo.cherryPick({sha:tip}),/nada para aplicar/);
 assert.equal((await repo.status()).merging,null);
});

test('cherry-pick com conflito: estado próprio, resolve, conclui com commit e aborta',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-c','feature');const tip=await commitFile(root,'README.md','feature side\n','Feature edits readme');
 await git(root,'switch','main');await commitFile(root,'README.md','main side\n','Main edits readme');
 let r=await repo.cherryPick({sha:tip});
 assert.deepEqual(r.conflicts,['README.md']);
 let s=await repo.status();
 assert.equal(s.merging.kind,'cherry-pick');assert.equal(s.merging.source,tip.slice(0,7));assert.equal(s.branch,'main');
 await assert.rejects(()=>repo.cherryPick({sha:tip}),/operação em andamento/);
 await repo.abortMerge();
 s=await repo.status();assert.equal(s.merging,null);assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'main side\n');
 r=await repo.cherryPick({sha:tip});assert.deepEqual(r.conflicts,['README.md']);
 await repo.resolve({path:'README.md',side:'theirs'});
 await finish(repo);
 s=await repo.status();assert.equal(s.merging,null);
 assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'feature side\n');
 assert.equal(await git(root,'log','-1','--format=%s'),'Feature edits readme');
});

test('revert desfaz um commit da branch atual e recusa commit de fora dela',async()=>{
 const {root,repo}=await fixture();
 const sha=await commitFile(root,'oops.txt','oops\n','Add oops');
 await git(root,'switch','-c','other','HEAD~1');const outside=await commitFile(root,'other.txt','x\n','Other');await git(root,'switch','main');
 await assert.rejects(()=>repo.revert({sha:outside}),/não faz parte de main/);
 const r=await repo.revert({sha});
 assert.deepEqual(r.conflicts,[]);
 assert.match(await git(root,'log','-1','--format=%s'),/^Revert "Add oops"/);
 assert.equal(await git(root,'ls-files','oops.txt'),'');
});

test('rebase da branch atual sobre outra, com conflito resolvido e continuado pelo commit',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-c','feature');await commitFile(root,'feature.txt','one\n','Feature one');await commitFile(root,'README.md','feature side\n','Feature readme');
 await git(root,'switch','main');await commitFile(root,'README.md','main side\n','Main readme');await commitFile(root,'main.txt','m\n','Main two');
 await git(root,'switch','feature');
 await writeFile(path.join(root,'feature.txt'),'dirty\n');
 await assert.rejects(()=>repo.rebase({onto:'main'}),/alterações locais/);
 await git(root,'checkout','--','feature.txt');
 await assert.rejects(()=>repo.rebase({onto:'feature'}),/ela mesma/);
 const r=await repo.rebase({onto:'main'});
 assert.deepEqual(r.conflicts,['README.md']);
 let s=await repo.status();
 assert.equal(s.merging.kind,'rebase');assert.equal(s.merging.branch,'feature');assert.equal(s.branch,'feature');assert.equal(s.merging.source,'main');
 assert.equal(s.merging.step,2);assert.equal(s.merging.total,2);
 await repo.resolve({path:'README.md',side:'theirs'});
 const done=await finish(repo);
 assert.deepEqual(done.conflicts,[]);
 s=await repo.status();assert.equal(s.merging,null);assert.equal(s.branch,'feature');
 assert.equal(await git(root,'log','--format=%s','-4'),'Feature readme\nFeature one\nMain two\nMain readme');
 assert.equal(await readFile(path.join(root,'README.md'),'utf8'),'feature side\n');
 const again=await repo.rebase({onto:'main'});assert.match(again.message,/nada para fazer/);
});

test('rebase: abortar volta a branch, e commit que fica vazio na resolução é pulado',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-c','feature');const before=await commitFile(root,'README.md','feature side\n','Feature readme');
 await git(root,'switch','main');await commitFile(root,'README.md','main side\n','Main readme');
 await git(root,'switch','feature');
 assert.deepEqual((await repo.rebase({onto:'main'})).conflicts,['README.md']);
 await repo.abortMerge();
 let s=await repo.status();assert.equal(s.merging,null);assert.equal(s.head,before);assert.equal(s.branch,'feature');
 assert.deepEqual((await repo.rebase({onto:'main'})).conflicts,['README.md']);
 await repo.resolve({path:'README.md',side:'ours'});
 await finish(repo);
 s=await repo.status();assert.equal(s.merging,null);assert.equal(s.head,await git(root,'rev-parse','main'));
});

test('reset soft, mixed e hard para um commit; hard guarda o WIP num stash',async()=>{
 const {root,repo}=await fixture();
 const base=await git(root,'rev-parse','HEAD');
 await commitFile(root,'a.txt','a\n','A');const b=await commitFile(root,'b.txt','b\n','B');
 let r=await repo.reset({sha:base,mode:'soft'});
 assert.match(r.message,/soft/);
 let s=await repo.status();assert.equal(s.head,base);assert.deepEqual(s.files.filter(f=>f.staged).map(f=>f.path).sort(),['a.txt','b.txt']);
 await git(root,'reset','--hard',b);
 await repo.reset({sha:base,mode:'mixed'});
 s=await repo.status();assert.equal(s.head,base);assert.ok(s.files.every(f=>!f.staged));assert.equal(s.files.length,2);
 await git(root,'add','.');await git(root,'commit','-m','AB');
 await writeFile(path.join(root,'README.md'),'local work\n');
 await assert.rejects(()=>repo.reset({sha:base,mode:'hard',expectedHead:base}),/mudaram/);
 r=await repo.reset({sha:base,mode:'hard'});
 assert.ok(r.backup);assert.match(r.message,/stash/);
 s=await repo.status();assert.equal(s.head,base);assert.equal(s.files.length,0);
 assert.equal(s.stashes.length,1);assert.match(s.stashes[0].message,/backup antes do reset/);
 await assert.rejects(()=>repo.reset({sha:base,mode:'keep'}),/tipo de reset/);
});

test('renomear branch, definir upstream e push de uma branch que não é a atual',async()=>{
 const {root,parent,repo}=await fixture();
 const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-u','origin','main');
 await git(root,'branch','topic');
 await assert.rejects(()=>repo.renameBranch({branch:'topic',name:'bad name'}),/inválido/);
 await assert.rejects(()=>repo.renameBranch({branch:'topic',name:'main'}),/já existe/);
 const r=await repo.renameBranch({branch:'topic',name:'feature/topic'});
 assert.equal(r.branch,'feature/topic');
 let s=await repo.status();assert.ok(s.branches.some(b=>!b.remote&&b.name==='feature/topic'));assert.ok(!s.branches.some(b=>b.name==='topic'));
 // Push de outra branch: cria no remoto e passa a acompanhar.
 await git(root,'switch','feature/topic');await commitFile(root,'t.txt','t\n','Topic');await git(root,'switch','main');
 const pushed=await repo.pushBranch({branch:'feature/topic'});
 assert.equal(pushed.pushed.ref,'refs/heads/feature/topic');
 assert.equal(await git(origin,'rev-parse','feature/topic'),await git(root,'rev-parse','feature/topic'));
 s=await repo.status();assert.equal(s.branches.find(b=>b.name==='feature/topic').upstream,'origin/feature/topic');
 await repo.setUpstream({branch:'feature/topic'});
 s=await repo.status();assert.equal(s.branches.find(b=>b.name==='feature/topic').upstream,null);
 await repo.setUpstream({branch:'feature/topic',upstream:'origin/feature/topic'});
 s=await repo.status();assert.equal(s.branches.find(b=>b.name==='feature/topic').upstream,'origin/feature/topic');
 await assert.rejects(()=>repo.setUpstream({branch:'feature/topic',upstream:'origin/nope'}),/não encontrada/);
 // Atual está na frente do remoto? push da outra branch segue funcionando com upstream existente.
 await git(root,'switch','feature/topic');await commitFile(root,'t.txt','t2\n','Topic 2');await git(root,'switch','main');
 await repo.pushBranch({branch:'feature/topic'});
 assert.equal(await git(origin,'rev-parse','feature/topic'),await git(root,'rev-parse','feature/topic'));
});
