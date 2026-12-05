// Smart Commit · Diff Analyzer.
// Tira uma foto (snapshot) das alterações sem modificar nada: nem working tree, nem índice, nem objetos.
// Cada arquivo alterado vira unidades:
//  - hunk: um trecho de um arquivo de texto modificado. O conteúdo é reconstruído aqui, byte a byte, a
//    partir do blob do HEAD e do conteúdo novo, usando só os intervalos do `git diff -U0`. Antes de aceitar
//    o arquivo como divisível, confere que aplicar todos os hunks reproduz exatamente o conteúdo novo.
//  - file: o arquivo inteiro (novo, apagado, binário, renomeado, mudança de modo, link simbólico, grande
//    demais ou que não passou na conferência). Não se divide.
// scope 'all' compara HEAD com o working tree (staged + unstaged + arquivos novos); 'staged' compara HEAD
// com o índice.
import {readFile,lstat,readlink,realpath} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {GitError} from '../git.mjs';
import {gitRaw,gitText,objectFormat,blobOid,emptyTreeOid,readBlobs,worktreeOids,headerPath,readPath} from './git-io.mjs';
import {languageOf,enclosingSymbol,declarationOf,isComment,isImport,identifiers,stringLiterals,importTargets} from './structure.mjs';

export const LIMITS={files:1500,splitBytes:1024*1024,totalBytes:48*1024*1024,hunksPerFile:400,previewLines:80,linesPerUnit:400};
const REGULAR=new Set(['100644','100755']);

// Linhas com o terminador ("latin1" preserva cada byte como um caractere).
export const splitLines=text=>text.match(/[^\n]*\n|[^\n]+$/g)||[];
const show=line=>Buffer.from(line,'latin1').toString('utf8').replace(/\r?\n$/,'');

/** Aplica um subconjunto de hunks (intervalos do arquivo antigo) e devolve o texto resultante (latin1). */
export function applyHunks(oldLines,newLines,hunks){
 const sorted=[...hunks].sort((a,b)=>a.oldIdx-b.oldIdx||a.oldLen-b.oldLen);
 const out=[];let pos=0;
 for(const h of sorted){
  if(h.oldIdx<pos)throw new Error('overlapping hunks');
  for(let i=pos;i<h.oldIdx;i++)out.push(oldLines[i]);
  for(let i=0;i<h.newLen;i++)out.push(newLines[h.newIdx+i]);
  pos=h.oldIdx+h.oldLen;
 }
 for(let i=pos;i<oldLines.length;i++)out.push(oldLines[i]);
 return out.join('');
}

/** Lê o patch -U0 do Git: blocos por arquivo com modos, OIDs, binário e intervalos dos hunks. */
export function parsePatch(text){
 const blocks=new Map();let cur=null;
 for(const line of text.split('\n')){
  if(line.startsWith('diff --git ')){cur={path:headerPath(line.slice(11)),hunks:[],binary:false};blocks.set(cur.path,cur);continue;}
  if(!cur)continue;
  let m;
  if(line.startsWith('@@ ')&&(m=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line))){cur.hunks.push({oldStart:+m[1],oldCount:m[2]===undefined?1:+m[2],newStart:+m[3],newCount:m[4]===undefined?1:+m[4]});continue;}
  if(line.startsWith('+')||line.startsWith('-')&&!line.startsWith('--- ')||line.startsWith(' ')||line.startsWith('\\'))continue;
  if((m=/^old mode (\d+)/.exec(line)))cur.oldMode=m[1];
  else if((m=/^new mode (\d+)/.exec(line)))cur.newMode=m[1];
  else if((m=/^new file mode (\d+)/.exec(line))){cur.newMode=m[1];cur.added=true;}
  else if((m=/^deleted file mode (\d+)/.exec(line))){cur.oldMode=m[1];cur.deleted=true;}
  else if((m=/^index ([0-9a-f]+)\.\.([0-9a-f]+)(?: (\d+))?/.exec(line))){cur.oldOid=/^0+$/.test(m[1])?null:m[1];cur.newOid=/^0+$/.test(m[2])?null:m[2];if(m[3]){cur.oldMode??=m[3];cur.newMode??=m[3];}}
  else if(/^Binary files |^GIT binary patch/.test(line))cur.binary=true;
 }
 return blocks;
}
function parseNameStatus(raw){
 const parts=raw.split('\0');const out=[];
 for(let i=0;i<parts.length;i++){
  const code=parts[i];if(!code)continue;
  if(code[0]==='R'||code[0]==='C')out.push({status:code[0],score:Number(code.slice(1))||0,oldPath:parts[++i],path:parts[++i]});
  else out.push({status:code[0],path:parts[++i]});
 }
 return out;
}
const isBinary=buf=>buf.subarray(0,8000).includes(0);
function insideRoot(root,file){const p=path.resolve(root,file);return p===root||p.startsWith(root+path.sep)?p:null;}

