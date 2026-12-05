// Smart Commit · acesso ao Git em bytes (conteúdo de blobs, entrada por stdin, índice temporário).
// O GitRepository do Briar devolve texto; aqui precisamos de Buffer para reconstruir arquivos sem perder
// bytes (CRLF, encodings que não são UTF-8). Nada aqui escreve no repositório, exceto as funções cujo
// nome diz isso (writeBlob), usadas só durante a execução aprovada pela pessoa.
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {GitError} from '../git.mjs';

const BASE_ENV={GIT_TERMINAL_PROMPT:'0',GIT_PAGER:'cat',LC_ALL:'C',GIT_OPTIONAL_LOCKS:'0'};
/**
 * Roda `git -C root ...args` e devolve {code, stdout:Buffer, stderr:string}. input vai para o stdin.
 * allow: códigos de saída aceitos. env: variáveis extras (ex.: GIT_INDEX_FILE do índice temporário).
 */
export function gitRaw(root,args,{input,env={},allow=[0],signal,timeout=60000,maxBuffer=128*1024*1024,literal=true}={}){
 return new Promise((resolve,reject)=>{
  if(signal?.aborted)return reject(signal.reason||new Error('aborted'));
  const child=spawn('git',[...(literal?['--literal-pathspecs']:[]),'-C',root,'--no-pager',...args],{env:{...process.env,...BASE_ENV,...env},stdio:['pipe','pipe','pipe'],windowsHide:true});
  const out=[],err=[];let size=0,done=false;
  const finish=(fn,value)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);fn(value);};
  const abort=()=>{child.kill();finish(reject,signal.reason||new Error('aborted'));};
  const timer=setTimeout(()=>{child.kill();finish(reject,new GitError('O Git excedeu o tempo limite.',409));},timeout);
  signal?.addEventListener('abort',abort,{once:true});
  child.stdout.on('data',c=>{size+=c.length;if(size>maxBuffer){child.kill();finish(reject,new GitError('Saída do Git grande demais para analisar.',413));return;}out.push(c);});
  child.stderr.on('data',c=>{if(err.length<64)err.push(c);});
  child.on('error',e=>finish(reject,e));
  child.on('close',code=>{
   const stdout=Buffer.concat(out),stderr=Buffer.concat(err).toString('utf8');
   if(allow.includes(code))finish(resolve,{code,stdout,stderr});
   else finish(reject,new GitError((stderr||stdout.toString('utf8')||`git ${args[0]} falhou (${code})`).slice(0,4000),409));
  });
  child.stdin.on('error',()=>{});
  if(input!==undefined)child.stdin.end(input);else child.stdin.end();
 });
}
export const gitText=async(root,args,opts)=>(await gitRaw(root,args,opts)).stdout.toString('utf8');

/** Formato dos objetos do repositório: 'sha1' ou 'sha256'. */
export async function objectFormat(root){
 const r=await gitRaw(root,['rev-parse','--show-object-format'],{allow:[0,128,129]});
 const v=r.stdout.toString().trim();return v==='sha256'?'sha256':'sha1';
}
/** Hash de blob do Git calculado aqui, sem gravar nada no repositório. */
export function blobOid(content,format='sha1'){
 const buf=Buffer.isBuffer(content)?content:Buffer.from(content,'latin1');
 return createHash(format).update(`blob ${buf.length}\0`).update(buf).digest('hex');
}
export function emptyTreeOid(format='sha1'){return createHash(format).update('tree 0\0').digest('hex');}

/** Lê vários blobs de uma vez com `git cat-file --batch`. Devolve Map oid → Buffer (ausentes ficam fora). */
export async function readBlobs(root,oids,{signal}={}){
 const list=[...new Set(oids.filter(Boolean))];
 const out=new Map();if(!list.length)return out;
 const {stdout}=await gitRaw(root,['cat-file','--batch'],{input:list.join('\n')+'\n',signal,literal:false});
 let pos=0;
 while(pos<stdout.length){
  const nl=stdout.indexOf(10,pos);if(nl<0)break;
  const header=stdout.subarray(pos,nl).toString('utf8');pos=nl+1;
  const m=/^([0-9a-f]+) (\w+) (\d+)$/.exec(header);
  if(!m)continue; // "<oid> missing"
  const size=Number(m[3]);
  if(m[2]==='blob')out.set(m[1],stdout.subarray(pos,pos+size));
  pos+=size+1;
 }
 return out;
}
/**
 * OIDs que o Git daria aos arquivos do working tree, com os filtros de limpeza aplicados (autocrlf, LFS…),
 * sem gravar objetos. Caminhos com quebra de linha não passam por --stdin-paths: ficam null.
 */
export async function worktreeOids(root,paths,{signal}={}){
 const ok=paths.filter(p=>!/[\n\r]/.test(p));
 const result=new Map(paths.map(p=>[p,null]));
 if(!ok.length)return result;
 const {stdout}=await gitRaw(root,['hash-object','--stdin-paths'],{input:ok.join('\n')+'\n',signal,literal:false});
 const lines=stdout.toString('utf8').trim().split('\n');
 ok.forEach((p,i)=>result.set(p,lines[i]?.trim()||null));
 return result;
}
/** Grava um blob (execução aprovada). Sem filtros: o conteúdo já está na forma do repositório. */
export async function writeBlob(root,content,{signal}={}){
 const {stdout}=await gitRaw(root,['hash-object','-w','--no-filters','--stdin'],{input:content,signal,literal:false});
 return stdout.toString('utf8').trim();
}
/** Grava o blob de um arquivo do working tree aplicando os filtros de limpeza do caminho. */
export async function writeWorktreeBlob(root,file,{signal}={}){
 const {stdout}=await gitRaw(root,['hash-object','-w','--',file],{signal});
 return stdout.toString('utf8').trim();
}

// Caminhos que o Git escreve entre aspas com escapes do C (core.quotePath).
const ESC={a:7,b:8,t:9,n:10,v:11,f:12,r:13,'"':34,'\\':92};
/** Lê um caminho no início de `s` (com ou sem aspas). Devolve [caminho, resto]. */
export function readPath(s){
 if(!s.startsWith('"')){const i=s.indexOf(' ');return i<0?[s,'']:[s.slice(0,i),s.slice(i+1)];}
 const bytes=[];let i=1;
 for(;i<s.length;i++){
  const c=s[i];
  if(c==='"'){i++;break;}
  if(c!=='\\'){bytes.push(...Buffer.from(c,'utf8'));continue;}
  const n=s[++i];
  if(/[0-7]/.test(n)){bytes.push(parseInt(s.slice(i,i+3),8));i+=2;}
  else bytes.push(ESC[n]??n.charCodeAt(0));
 }
 return [Buffer.from(bytes).toString('utf8'),s.slice(i).replace(/^ /,'')];
}
/** Caminho do cabeçalho `diff --git a/X b/X` (sem renomeações, os dois lados são iguais). */
export function headerPath(rest){
 if(rest.startsWith('"')){const [a]=readPath(rest);return a.replace(/^a\//,'');}
 // a/P b/P: as duas metades têm o mesmo tamanho
 const half=(rest.length-1)/2;
 return Number.isInteger(half)?rest.slice(2,half):rest.slice(2).split(' b/')[0];
}
