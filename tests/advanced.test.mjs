import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {GitRepository} from '../server/git.mjs';
const exec=promisify(execFile);
Object.assign(process.env,{GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.autocrlf',GIT_CONFIG_VALUE_0:'false'});
const git=async(p,...args)=>(await exec('git',['-C',p,...args],{encoding:'utf8'})).stdout.trim();
async function fixture(){
 const parent=await mkdtemp(path.join(os.tmpdir(),'briar-advanced-')),root=path.join(parent,'work');await mkdir(root);
 await git(root,'init','-b','main');await git(root,'config','user.name','Local Test');await git(root,'config','user.email','test@example.invalid');
 await writeFile(path.join(root,'README.md'),'initial\n');await git(root,'add','.');await git(root,'commit','-m','Initial commit');
 return {root,parent,repo:await GitRepository.open(root)};
}
const commitFile=async(root,file,text,message,env={})=>{await writeFile(path.join(root,file),text);await git(root,'add',file);await exec('git',['-C',root,'commit','-m',message],{env:{...process.env,...env}});return git(root,'rev-parse','HEAD');};
const read=(root,file)=>readFile(path.join(root,file),'utf8');

test('cherry-pick copia o commit com o autor original, recusa repetido e pode ser desfeito',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-c','feature');
 const picked=await commitFile(root,'a.txt','a\n','feat: a',{GIT_AUTHOR_NAME:'Outra Pessoa',GIT_AUTHOR_EMAIL:'outra@example.invalid'});
 await git(root,'switch','main');const before=await git(root,'rev-parse','HEAD');
 const r=await repo.cherryPick({sha:picked});
 assert.deepEqual(r.conflicts,[]);assert.equal(r.undo.from,before);assert.equal(await read(root,'a.txt'),'a\n');
 assert.equal(await git(root,'log','-1','--format=%an %s'),'Outra Pessoa feat: a');
 const now=await git(root,'rev-parse','HEAD');await assert.rejects(()=>repo.cherryPick({sha:now}),/já está em main/);
 await repo.undoMove(r.undo);assert.equal(await git(root,'rev-parse','HEAD'),before);
 await assert.rejects(()=>repo.undoMove(r.undo),/mudou depois/);
 await writeFile(path.join(root,'README.md'),'sujo\n');await assert.rejects(()=>repo.cherryPick({sha:picked}),/stash/);
});

test('cherry-pick com conflito: estado, resolve e conclui mantendo o autor; abortar volta ao início',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-c','feature');
 const picked=await commitFile(root,'README.md','feature\n','feat: readme',{GIT_AUTHOR_NAME:'Outra Pessoa',GIT_AUTHOR_EMAIL:'outra@example.invalid'});
 await git(root,'switch','main');await commitFile(root,'README.md','main\n','main: readme');
 const head=await git(root,'rev-parse','HEAD');
 let r=await repo.cherryPick({sha:picked});assert.deepEqual(r.conflicts,['README.md']);
 let s=await repo.status();assert.equal(s.merging.kind,'cherry-pick');assert.match(s.merging.source,/feat: readme/);assert.equal(s.merging.message,'feat: readme');
 await assert.rejects(()=>repo.rebase({onto:'feature'}),/cherry-pick em andamento/);
 await repo.abortMerge();assert.equal((await repo.status()).merging,null);assert.equal(await git(root,'rev-parse','HEAD'),head);
 r=await repo.cherryPick({sha:picked});
 await repo.resolve({path:'README.md',side:'theirs'});s=await repo.status();
 await repo.commit({message:s.merging.message,expectedHead:s.head,expectedIndex:s.indexFingerprint});
 s=await repo.status();assert.equal(s.merging,null);assert.equal(await git(root,'log','-1','--format=%an %s'),'Outra Pessoa feat: readme');
});

test('revert cria o commit inverso, recusa commit de outra branch e conflito pode ser pulado',async()=>{
 const {root,repo}=await fixture();
 const c=await commitFile(root,'b.txt','b\n','add b');
 const r=await repo.revert({sha:c});assert.deepEqual(r.conflicts,[]);
 await assert.rejects(()=>read(root,'b.txt'));assert.match(await git(root,'log','-1','--format=%s'),/Revert "add b"/);
 await git(root,'switch','-c','outra');const other=await commitFile(root,'c.txt','c\n','add c');await git(root,'switch','main');
 await assert.rejects(()=>repo.revert({sha:other}),/só dá para reverter/);
 const edit=await commitFile(root,'README.md','um\n','um');await commitFile(root,'README.md','dois\n','dois');
 const stop=await repo.revert({sha:edit});assert.deepEqual(stop.conflicts,['README.md']);assert.equal((await repo.status()).merging.kind,'revert');
 await repo.abortMerge();
 await repo.revert({sha:edit});const skipped=await repo.skipOperation();assert.match(skipped.message,/pulado/);assert.equal((await repo.status()).merging,null);
 assert.equal(await read(root,'README.md'),'dois\n');
});