/**
 * Snapshot das alterações. Não escreve nada no repositório. Lança GitError se houver merge em andamento ou
 * conflitos (o Smart Commit não planeja sobre um índice com conflito).
 */
const UNMERGED=new Set(['DD','AU','UD','UA','DU','AA','UU']);
function parseStatus(raw){
 const parts=raw.split('\0'),out=[];
 for(let i=0;i<parts.length;i++){
  const v=parts[i];if(!v)continue;
  const x=v[0],y=v[1],p=v.slice(3);
  if('RC'.includes(x)||'RC'.includes(y))i++;
  out.push({path:p,staged:x!==' '&&x!=='?',unstaged:y!==' ',untracked:x==='?',conflicted:UNMERGED.has(x+y)});
 }
 return out;
}
export async function collectSnapshot(repo,{scope='all',signal,limits=LIMITS}={}){
 if(!['all','staged'].includes(scope))throw new GitError('Escopo de análise inválido.');
 const root=repo.root;
 if(await repo.mergeState())throw new GitError('Conclua ou aborte o merge em andamento antes de usar o Smart Commit.',409);
 // git status com GIT_OPTIONAL_LOCKS=0 (git-io): não regrava nem o cache de stat do índice. A análise só lê.
 const status=parseStatus(await gitText(root,['status','--porcelain=v1','-z','--untracked-files=all'],{signal}));
 if(status.some(f=>f.conflicted))throw new GitError('Resolva os conflitos antes de usar o Smart Commit.',409);
 const [head,format,indexFingerprint,fileModeRaw]=await Promise.all([repo.head(),objectFormat(root),repo.indexFingerprint(),gitText(root,['config','--bool','core.filemode'],{allow:[0,1]})]);
 const fileMode=fileModeRaw.trim()!=='false';
 const base=head||emptyTreeOid(format);
 const cached=scope==='staged'?['--cached']:[];
 const common=['--no-color','--no-ext-diff','--no-textconv','--ignore-submodules=none'];
 const [nameRaw,renameRaw,patchRaw]=await Promise.all([
  gitText(root,['diff',...cached,base,...common,'--no-renames','--name-status','-z'],{signal}),
  gitText(root,['diff',...cached,base,...common,'-M','--name-status','-z','--diff-filter=R'],{signal}),
  gitText(root,['-c','core.quotePath=true','diff',...cached,base,...common,'--no-renames','-U0','--src-prefix=a/','--dst-prefix=b/','--full-index'],{signal}),
 ]);
 const entries=parseNameStatus(nameRaw);
 const blocks=parsePatch(patchRaw);
 const renames=parseNameStatus(renameRaw).filter(r=>r.status==='R');
 const origin=new Map(status.map(f=>[f.path,{staged:f.staged,unstaged:f.unstaged&&!f.untracked,untracked:f.untracked}]));
 for(const f of status)if(f.oldPath&&!origin.has(f.oldPath))origin.set(f.oldPath,{staged:f.staged,unstaged:false,untracked:false});
 const untracked=scope==='all'?status.filter(f=>f.untracked).map(f=>f.path):[];
 if(entries.length+untracked.length>limits.files)throw new GitError('Alterações demais para o Smart Commit ({n} arquivos; o limite é {max}).',413,{n:entries.length+untracked.length,max:limits.files});
 const notes=[];
 const files=[];
 for(const e of entries){
  const b=blocks.get(e.path)||{hunks:[],binary:false};
  const oldMode=b.oldMode||null,newMode=b.newMode||null;
  if(oldMode==='160000'||newMode==='160000'){notes.push({path:e.path,reason:'submodule'});continue;}
  const kind=e.status==='A'?'added':e.status==='D'?'deleted':e.status==='T'||(oldMode&&newMode&&oldMode.slice(0,2)!==newMode.slice(0,2))?'typechange':'modified';
  files.push({path:e.path,status:kind,oldMode:kind==='added'?null:oldMode,newMode:kind==='deleted'?null:newMode,oldOid:b.oldOid||null,indexOid:scope==='staged'?b.newOid||null:null,binary:!!b.binary,ranges:b.hunks,origin:origin.get(e.path)||{staged:scope==='staged',unstaged:false,untracked:false}});
 }
 for(const p of untracked)files.push({path:p,status:'added',untracked:true,oldMode:null,newMode:null,oldOid:null,binary:false,ranges:[],origin:{staged:false,unstaged:false,untracked:true}});

 // Conteúdo novo: working tree (scope all) ou índice (staged). Links simbólicos guardam o destino.
 const wt=scope==='all'?files.filter(f=>f.status!=='deleted'):[];
 const linkInfo=new Map();
 for(const f of wt){
  const abs=insideRoot(root,f.path);if(!abs){f.unsafe=true;continue;}
  try{const st=await lstat(abs);if(st.isSymbolicLink()){linkInfo.set(f.path,await readlink(abs));f.newMode='120000';}else{f.size=st.size;if(!f.newMode)f.newMode=fileMode&&(st.mode&0o111)?'100755':'100644';}}
  catch{f.missing=true;}
 }
 const hashPaths=wt.filter(f=>!f.unsafe&&!f.missing&&!linkInfo.has(f.path)).map(f=>f.path);
 const [wtOids,blobs]=await Promise.all([
  hashPaths.length?worktreeOids(root,hashPaths,{signal}):new Map(),
  readBlobs(root,[...files.filter(f=>f.oldOid&&(f.status==='modified'||f.status==='deleted')).map(f=>f.oldOid),...files.filter(f=>f.indexOid).map(f=>f.indexOid)],{signal}),
 ]);
 let budget=limits.totalBytes;
 for(const f of files){
  if(f.status==='deleted'){f.newOid=null;continue;}
  if(scope==='staged'){f.newOid=f.indexOid;continue;}
  if(linkInfo.has(f.path)){f.newOid=blobOid(Buffer.from(linkInfo.get(f.path)),format);f.link=linkInfo.get(f.path);continue;}
  f.newOid=wtOids.get(f.path)||null;
 }
 const units=[];
 const contents=new Map(); // path → {oldLines,newLines} (latin1), só para arquivos divisíveis
 const addUnit=u=>{units.push(u);return u;};
 for(const f of files){
  f.lang=languageOf(f.path);
  let atomicReason=null;
  if(f.unsafe)atomicReason='outside';
  else if(f.missing)atomicReason='missing';
  else if(f.status!=='modified')atomicReason=f.status;
  else if(f.binary)atomicReason='binary';
  else if(f.oldMode!==f.newMode)atomicReason='mode';
  else if(!REGULAR.has(f.oldMode||'')||!REGULAR.has(f.newMode||''))atomicReason='special';
  else if(f.ranges.length>limits.hunksPerFile)atomicReason='many-hunks';
  let oldBuf=null,newBuf=null;
  if(!atomicReason){
   oldBuf=f.oldOid?blobs.get(f.oldOid):null;
   if(!oldBuf)atomicReason='unreadable';
   else if(scope==='staged')newBuf=blobs.get(f.indexOid)||null;
   else if((f.size??0)<=limits.splitBytes){try{newBuf=await readFile(insideRoot(root,f.path));}catch{newBuf=null;}}
   if(!atomicReason&&!newBuf)atomicReason='large';
   if(!atomicReason&&(oldBuf.length>limits.splitBytes||newBuf.length>limits.splitBytes||oldBuf.length+newBuf.length>budget))atomicReason='large';
   if(!atomicReason&&(isBinary(oldBuf)||isBinary(newBuf))){atomicReason='binary';f.binary=true;}
   if(!atomicReason&&scope==='all'&&blobOid(newBuf,format)!==f.newOid){
    // Filtros de limpeza: a forma mais comum (core.autocrlf / eol) só troca CRLF por LF.
    const lf=Buffer.from(newBuf.toString('latin1').replace(/\r\n/g,'\n'),'latin1');
    if(blobOid(lf,format)===f.newOid)newBuf=lf;else atomicReason='filtered';
   }
  }
  if(!atomicReason){
   const oldText=oldBuf.toString('latin1'),newText=newBuf.toString('latin1');
   const oldLines=splitLines(oldText),newLines=splitLines(newText);
   const hunks=f.ranges.map(r=>({oldIdx:r.oldCount===0?r.oldStart:r.oldStart-1,oldLen:r.oldCount,newIdx:r.newCount===0?Math.max(0,r.newStart):r.newStart-1,newLen:r.newCount}));
   let ok=hunks.length>0&&hunks.every(h=>h.oldIdx>=0&&h.oldIdx+h.oldLen<=oldLines.length&&h.newIdx>=0&&h.newIdx+h.newLen<=newLines.length);
   try{ok=ok&&applyHunks(oldLines,newLines,hunks)===newText;}catch{ok=false;}
   if(!ok)atomicReason='unverified';
   else{
    budget-=oldBuf.length+newBuf.length;
    contents.set(f.path,{oldLines,newLines});
    f.splittable=true;
    const oldShow=oldLines.map(show),newShow=newLines.map(show);
    const seen=new Map();
    hunks.forEach((h,i)=>{
     const removed=oldShow.slice(h.oldIdx,h.oldIdx+h.oldLen),added=newShow.slice(h.newIdx,h.newIdx+h.newLen);
     const sig=f.path+'\0'+removed.join('\n')+'\0'+added.join('\n');const n=(seen.get(sig)||0)+1;seen.set(sig,n);
     const st=structureOf(removed,added,f.lang);
     // Símbolo do trecho: o que ele declara; senão o que envolve as linhas novas (ou as removidas).
     const symbol=st.declared.length?{name:st.declared[0],kind:'function'}:h.newLen?enclosingSymbol(newShow,h.newIdx,f.lang)||enclosingSymbol(oldShow,Math.max(0,h.oldIdx-1),f.lang):enclosingSymbol(oldShow,h.oldIdx,f.lang);
     addUnit({id:unitId(sig,n),type:'hunk',path:f.path,lang:f.lang,index:i,oldIdx:h.oldIdx,oldLen:h.oldLen,newIdx:h.newIdx,newLen:h.newLen,
      oldStart:h.oldIdx+1,newStart:h.newIdx+1,removed:removed.slice(0,limits.linesPerUnit),added:added.slice(0,limits.linesPerUnit),truncated:removed.length+added.length>2*limits.linesPerUnit,
      additions:added.length,deletions:removed.length,
      before:oldShow.slice(Math.max(0,h.oldIdx-3),h.oldIdx),after:oldShow.slice(h.oldIdx+h.oldLen,h.oldIdx+h.oldLen+3),
      symbol:symbol?{name:symbol.name,kind:symbol.kind}:null,...st});
    });
   }
  }
  if(atomicReason){
   f.splittable=false;f.reason=atomicReason;
   let removed=[],added=[];
   if(!f.binary&&!f.link){
    try{
     if(f.status==='deleted'||f.status==='modified'||f.status==='typechange'){const old=f.oldOid?blobs.get(f.oldOid)||(await readBlobs(root,[f.oldOid])).get(f.oldOid):null;if(old&&old.length<256*1024&&!isBinary(old))removed=splitLines(old.toString('latin1')).map(show);}
     if(f.status!=='deleted'){const buf=scope==='staged'?(f.indexOid&&blobs.get(f.indexOid)):(f.size??0)<256*1024&&!f.unsafe&&!f.missing?await readFile(insideRoot(root,f.path)).catch(()=>null):null;if(buf&&!isBinary(buf))added=splitLines(buf.toString('latin1')).map(show);else if(buf)f.binary=true;}
    }catch{}
   }
   const additions=added.length,deletions=removed.length;
   const id=unitId(`${f.path}\0file\0${f.status}\0${f.newOid||''}`,1);
   addUnit({id,type:'file',path:f.path,lang:f.lang,status:f.status,reason:atomicReason,binary:!!f.binary,link:f.link||null,
    removed:removed.slice(0,limits.previewLines),added:added.slice(0,limits.previewLines),truncated:removed.length>limits.previewLines||added.length>limits.previewLines,
    additions,deletions,oldStart:1,newStart:1,before:[],after:[],symbol:null,...structureOf(removed.slice(0,limits.linesPerUnit),added.slice(0,limits.linesPerUnit),f.lang),
    targets:[f.status==='deleted'?{path:f.path,action:'remove'}:{path:f.path,action:'write',mode:f.newMode||'100644',oid:f.newOid,source:scope==='staged'?'index':f.link!=null?'link':'worktree'}]});
  }
 }
 // Renomeações: o par apagado + novo vira uma unidade só (não dá para separar sem quebrar o commit).
 const renamePairs=[...renames.map(r=>({from:r.oldPath,to:r.path}))];
 if(scope==='all'){
  const deleted=units.filter(u=>u.type==='file'&&u.status==='deleted');
  for(const u of units.filter(u=>u.type==='file'&&u.status==='added'&&files.find(f=>f.path===u.path)?.untracked)){
   const f=files.find(x=>x.path===u.path);
   const d=deleted.find(d=>files.find(x=>x.path===d.path)?.oldOid===f.newOid&&!renamePairs.some(p=>p.from===d.path));
   if(d)renamePairs.push({from:d.path,to:u.path});
  }
 }
 for(const {from,to} of renamePairs){
  const a=units.find(u=>u.type==='file'&&u.path===from&&u.status==='deleted'),b=units.find(u=>u.type==='file'&&u.path===to&&u.status!=='deleted');
  if(!a||!b)continue;
  b.status='renamed';b.oldPath=from;b.targets=[...a.targets,...b.targets];b.deletions=a.deletions;b.removed=a.removed;
  b.id=unitId(`${from}\0${to}\0rename\0${files.find(f=>f.path===to)?.newOid||''}`,1);
  units.splice(units.indexOf(a),1);
  const fb=files.find(f=>f.path===to);if(fb){fb.status='renamed';fb.oldPath=from;}
  const fa=files.findIndex(f=>f.path===from);if(fa>=0)files.splice(fa,1);
 }
 const contentFingerprint=fingerprintOf(files);
 const id=createHash('sha256').update(JSON.stringify([scope,head,indexFingerprint,contentFingerprint])).digest('hex').slice(0,20);
 return {id,scope,head,base,objectFormat:format,indexFingerprint,contentFingerprint,createdAt:new Date().toISOString(),
  files:files.map(({ranges,size,indexOid,unsafe,missing,...f})=>f),units,notes,contents};
}
function unitId(sig,n){return 'u'+createHash('sha256').update(sig+'\0'+n).digest('hex').slice(0,12);}
// Impressão digital do conteúdo final de cada arquivo do plano (independe do HEAD e do índice).
export function fingerprintOf(files){
 return createHash('sha256').update(files.map(f=>`${f.path}\0${f.oldPath||''}\0${f.status==='deleted'?'absent':f.newOid||'?'}\0${f.newMode||''}`).sort().join('\n')).digest('hex');
}
/** Recalcula a impressão digital do conteúdo atual dos arquivos do snapshot (para validar antes de commitar). */
export async function currentFingerprint(repo,snapshot,{signal}={}){
 const root=repo.root;const files=snapshot.files.map(f=>({...f}));
 const wt=snapshot.scope==='all'?files.filter(f=>f.status!=='deleted'):[];
 const plain=[];
 for(const f of wt){
  const abs=insideRoot(root,f.path);if(!abs){f.newOid='?';continue;}
  try{const st=await lstat(abs);if(st.isSymbolicLink()){f.newOid=blobOid(Buffer.from(await readlink(abs)),snapshot.objectFormat);f.newMode='120000';}else plain.push(f);}catch{f.newOid='missing';}
 }
 const oids=plain.length?await worktreeOids(root,plain.map(f=>f.path),{signal}):new Map();
 for(const f of plain)f.newOid=oids.get(f.path)||'?';
 if(snapshot.scope==='staged'){
  const raw=await gitText(root,['ls-files','--stage','-z','--',...files.filter(f=>f.status!=='deleted').map(f=>f.path)]);
  const map=new Map();for(const row of raw.split('\0')){const m=/^(\d+) ([0-9a-f]+) 0\t(.*)$/s.exec(row);if(m)map.set(m[3],{mode:m[1],oid:m[2]});}
  for(const f of files)if(f.status!=='deleted'){const e=map.get(f.path);f.newOid=e?.oid||'missing';f.newMode=e?.mode||f.newMode;}
 }
 // Apagados continuam apagados?
 for(const f of files.filter(f=>f.status==='deleted'))if(snapshot.scope==='all'){const abs=insideRoot(root,f.path);try{await lstat(abs);f.status='reappeared';}catch{}}
 return fingerprintOf(files);
}

