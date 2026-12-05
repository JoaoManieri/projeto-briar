// Local AI · downloads com progresso, retomada, cancelamento e verificação de integridade (SHA-256).
// Só baixa o que a pessoa pediu, de endereços do catálogo. O arquivo vai para <destino>.part e só ganha
// o nome final depois que tamanho e SHA-256 batem com o catálogo.
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {open,rename,rm,stat,statfs,mkdir} from 'node:fs/promises';
import path from 'node:path';

export const ALLOWED_HOSTS=new Set(['huggingface.co','github.com']);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function hashFile(file,hash,signal){
 await new Promise((resolve,reject)=>{const s=createReadStream(file);s.on('data',c=>{if(signal?.aborted){s.destroy();reject(signal.reason);}else hash.update(c);});s.on('end',resolve);s.on('error',reject);});
}

/**
 * Um download. view() dá o estado para a interface: {state, received, total, speed, error}.
 * state: queued | downloading | verifying | done | error | cancelled.
 */
export class Download{
 constructor({url,dest,size,sha256,fetchImpl=fetch,onDone}){
  const u=new URL(url);
  if(u.protocol!=='https:'||!ALLOWED_HOSTS.has(u.hostname))throw new Error(`host not allowed: ${u.hostname}`);
  Object.assign(this,{url,dest,size,sha256,fetchImpl,onDone});
  this.state='queued';this.received=0;this.error=null;this.speed=0;this.controller=new AbortController();
  this.promise=this.run().catch(()=>{});
 }
 view(){return {state:this.state,received:this.received,total:this.size,speed:Math.round(this.speed),error:this.error};}
 cancel(){if(['queued','downloading','verifying'].includes(this.state)){this.state='cancelled';this.controller.abort(new Error('cancelled'));}}
 async run(){
  const part=this.dest+'.part';const signal=this.controller.signal;
  try{
   await mkdir(path.dirname(this.dest),{recursive:true});
   let have=0;try{have=(await stat(part)).size;}catch{}
   if(have>this.size){await rm(part,{force:true});have=0;}
   try{const fs=await statfs(path.dirname(this.dest));if(fs.bavail*fs.bsize<this.size-have+64*1024*1024)throw Object.assign(new Error('disk'),{code:'disk-space'});}catch(e){if(e.code==='disk-space')throw e;}
   const hash=createHash('sha256');
   if(have)await hashFile(part,hash,signal);
   this.state='downloading';this.received=have;
   let attempts=0;
   while(this.received<this.size){
    try{
     const res=await this.fetchImpl(this.url,{signal,redirect:'follow',headers:{'User-Agent':'Briar','Accept-Encoding':'identity',...(this.received?{Range:`bytes=${this.received}-`}:{})}});
     if(this.received&&res.status===200){await rm(part,{force:true});this.received=0;return this.restart();}
     if(!(res.status===200||res.status===206))throw Object.assign(new Error(`HTTP ${res.status}`),{code:'http'});
     const fh=await open(part,this.received?'a':'w');
     try{
      let last=Date.now(),lastBytes=this.received;
      for await(const chunk of res.body){
       if(signal.aborted)throw signal.reason;
       await fh.write(chunk);hash.update(chunk);this.received+=chunk.length;
       if(this.received>this.size)throw Object.assign(new Error('size'),{code:'size'});
       const now=Date.now();if(now-last>=500){this.speed=(this.received-lastBytes)/((now-last)/1000);last=now;lastBytes=this.received;}
      }
     }finally{await fh.close();}
     if(this.received<this.size)throw Object.assign(new Error('incomplete'),{code:'incomplete'});
    }catch(e){
     if(signal.aborted||e.code==='size'||e.code==='http'&&!/^HTTP 5/.test(e.message)||++attempts>4)throw e;
     await sleep(1000*attempts);
     // Recomeça o hash a partir do que já está no disco (retomada).
     return this.resume();
    }
   }
   this.state='verifying';
   const digest=hash.digest('hex');
   if(digest!==this.sha256){await rm(part,{force:true});throw Object.assign(new Error('checksum'),{code:'checksum'});}
   await rename(part,this.dest);
   this.state='done';
   await this.onDone?.(this.dest);
  }catch(e){
   if(this.state==='cancelled'){this.error=null;return;}
   this.state='error';this.error=e?.code||e?.message||String(e);
  }
 }
 // Retoma do tamanho atual do .part (novo hash a partir do disco).
 async resume(){this.state='queued';return this.run();}
 async restart(){this.state='queued';return this.run();}
}

/** Downloads por chave (um por modelo ou componente). */
export class Downloads{
 constructor(){this.map=new Map();}
 start(key,options){
  const cur=this.map.get(key);
  if(cur&&['queued','downloading','verifying'].includes(cur.state))return cur;
  const d=new Download(options);this.map.set(key,d);return d;
 }
 get(key){return this.map.get(key)||null;}
 cancel(key){const d=this.map.get(key);d?.cancel();return d;}
 clear(key){const d=this.map.get(key);if(d&&!['queued','downloading','verifying'].includes(d.state))this.map.delete(key);}
 views(){return Object.fromEntries([...this.map].map(([k,d])=>[k,d.view()]));}
 active(){return [...this.map.values()].some(d=>['queued','downloading','verifying'].includes(d.state));}
 cancelAll(){for(const d of this.map.values())d.cancel();}
}