test('reset soft, mixed e hard; o hard guarda o WIP num stash e o desfazer traz tudo de volta',async()=>{
 const {root,repo}=await fixture();
 const base=await git(root,'rev-parse','HEAD');const top=await commitFile(root,'x.txt','x\n','add x');
 let r=await repo.reset({sha:base,mode:'soft'});assert.ok((await repo.files()).some(f=>f.path==='x.txt'&&f.staged));
 await repo.undoMove(r.undo);assert.equal(await git(root,'rev-parse','HEAD'),top);assert.equal((await repo.files()).length,0);
 r=await repo.reset({sha:base,mode:'mixed'});assert.ok((await repo.files()).some(f=>f.path==='x.txt'&&f.untracked));
 await repo.undoMove(r.undo);assert.equal((await repo.files()).length,0);
 await writeFile(path.join(root,'README.md'),'wip\n');await writeFile(path.join(root,'novo.txt'),'fica\n');
 r=await repo.reset({sha:base,mode:'hard'});assert.ok(r.undo.stash);
 assert.equal(await read(root,'README.md'),'initial\n');await assert.rejects(()=>read(root,'x.txt'));assert.equal(await read(root,'novo.txt'),'fica\n');
 await repo.undoMove(r.undo);
 assert.equal(await git(root,'rev-parse','HEAD'),top);assert.equal(await read(root,'README.md'),'wip\n');assert.equal(await read(root,'x.txt'),'x\n');assert.equal(await git(root,'stash','list'),'');
 await assert.rejects(()=>repo.reset({sha:top,mode:'hard'}),/já está/);await assert.rejects(()=>repo.reset({sha:base,mode:'nuke'}),/inválido/);
});

test('rebase: prévia, conflito com edição da mensagem (autor mantido), continuar, abortar e desfazer',async()=>{
 const {root,repo}=await fixture();
 await git(root,'switch','-c','feature');
 await commitFile(root,'f1.txt','1\n','feat 1');
 await commitFile(root,'README.md','feature\n','feat readme',{GIT_AUTHOR_NAME:'Outra Pessoa',GIT_AUTHOR_EMAIL:'outra@example.invalid'});
 await git(root,'switch','main');await commitFile(root,'README.md','main\n','main readme');await git(root,'switch','feature');
 const before=await git(root,'rev-parse','HEAD');
 const p=await repo.rebasePreview({onto:'main'});
 assert.equal(p.replay,2);assert.equal(p.incoming,1);assert.equal(p.published,0);assert.deepEqual(p.conflicts,['README.md']);
 await assert.rejects(()=>repo.rebasePreview({onto:'feature'}),/ela mesma/);
 let r=await repo.rebase({onto:'main'});assert.deepEqual(r.conflicts,['README.md']);
 let s=await repo.status();assert.equal(s.merging.kind,'rebase');assert.equal(s.branch,'feature');assert.equal(s.merging.ours,'main');assert.equal(s.merging.step,2);assert.equal(s.merging.total,2);
 await repo.abortMerge();s=await repo.status();assert.equal(s.merging,null);assert.equal(s.branch,'feature');assert.equal(s.head,before);
 await repo.rebase({onto:'main'});
 await repo.resolve({path:'README.md',side:'content',content:'main\nfeature\n'});s=await repo.status();
 r=await repo.commit({message:'feat readme (ajustado)',expectedHead:s.head,expectedIndex:s.indexFingerprint});
 assert.match(r.message,/concluído/);s=await repo.status();assert.equal(s.merging,null);assert.equal(s.branch,'feature');
 assert.equal(await git(root,'log','-1','--format=%an|%s'),'Outra Pessoa|feat readme (ajustado)');
 assert.equal(await git(root,'rev-list','--count','main..feature'),'2');assert.equal(await git(root,'merge-base','--is-ancestor','main','feature').then(()=>'sim'),'sim');
 await assert.rejects(()=>repo.rebase({onto:'main'}),/já contém/);
 await git(root,'switch','main');await commitFile(root,'m2.txt','m\n','main 2');await git(root,'switch','feature');
 const head=await git(root,'rev-parse','HEAD');r=await repo.rebase({onto:'main'});assert.deepEqual(r.conflicts,[]);
 await repo.undoMove(r.undo);assert.equal(await git(root,'rev-parse','HEAD'),head);
});

