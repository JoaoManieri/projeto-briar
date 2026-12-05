// Local AI · provider llama.cpp: um processo llama-server só para o Briar, em 127.0.0.1, numa porta livre,
// com chave de API aleatória. A inferência roda nesse processo (nunca na interface nem no servidor do
// Briar), com prioridade baixa. O modelo é carregado sob demanda e liberado depois de um tempo ocioso.
import {spawn} from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {runtimeEnv} from './runtime.mjs';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export const freePort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const {port}=s.address();s.close(()=>resolve(port));});});

/** Memória residente (bytes) de um processo, quando dá para medir. */
export async function processMemory(pid){
 try{
  if(process.platform==='linux'){const s=await readFile(`/proc/${pid}/status`,'utf8');const rss=/VmRSS:\s*(\d+) kB/.exec(s),peak=/VmHWM:\s*(\d+) kB/.exec(s);return {rss:rss?Number(rss[1])*1024:null,peak:peak?Number(peak[1])*1024:null};}
  const out=await new Promise(r=>execFile(process.platform==='win32'?'tasklist':'ps',process.platform==='win32'?['/FI',`PID eq ${pid}`,'/FO','CSV','/NH']:['-o','rss=','-p',String(pid)],{timeout:3000,windowsHide:true},(e,o)=>r(e?'':o)));
  if(process.platform==='win32'){const m=/"([\d.,\s]+) K"/.exec(out);return {rss:m?Number(m[1].replace(/[^\d]/g,''))*1024:null,peak:null};}
  const kb=Number(out.trim());return {rss:kb?kb*1024:null,peak:null};
 }catch{return {rss:null,peak:null};}
}

/**
 * Um llama-server com um modelo carregado.
 * options: {binary, flags:Set, model, context, threads, gpuLayers, backend:'auto'|'cpu'|'gpu'}
 */