/** Sinais estruturais de um trecho: declarações, imports, comentários, só espaços, identificadores. */
export function structureOf(removed,added,lang){
 const declRemoved=[],declAdded=[];
 for(const l of removed){const d=declarationOf(l,lang);if(d)declRemoved.push(d);}
 for(const l of added){const d=declarationOf(l,lang);if(d)declAdded.push(d);}
 const sig=new Map(declRemoved.map(d=>[d.name,d.signature]));
 const changedSignatures=declAdded.filter(d=>sig.has(d.name)&&sig.get(d.name)!==d.signature).map(d=>d.name);
 const addedNames=new Set(declAdded.map(d=>d.name)),removedNames=new Set(declRemoved.map(d=>d.name));
 const nonEmpty=a=>a.filter(l=>l.trim());
 const r=nonEmpty(removed),a=nonEmpty(added);
 const squash=list=>list.join('').replace(/\s+/g,'');
 const whitespaceOnly=(r.length+a.length>0||removed.length+added.length>0)&&squash(removed)===squash(added);
 const commentOnly=r.length+a.length>0&&[...r,...a].every(l=>isComment(l,lang));
 const importLines=[...r,...a].filter(l=>isImport(l,lang)).length;
 return {
  declared:[...addedNames].filter(n=>!removedNames.has(n)),
  removedDecls:[...removedNames].filter(n=>!addedNames.has(n)),
  changedSignatures,
  touchedDecls:[...new Set([...addedNames,...removedNames])],
  whitespaceOnly,commentOnly,
  importOnly:r.length+a.length>0&&importLines===r.length+a.length,
  importsChanged:importLines>0,
  imports:[...importTargets(a,lang)],
  idsAdded:[...identifiers(a)].slice(0,200),
  idsRemoved:[...identifiers(r)].slice(0,200),
  strings:[...stringLiterals(a)].slice(0,50),
 };
}
export {readPath};