test('renomear branch, checkout de commit solto e push de branch que não é a atual',async()=>{
 const {root,parent,repo}=await fixture();
 const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-u','origin','main');
 await git(root,'branch','velha');
 await assert.rejects(()=>repo.renameBranch({branch:'velha',name:'main'}),/já existe/);
 await assert.rejects(()=>repo.renameBranch({branch:'velha',name:'bad name'}),/inválido/);
 const r=await repo.renameBranch({branch:'velha',name:'nova'});assert.match(r.message,/agora se chama nova/);assert.equal(await git(root,'branch','--list','nova'),'nova');
 await repo.pushBranch({branch:'nova'});assert.equal(await git(origin,'rev-parse','nova'),await git(root,'rev-parse','nova'));
 assert.equal(await git(root,'rev-parse','--abbrev-ref','nova@{upstream}'),'origin/nova');
 await git(root,'switch','nova');await commitFile(root,'n.txt','n\n','n');await git(root,'switch','main');
 await repo.pushBranch({branch:'nova'});assert.equal(await git(origin,'rev-parse','nova'),await git(root,'rev-parse','nova'));
 await repo.setUpstream({branch:'nova'});assert.equal(await git(root,'config','--get','branch.nova.merge').catch(()=>''),'');
 await assert.rejects(()=>repo.setUpstream({branch:'nova',upstream:'origin/nada'}),/remota não encontrada/);
 const up=await repo.setUpstream({branch:'nova',upstream:'origin/nova'});assert.match(up.message,/agora acompanha origin\/nova/);
 assert.equal(await git(root,'rev-parse','--abbrev-ref','nova@{upstream}'),'origin/nova');
 const first=await git(root,'rev-list','--max-parents=0','HEAD');
 await repo.checkoutCommit({sha:first});const s=await repo.status();assert.equal(s.branch,null);assert.equal(s.head,first);
 const tip=await git(root,'rev-parse','nova');await assert.rejects(()=>repo.cherryPick({sha:tip}),/destacado/);
});

test('push forçado com --force-with-lease depois de rebase publicado; recusa se o remoto mudou desde o fetch',async()=>{
 const {root,parent,repo}=await fixture();
 const origin=path.join(parent,'remote.git');await mkdir(origin);await git(origin,'init','--bare','-b','main');await git(root,'remote','add','origin',origin);await git(root,'push','-u','origin','main');
 await git(root,'switch','-c','feature');await commitFile(root,'f.txt','f\n','feat');await git(root,'push','-u','origin','feature');
 await git(root,'switch','main');await commitFile(root,'m.txt','m\n','main');await git(root,'switch','feature');
 const p=await repo.rebasePreview({onto:'main'});assert.equal(p.published,1);
 await repo.rebase({onto:'main'});
 let s=await repo.status();assert.equal(s.ahead,2);assert.equal(s.behind,1);
 await assert.rejects(()=>repo.push(),/pull antes/);
 await repo.push({force:true});
 assert.equal(await git(origin,'rev-parse','feature'),await git(root,'rev-parse','HEAD'));
 s=await repo.status();assert.equal(s.ahead,0);assert.equal(s.behind,0);
 // Outra pessoa envia um commit; sem fetch, o push forçado daqui não pode apagá-lo.
 const friend=path.join(parent,'friend');await git(parent,'clone','-b','feature',origin,friend);await git(friend,'config','user.name','F');await git(friend,'config','user.email','f@example.invalid');
 const theirs=await commitFile(friend,'g.txt','g\n','do amigo');await git(friend,'push');
 await git(root,'commit','--amend','-m','feat (reescrito)');
 await assert.rejects(()=>repo.push({force:true}),/mudou desde o seu último fetch/);
 assert.equal(await git(origin,'rev-parse','feature'),theirs);
 // Branch que não é a atual: mesmo esquema.
 await git(root,'switch','main');await git(root,'fetch','origin');
 await assert.rejects(()=>repo.pushBranch({branch:'feature'}),/Atualize feature/);
 const r=await repo.pushBranch({branch:'feature',force:true});assert.match(r.message,/push forçado/);
 assert.equal(await git(origin,'rev-parse','feature'),await git(root,'rev-parse','feature'));
});
