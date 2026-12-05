// Local AI · runtime do llama.cpp (llama-server), baixado sob demanda e separado do instalador do Briar.
// Também aceita um llama-server já instalado (caminho escolhido pela pessoa), útil para builds com CUDA
// no Linux ou compilados localmente.
import {execFile} from 'node:child_process';
import {readdir,rm,rename,mkdir,stat,access,constants} from 'node:fs/promises';
import path from 'node:path';
import {extractArchive} from './archive.mjs';
import {RUNTIME_TAG,variantsFor} from './catalog.mjs';

const exe=process.platform==='win32'?'llama-server.exe':'llama-server';
export function runtimeEnv(binary){
 const dir=path.dirname(binary);
 if(process.platform==='linux')return {LD_LIBRARY_PATH:[dir,process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')};
 if(process.platform==='darwin')return {DYLD_LIBRARY_PATH:[dir,process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(':')};
 return {PATH:[dir,process.env.PATH].filter(Boolean).join(path.delimiter)};
}
function runBinary(binary,args,timeout=20000){
 return new Promise(resolve=>{execFile(binary,args,{timeout,windowsHide:true,encoding:'utf8',maxBuffer:4*1024*1024,cwd:path.dirname(binary),env:{...process.env,...runtimeEnv(binary)}},(e,stdout,stderr)=>resolve({ok:!e,code:e?.code??0,out:`${stdout||''}\n${stderr||''}`}));});
}
async function findBinary(dir,depth=0){
 if(depth>4)return null;
 let entries;try{entries=await readdir(dir,{withFileTypes:true});}catch{return null;}
 const hit=entries.find(e=>e.isFile()&&e.name===exe);if(hit)return path.join(dir,hit.name);
 for(const e of entries)if(e.isDirectory()){const r=await findBinary(path.join(dir,e.name),depth+1);if(r)return r;}
 return null;
}
/** Versão, recursos (flags do --help) e dispositivos de um llama-server. */
export async function probeBinary(binary){
 try{await access(binary,constants.X_OK);}catch{return {ok:false,error:'not-executable'};}
 const [version,help,devices]=await Promise.all([runBinary(binary,['--version']),runBinary(binary,['--help']),runBinary(binary,['--list-devices'])]);
 const m=/version:\s*(\d+)\s*\(([0-9a-f]+)\)/.exec(version.out);
 if(!version.ok&&!m)return {ok:false,error:'not-runnable',detail:version.out.slice(-800)};
 const flags=new Set([...help.out.matchAll(/(--[a-z][a-z0-9-]+)/g)].map(x=>x[1]));
 const list=[];
 for(const line of devices.out.split('\n')){const d=/^\s*([A-Za-z]+\d+):\s*(.+?)\s*\((\d+)\s*MiB,\s*(\d+)\s*MiB free\)/.exec(line);if(d)list.push({id:d[1],name:d[2],memory:Number(d[3])*1024*1024,free:Number(d[4])*1024*1024,backend:d[1].replace(/\d+$/,'')});}
 return {ok:true,version:m?`b${m[1]}`:version.out.trim().split('\n')[0].slice(0,80),commit:m?.[2]||null,flags:[...flags],devices:list};
}

/** Pasta e estado do runtime instalado pelo Briar. */
export class Runtime{
 constructor(dir){this.dir=dir;this.info=null;}
 variants(){return variantsFor();}
 /** Instala a partir de arquivos já baixados e verificados (paths), numa pasta nova; troca de forma atômica. */
 async install(variant,archives){
  const target=path.join(this.dir,`${RUNTIME_TAG}-${variant.id}`);
  const tmp=target+'.tmp';
  await rm(tmp,{recursive:true,force:true});await mkdir(tmp,{recursive:true});
  for(const a of archives)await extractArchive(a,tmp);
  const binary=await findBinary(tmp);
  if(!binary)throw Object.assign(new Error('llama-server not found in archive'),{code:'runtime-missing'});
  const probe=await probeBinary(binary);
  if(!probe.ok)throw Object.assign(new Error(probe.detail||probe.error),{code:'runtime-broken'});
  await rm(target,{recursive:true,force:true});
  await rename(tmp,target);
  for(const a of archives)await rm(a,{force:true});
  // Versões antigas instaladas pelo Briar saem para não ocupar disco.
  for(const name of await readdir(this.dir).catch(()=>[]))if(name!==path.basename(target)&&!name.endsWith('.part')&&(await stat(path.join(this.dir,name))).isDirectory()&&/^b\d+-/.test(name))await rm(path.join(this.dir,name),{recursive:true,force:true});
  return {binary:path.join(target,path.relative(tmp,binary)),variant:variant.id,tag:RUNTIME_TAG,...probe};
 }
 async remove(dirName){if(/^b\d+-[\w-]+$/.test(dirName))await rm(path.join(this.dir,dirName),{recursive:true,force:true});}
}
