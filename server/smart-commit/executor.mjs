// Smart Commit · execução segura do plano aprovado.
// Cada commit é montado num índice temporário (GIT_INDEX_FILE) a partir do HEAD atual: o conteúdo de cada
// arquivo é recalculado aqui a partir do snapshot (blob antigo + hunks escolhidos), gravado como blob e
// posto no índice temporário; depois roda `git commit` normal (hooks e assinatura valem como no commit
// manual). O working tree nunca é tocado. O índice real só é atualizado no fim, para os caminhos que
// entraram em commits, preservando o que a pessoa tinha preparado (merge de 3 vias por arquivo; se não der,
// o caminho fica igual ao novo HEAD e as alterações continuam no working tree).
// Antes de começar: HEAD, índice e conteúdo dos arquivos têm de ser os mesmos da análise, e uma simulação
// completa confere que todos os commits aplicam e que os arquivos cobertos por inteiro chegam ao conteúdo
// analisado. Se um commit falha, para ali: os anteriores ficam (sem revert automático) e o resto do trabalho
// continua no working tree.
import {mkdtemp,writeFile,rm,readlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {GitError} from '../git.mjs';
import {gitRaw,gitText,writeBlob,writeWorktreeBlob,blobOid} from './git-io.mjs';
import {applyHunks,currentFingerprint} from './diff.mjs';

const ZERO=format=>format==='sha256'?'0'.repeat(64):'0'.repeat(40);
const MAX_SUBJECT=300,MAX_MESSAGE=10000;

/** Mensagem final do commit (assunto + corpo). Lança GitError se inválida. */
export function commitMessage(g){
 const subject=typeof g.subject==='string'?g.subject.trim():'';
 const body=typeof g.body==='string'?g.body.trim():'';
 if(!subject||subject.length>MAX_SUBJECT||subject.includes('\n'))throw new GitError('Cada commit precisa de um resumo de uma linha (até 300 caracteres).');
 const text=body?`${subject}\n\n${body}`:subject;
 if(text.length>MAX_MESSAGE||text.includes('\0'))throw new GitError('Mensagem de commit inválida.');
 return text;
}

/**
 * Valida os grupos pedidos contra o snapshot. Devolve [{id, message, units:[unit]}].
 * Recusa ids desconhecidos, unidades já commitadas, unidades repetidas e grupos vazios.
 */
export function validateGroups(session,groups){
 if(!Array.isArray(groups)||!groups.length||groups.length>50)throw new GitError('Selecione pelo menos um commit do plano.');
 const byId=new Map(session.snapshot.units.map(u=>[u.id,u]));
 const used=new Set();
 return groups.map(g=>{
  if(!g||typeof g!=='object'||!Array.isArray(g.units)||!g.units.length)throw new GitError('Há um commit sem alterações no plano.');
  const units=g.units.map(id=>{
   const u=typeof id==='string'?byId.get(id):null;
   if(!u)throw new GitError('O plano cita uma alteração que não existe na análise. Gere o plano de novo.',409);
   if(session.committed.has(id))throw new GitError('Uma alteração do plano já foi commitada. Gere o plano de novo.',409);
   if(used.has(id))throw new GitError('Uma alteração aparece em dois commits do plano.');
   used.add(id);return u;
  });
  return {id:String(g.id||'').slice(0,40),message:commitMessage(g),units};
 });
}

// Conteúdo (latin1) de um arquivo divisível com um conjunto de hunks aplicado sobre o blob do HEAD original.
function fileContent(session,file,unitIds){
 const c=session.snapshot.contents.get(file);
 const hunks=session.snapshot.units.filter(u=>u.type==='hunk'&&u.path===file&&unitIds.has(u.id));
 return applyHunks(c.oldLines,c.newLines,hunks);
}

/** Simula a sequência: cada grupo tem de mudar algo, e arquivos completos têm de bater com a análise. */
export function simulate(session,groups){
 const done=new Set(session.committed);
 const snapshot=session.snapshot;
 const fileOf=new Map(snapshot.files.map(f=>[f.path,f]));
 for(const g of groups){
  if(!g.units.length)throw new GitError('Há um commit sem alterações no plano.');
  for(const u of g.units)done.add(u.id);
 }
 // Arquivos cujos hunks foram todos commitados: o conteúdo final tem de ser exatamente o analisado.
 for(const [file,f] of fileOf){
  if(!f.splittable)continue;
  const all=snapshot.units.filter(u=>u.type==='hunk'&&u.path===file);
  if(all.length&&all.every(u=>done.has(u.id))){
   const content=fileContent(session,file,done);
   if(blobOid(content,snapshot.objectFormat)!==f.newOid)throw new GitError('A conferência do conteúdo de {file} falhou: o Smart Commit não vai commitar.',409,{file});
  }
 }
 return true;
}

async function lsEntries(root,args,paths,env){
 const out=new Map();if(!paths.length)return out;
 const raw=await gitText(root,[...args,'-z','--',...paths],{env});
 for(const row of raw.split('\0')){
  const m=/^(\d+) (?:blob |commit )?([0-9a-f]+)(?: 0)?\t(.*)$/s.exec(row);
  if(m)out.set(m[3],{mode:m[1],oid:m[2]});
 }
 return out;
}
const indexInfo=(entries,format)=>entries.map(e=>e.remove?`0 ${ZERO(format)}\t${e.path}\0`:`${e.mode} ${e.oid}\t${e.path}\0`).join('');

/**
 * Executa os grupos em ordem, dentro da fila de operações do repositório.
 * session: {snapshot, head, indexFingerprint, committed:Set}. Atualiza a sessão conforme avança.
 * Devolve {done:[{id, sha, subject}], failed:{id, error}|null, warnings:[...]}.
 */
export async function executeGroups(repo,session,rawGroups,{signal}={}){
 const groups=validateGroups(session,rawGroups);
 return repo.mutate(async()=>{
  const root=repo.root,snapshot=session.snapshot,format=snapshot.objectFormat;
  // 1) O repositório ainda é o da análise?
  if(await repo.mergeState())throw new GitError('Conclua ou aborte o merge em andamento antes de commitar.',409);
  const files=await repo.files();
  if(files.some(f=>f.conflicted))throw new GitError('Existem conflitos não resolvidos.',409);
  const branch=(await gitText(root,['branch','--show-current'])).trim();
  if(!branch)throw new GitError('Crie ou selecione uma branch antes de commitar em HEAD destacado.');
  if(await repo.head()!==session.head)throw new GitError('O HEAD mudou desde a análise. Gere o plano de novo.',409);
  if(await repo.indexFingerprint()!==session.indexFingerprint)throw new GitError('Os arquivos preparados (stage) mudaram desde a análise. Gere o plano de novo.',409);
  if(await currentFingerprint(repo,snapshot,{signal})!==snapshot.contentFingerprint)throw new GitError('Os arquivos mudaram desde a análise. Gere o plano de novo.',409);
  // 2) Simulação completa antes do primeiro commit.
  simulate(session,groups);
  const touched=new Set();
  for(const g of groups)for(const u of g.units){touched.add(u.path);if(u.oldPath)touched.add(u.oldPath);for(const t of u.targets||[])touched.add(t.path);}
  const paths=[...touched];
  const [baseEntries,indexEntries]=await Promise.all([
   snapshot.head?lsEntries(root,['ls-tree','-r','--full-tree',snapshot.head],paths):new Map(),
   lsEntries(root,['ls-files','--stage'],paths),
  ]);
  const tmpIndex=path.resolve(root,(await gitText(root,['rev-parse','--git-path','briar-smart-commit.index'])).trim());
  const msgDir=await mkdtemp(path.join(tmpdir(),'briar-smart-'));
  const env={GIT_INDEX_FILE:tmpIndex,GIT_EDITOR:'true'};
  const done=[],warnings=[];let failed=null;
  try{
   for(const g of groups){
    if(signal?.aborted){failed={id:g.id,error:'cancelled'};break;}
    const before=session.head;
    try{
     await rm(tmpIndex,{force:true});
     await gitRaw(root,before?['read-tree',before]:['read-tree','--empty'],{env});
     const committedAfter=new Set([...session.committed,...g.units.map(u=>u.id)]);
     const entries=[];
     const fileUnits=g.units.filter(u=>u.type==='file');
     const hunkFiles=[...new Set(g.units.filter(u=>u.type==='hunk').map(u=>u.path))];
     for(const file of hunkFiles){
      const f=snapshot.files.find(x=>x.path===file);
      const oid=await writeBlob(root,Buffer.from(fileContent(session,file,committedAfter),'latin1'),{signal});
      entries.push({path:file,mode:f.oldMode||'100644',oid});
     }
     for(const u of fileUnits)for(const t of u.targets){
      if(t.action==='remove'){entries.push({path:t.path,remove:true});continue;}
      let oid=t.oid;
      if(t.source==='worktree')oid=await writeWorktreeBlob(root,t.path,{signal});
      else if(t.source==='link')oid=await writeBlob(root,Buffer.from(await readlink(path.resolve(root,t.path))),{signal});
      else await gitRaw(root,['cat-file','-e',t.oid]);
      if(oid!==t.oid)throw new GitError('O arquivo {file} mudou durante a execução.',409,{file:t.path});
      entries.push({path:t.path,mode:t.mode,oid});
     }
     await gitRaw(root,['update-index','-z','--index-info'],{env,input:indexInfo(entries,format),literal:false});
     // Nada mudou em relação ao HEAD? (não deveria acontecer depois da simulação)
     const diff=await gitRaw(root,before?['diff-index','--cached','--quiet',before]:['diff-index','--cached','--quiet',(await gitText(root,['hash-object','-t','tree','--stdin'],{input:''})).trim()],{env,allow:[0,1]});
     if(diff.code===0)throw new GitError('Esse commit não teria alterações.',409);
     const msgFile=path.join(msgDir,`msg-${done.length}.txt`);
     await writeFile(msgFile,g.message,'utf8');
     const commit=await gitRaw(root,['commit','--file',msgFile,'--cleanup=whitespace'],{env,timeout:180000});
     repo.record(`git commit (Smart Commit) · ${g.message.split('\n')[0]}`,commit.stdout.toString('utf8')||commit.stderr,true);
     const head=(await gitText(root,['rev-parse','--verify','HEAD'])).trim();
     const parent=before?(await gitText(root,['rev-parse','--verify',head+'^'],{allow:[0,128]})).trim():'';
     if(head===before||(before&&parent!==before))throw new GitError('O HEAD não ficou como esperado depois do commit. Execução interrompida.',409);
     session.head=head;
     for(const u of g.units)session.committed.add(u.id);
     done.push({id:g.id,sha:head,subject:g.message.split('\n')[0]});
    }catch(e){
     repo.record(`git commit (Smart Commit) · ${g.message.split('\n')[0]}`,e?.message||String(e),false);
     failed={id:g.id,error:e?.message||String(e),template:e?.template,vars:e?.vars};break;
    }
   }
  }finally{
   await rm(tmpIndex,{force:true}).catch(()=>{});
   await rm(msgDir,{recursive:true,force:true}).catch(()=>{});
   if(done.length){
    try{warnings.push(...await reconcileIndex(repo,session,paths,baseEntries,indexEntries));}
    catch(e){warnings.push({code:'index-update-failed',vars:{error:(e?.message||String(e)).slice(0,500)}});}
   }
   session.indexFingerprint=await repo.indexFingerprint().catch(()=>session.indexFingerprint);
  }
  return {done,failed,warnings,head:session.head};
 });
}

/**
 * Atualiza o índice real para os caminhos que entraram em commits, preservando o que estava preparado.
 * base = entrada no HEAD da análise; ours = índice antes da execução; theirs = HEAD novo.
 */
export async function reconcileIndex(repo,session,paths,baseEntries,indexEntries){
 const root=repo.root,format=session.snapshot.objectFormat;
 const headEntries=await lsEntries(root,['ls-tree','-r','--full-tree',session.head],paths);
 const same=(a,b)=>(!a&&!b)||(a&&b&&a.mode===b.mode&&a.oid===b.oid);
 const updates=[],warnings=[];
 let dir=null;
 try{
  for(const p of paths){
   const base=baseEntries.get(p),ours=indexEntries.get(p),theirs=headEntries.get(p);
   if(same(ours,theirs))continue;
   if(same(ours,base)){updates.push(theirs?{path:p,...theirs}:{path:p,remove:true});continue;}
   // A pessoa tinha preparado algo diferente: tenta juntar o preparado com o que foi commitado.
   if(ours&&theirs&&base&&ours.mode===theirs.mode&&/^1006|^1007/.test(ours.mode)){
    dir??=await mkdtemp(path.join(tmpdir(),'briar-merge-'));
    const blobs=await gitRaw(root,['cat-file','--batch'],{input:`${ours.oid}\n${base.oid}\n${theirs.oid}\n`,literal:false});
    const parts=splitBatch(blobs.stdout);
    if(parts.length===3&&parts.every(b=>!b.subarray(0,8000).includes(0))){
     const [o,b,t]=['ours','base','theirs'].map(n=>path.join(dir,n));
     await writeFile(o,parts[0]);await writeFile(b,parts[1]);await writeFile(t,parts[2]);
     const merged=await gitRaw(root,['merge-file','-p','--',o,b,t],{allow:[0,1,2,255],literal:false});
     if(merged.code===0){updates.push({path:p,mode:ours.mode,oid:await writeBlob(root,merged.stdout)});continue;}
    }
   }
   updates.push(theirs?{path:p,...theirs}:{path:p,remove:true});
   warnings.push({code:'index-simplified',vars:{file:p}});
  }
  if(updates.length)await gitRaw(root,['update-index','-z','--index-info'],{input:indexInfo(updates,format),literal:false});
 }finally{if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});}
 return warnings;
}
function splitBatch(buf){
 const out=[];let pos=0;
 while(pos<buf.length){
  const nl=buf.indexOf(10,pos);if(nl<0)break;
  const m=/^[0-9a-f]+ blob (\d+)$/.exec(buf.subarray(pos,nl).toString());pos=nl+1;
  if(!m)break;const size=Number(m[1]);out.push(buf.subarray(pos,pos+size));pos+=size+1;
 }
 return out;
}