export class LlamaServer{
 constructor(options){this.o=options;this.child=null;this.port=null;this.key=null;this.ready=null;this.loadMs=null;this.log='';this.exited=null;}
 key_(){return `${this.o.model}|${this.o.context}|${this.o.threads}|${this.o.gpuLayers}|${this.o.backend}|${this.o.binary}`;}
 args(){
  const o=this.o,f=o.flags;
  const a=['-m',o.model,'--host','127.0.0.1','--port',String(this.port),'-c',String(o.context),'--api-key',this.key];
  if(o.threads>0)a.push('-t',String(o.threads));
  const ngl=o.backend==='cpu'?0:o.gpuLayers>=0?o.gpuLayers:999;
  a.push('-ngl',String(ngl));
  if(o.backend==='cpu'&&f.has('--device'))a.push('--device','none');
  if(f.has('--parallel'))a.push('--parallel','1');
  if(f.has('--no-webui'))a.push('--no-webui');
  if(f.has('--jinja'))a.push('--jinja');
  if(f.has('--no-warmup'))a.push('--no-warmup');
  if(f.has('--slot-prompt-similarity'))a.push('--slot-prompt-similarity','0.5');
  return a;
 }
 async start({signal,timeout=180000}={}){
  if(this.ready)return this.ready;
  this.ready=(async()=>{
   this.port=await freePort();this.key=randomBytes(24).toString('hex');
   const started=Date.now();
   const child=spawn(this.o.binary,this.args(),{cwd:path.dirname(this.o.binary),env:{...process.env,...runtimeEnv(this.o.binary)},stdio:['ignore','pipe','pipe'],windowsHide:true});
   this.child=child;
   const keep=c=>{this.log=(this.log+c.toString('utf8')).slice(-6000);};
   child.stdout.on('data',keep);child.stderr.on('data',keep);
   child.on('exit',code=>{this.exited=code??-1;this.child=null;});
   child.on('error',e=>{this.exited=-1;this.log+=`\n${e.message}`;});
   try{os.setPriority(child.pid,10);}catch{}
   while(true){
    if(signal?.aborted){this.stop();throw signal.reason||new Error('aborted');}
    if(this.exited!==null)throw Object.assign(new Error(lastError(this.log)||'llama-server exited'),{code:'runtime-exit',log:this.log});
    if(Date.now()-started>timeout){this.stop();throw Object.assign(new Error('timeout loading model'),{code:'load-timeout'});}
    try{const r=await fetch(`http://127.0.0.1:${this.port}/health`,{headers:{Authorization:`Bearer ${this.key}`},signal:AbortSignal.timeout(2000)});if(r.ok){const j=await r.json().catch(()=>({}));if(!j.status||j.status==='ok')break;}}catch{}
    await sleep(200);
   }
   this.loadMs=Date.now()-started;
   return this;
  })();
  try{return await this.ready;}catch(e){this.ready=null;throw e;}
 }
 stop(){if(this.child){try{this.child.kill();}catch{}this.child=null;}this.ready=null;}
 alive(){return !!this.child&&this.exited===null;}
 /**
  * Chat com saída estruturada. Streaming para medir o tempo até a primeira resposta e tokens/s.
  * Devolve {text, timings:{ttftMs, totalMs, promptMs, tokens, tokensPerSecond}}.
  */
 async chat({messages,schema,maxTokens=384,temperature=.2,signal,timeout=90000}){
  signal?.throwIfAborted();
  if(!this.alive())throw Object.assign(new Error('model not loaded'),{code:'not-loaded'});
  const controller=new AbortController();
  const stop=()=>controller.abort(signal?.reason||new Error('aborted'));
  signal?.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(()=>controller.abort(Object.assign(new Error('timeout'),{code:'timeout'})),timeout);
  const started=Date.now();let first=null,text='',timings=null,tokens=0;
  try{
   const body={messages,stream:true,max_tokens:maxTokens,temperature,top_p:.9,cache_prompt:true,timings_per_token:false};
   if(schema)body.response_format={type:'json_schema',json_schema:{name:'briar',strict:true,schema}};
   const res=await fetch(`http://127.0.0.1:${this.port}/v1/chat/completions`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${this.key}`},body:JSON.stringify(body),signal:controller.signal});
   if(!res.ok)throw Object.assign(new Error(`llama-server HTTP ${res.status}: ${(await res.text()).slice(0,300)}`),{code:'http'});
   const decoder=new TextDecoder();let buf='';
   for await(const chunk of res.body){
    buf+=decoder.decode(chunk,{stream:true});
    let i;while((i=buf.indexOf('\n'))>=0){
     const line=buf.slice(0,i).trim();buf=buf.slice(i+1);
     if(!line.startsWith('data:'))continue;
     const data=line.slice(5).trim();if(data==='[DONE]')continue;
     let j;try{j=JSON.parse(data);}catch{continue;}
     const delta=j.choices?.[0]?.delta?.content;
     if(delta){if(first===null)first=Date.now();text+=delta;tokens++;}
     if(j.timings)timings=j.timings;
    }
   }
  }catch(e){
   if(controller.signal.aborted&&controller.signal.reason?.code==='timeout')throw Object.assign(new Error('timeout'),{code:'timeout'});
   throw e;
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);}
  const totalMs=Date.now()-started;
  const n=timings?.predicted_n||tokens;
  return {text,timings:{ttftMs:first?first-started:null,totalMs,promptMs:timings?.prompt_ms??null,promptTokens:timings?.prompt_n??null,tokens:n,tokensPerSecond:timings?.predicted_per_second??(n&&first?n/((Date.now()-first)/1000):null)}};
 }
}
function lastError(log){const lines=log.split('\n').map(l=>l.trim()).filter(Boolean);return lines.reverse().find(l=>/error|failed|unable|cannot|invalid/i.test(l))?.slice(0,400)||null;}

/** Mantém no máximo um llama-server vivo, reaproveita entre análises e desliga quando fica ocioso. */
export class LlamaPool{
 constructor(){this.server=null;this.timer=null;this.idleMs=5*60000;this.busy=0;}
 async acquire(options,{signal}={}){
  clearTimeout(this.timer);this.busy++;
  try{
   const k=`${options.model}|${options.context}|${options.threads}|${options.gpuLayers}|${options.backend}|${options.binary}`;
   if(this.server&&(this.server.key_()!==k||!this.server.alive())){this.server.stop();this.server=null;}
   if(!this.server)this.server=new LlamaServer(options);
   const reused=!!this.server.loadMs&&this.server.alive();
   await this.server.start({signal});
   return {server:this.server,reused};
  }catch(e){this.busy--;this.server?.stop();this.server=null;this.arm();throw e;}
 }
 release(){this.busy=Math.max(0,this.busy-1);this.arm();}
 arm(){clearTimeout(this.timer);if(!this.busy&&this.server){this.timer=setTimeout(()=>this.unload(),this.idleMs);this.timer.unref?.();}}
 unload(){clearTimeout(this.timer);this.server?.stop();this.server=null;}
 view(){return this.server?.alive()?{loaded:true,model:this.server.o.model,loadMs:this.server.loadMs,pid:this.server.child?.pid}:{loaded:false};}
}
