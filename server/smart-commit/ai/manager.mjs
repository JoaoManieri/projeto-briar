// Local AI · Model Manager + AI Engine.
// Guarda o estado (modelo ativo, configurações, modelos importados, runtime, resultados de benchmark),
// faz downloads só quando a pessoa pede e entrega ao Smart Commit uma "sessão" de modelo com chat().
// Interface de provider: {id, name, capabilities, provider, available() → {ok, reason}, open() → sessão}.
// Hoje existem dois: 'none' (determinístico) e 'llama' (llama.cpp). Outros (ONNX, modelos próprios do
// Briar) entram implementando a mesma interface.
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {stat,rm,mkdir,access} from 'node:fs/promises';
import {GitError} from '../../git.mjs';
import {MODELS,modelById,RUNTIME_TAG,variantsFor} from './catalog.mjs';
import {Download,Downloads} from './download.mjs';
import {Runtime,probeBinary} from './runtime.mjs';
import {readGguf,ggufCompatibility,memoryEstimate} from './gguf.mjs';
import {detectHardware,recommendModel,recommendVariant} from './hardware.mjs';
import {LlamaPool,processMemory} from './llama.mjs';
import {runBenchmark} from './benchmark.mjs';
import {AI_DEFAULTS,cleanAISettings} from '../settings.mjs';

const exists=p=>access(p).then(()=>true,()=>false);
const RUNTIME_KEY='runtime';

export class LocalAI{
 /**
  * dir: pasta de dados (modelos e runtime). saved: estado salvo. persist(): grava o settings.json.
  * fetchImpl/hardware: injeção para testes.
  */
 constructor({dir,saved={},persist=async()=>{},fetchImpl=fetch,hardware=detectHardware}={}){
  this.dir=dir;this.persist=persist;this.fetchImpl=fetchImpl;this.detect=hardware;
  this.settings=cleanAISettings(saved.settings);
  this.custom=Array.isArray(saved.custom)?saved.custom.filter(m=>m&&typeof m.id==='string'&&typeof m.path==='string'&&path.isAbsolute(m.path)).slice(0,20):[];
  this.benchmarks=saved.benchmarks&&typeof saved.benchmarks==='object'?saved.benchmarks:{};
  this.runtimeInfo=saved.runtime&&typeof saved.runtime.binary==='string'&&path.isAbsolute(saved.runtime.binary)?saved.runtime:null;
  this.runtime=new Runtime(path.join(dir||'.','runtime'));
  this.downloads=new Downloads();
  this.pool=new LlamaPool();this.pool.idleMs=this.settings.idleMinutes*60000;
  this.jobs=new Map(); // benchmark em andamento por modelo
  this.hw=null;
 }
 state(){return {settings:this.settings,custom:this.custom,benchmarks:this.benchmarks,runtime:this.runtimeInfo||undefined};}
 modelsDir(){return path.join(this.dir,'models');}
 modelPath(m){return m.provider==='custom'?m.path:path.join(this.modelsDir(),m.file);}
 catalog(){return [...MODELS,...this.custom.map(c=>({...c,provider:'custom',status:'custom'}))];}
 find(id){return modelById(id)||(this.custom.find(c=>c.id===id)?{...this.custom.find(c=>c.id===id),provider:'custom',status:'custom'}:null);}
 async installed(m){if(m.provider==='none')return true;if(m.provider==='llama'||m.provider==='custom')return exists(this.modelPath(m));return false;}
 // Há um modelo de IA ativo pronto para usar (instalado, com runtime)? Não carrega nada.
 async ready(){const m=this.find(this.settings.model);if(!m||m.provider==='none'||m.status==='unavailable')return false;return !!this.runtimeInfo&&await exists(this.runtimeInfo.binary)&&await this.installed(m);}
 async hardware(refresh=false){this.hw=await this.detect({refresh});return this.hw;}

 async view(){
  const hw=this.hw||await this.hardware().catch(()=>null);
  const downloads=this.downloads.views();
  const runtimeOk=!!this.runtimeInfo&&await exists(this.runtimeInfo.binary);
  const models=[];
  for(const m of this.catalog()){
   const installed=await this.installed(m);
   const need=m.memory||0;
   const compat=!hw||m.provider==='none'?'ok':need>hw.memory.total*.7?'insufficient':need>hw.memory.free&&!hw.gpus.some(g=>(g.freeVram||0)>need)?'tight':'ok';
   models.push({id:m.id,name:m.name,provider:m.provider,params:m.params,format:m.format,quant:m.quant,size:m.size,memory:m.memory,context:m.context,capabilities:m.capabilities,license:m.license,licenseUrl:m.licenseUrl||null,
    status:m.status,unavailable:m.unavailable||null,source:m.source||null,description:m.description||null,path:m.provider==='custom'?m.path:null,architecture:m.architecture||null,compatibility:m.compatibility||null,
    installed,download:downloads[m.id]||null,hardware:compat,benchmark:this.benchmarks[m.id]||null,active:this.settings.model===m.id});
  }
  const variants=variantsFor();
  return {
   hardware:hw,settings:this.settings,models,
   active:this.settings.model,
   recommendation:hw?recommendModel(hw,this.benchmarks):null,
   runtime:{tag:RUNTIME_TAG,installed:runtimeOk,info:runtimeOk?this.runtimeInfo:null,variants:variants.map(v=>({id:v.id,accel:v.accel,size:v.size})),recommended:hw?recommendVariant(hw,variants):null,download:downloads[RUNTIME_KEY]||null,supported:variants.length>0},
   loaded:(()=>{const p=this.pool.view();if(!p.loaded)return null;const m=this.catalog().find(x=>(x.provider==='llama'||x.provider==='custom')&&this.modelPath(x)===p.model);return {model:m?.id||path.basename(p.model),pid:p.pid??null,loadMs:p.loadMs};})(),
   benchmarking:[...this.jobs.keys()],
  };
 }

 async setSettings(input){
  // O modelo ativo só muda por select(), que confere se ele está instalado e roda no Briar.
  const next={...cleanAISettings(input,this.settings),model:this.settings.model};
  const reload=['backend','threads','gpuLayers','context'].some(k=>next[k]!==this.settings[k]);
  this.settings=next;this.pool.idleMs=next.idleMinutes*60000;this.pool.arm();
  if(reload)this.pool.unload();
  await this.persist();
  return this.view();
 }
 async select(id){
  const m=this.find(id);if(!m)throw new GitError('Modelo desconhecido.');
  if(m.status==='unavailable')throw new GitError('Esse modelo ainda não roda no GitBriar.');
  if(!await this.installed(m))throw new GitError('Baixe o modelo antes de selecionar.');
  if(this.settings.model!==id)this.pool.unload();
  this.settings={...this.settings,model:id};await this.persist();
  return this.view();
 }

 // ---- Runtime ----
 async installRuntime(variantId){
  const variant=variantsFor().find(v=>v.id===variantId);
  if(!variant)throw new GitError('Essa variante do runtime não existe para este sistema.');
  if(this.downloads.get(RUNTIME_KEY)&&['queued','downloading','verifying'].includes(this.downloads.get(RUNTIME_KEY).state))return this.view();
  const dir=path.join(this.dir,'runtime');await mkdir(dir,{recursive:true});
  // Um download lógico para a interface; os arquivos (1 ou 2) vêm em sequência.
  const files=variant.files;const total=variant.size;let base=0;
  const self=this;
  const wrapper={state:'downloading',received:0,error:null,speed:0,cancelled:false,current:null,
   view(){const cur=this.current?.view();return {state:this.state,received:base+(cur?.received||0),total,speed:cur?.speed||0,error:this.error};},
   cancel(){this.cancelled=true;this.current?.cancel();if(['downloading','verifying','installing'].includes(this.state))this.state='cancelled';}};
  this.downloads.map.set(RUNTIME_KEY,wrapper);
  (async()=>{
   const archives=[];
   try{
    for(const f of files){
     const dest=path.join(dir,f.name);
     const d=new Download({url:f.url,dest,size:f.size,sha256:f.sha256,fetchImpl:this.fetchImpl});
     wrapper.current=d;await d.promise;
     if(wrapper.cancelled)return;
     if(d.state!=='done')throw Object.assign(new Error(d.error||'download'),{code:d.error||'download'});
     base+=f.size;wrapper.current=null;archives.push(dest);
    }
    wrapper.state='installing';
    const info=await self.runtime.install(variant,archives);
    self.pool.unload();
    self.runtimeInfo={binary:info.binary,variant:variant.id,tag:info.tag,version:info.version,devices:info.devices,flags:info.flags,custom:false,installedAt:new Date().toISOString()};
    await self.persist();
    wrapper.state='done';
   }catch(e){if(!wrapper.cancelled){wrapper.state='error';wrapper.error=e.code||e.message;}}
  })();
  return this.view();
 }
 cancelRuntime(){this.downloads.get(RUNTIME_KEY)?.cancel();return this.view();}
 async removeRuntime(){
  this.pool.unload();
  if(this.runtimeInfo&&!this.runtimeInfo.custom){const rel=path.relative(path.join(this.dir,'runtime'),this.runtimeInfo.binary).split(path.sep)[0];await this.runtime.remove(rel);}
  this.runtimeInfo=null;this.downloads.clear(RUNTIME_KEY);await this.persist();return this.view();
 }
 async useCustomRuntime(binary){
  if(typeof binary!=='string'||!path.isAbsolute(binary)||binary.includes('\0'))throw new GitError('Informe o caminho completo do llama-server.');
  if(!/llama-server(\.exe)?$/i.test(path.basename(binary)))throw new GitError('Escolha o executável llama-server.');
  const probe=await probeBinary(binary);
  if(!probe.ok)throw new GitError('Esse llama-server não pôde ser executado.');
  this.pool.unload();
  this.runtimeInfo={binary,variant:'custom',tag:null,version:probe.version,devices:probe.devices,flags:probe.flags,custom:true,installedAt:new Date().toISOString()};
  await this.persist();return this.view();
 }

 // ---- Modelos ----
 async download(id){
  const m=modelById(id);
  if(!m||m.provider!=='llama')throw new GitError('Esse modelo não pode ser baixado pelo GitBriar.');
  if(await this.installed(m))return this.view();
  this.downloads.start(m.id,{url:m.url,dest:this.modelPath(m),size:m.size,sha256:m.sha256,fetchImpl:this.fetchImpl});
  return this.view();
 }
 cancelDownload(id){this.downloads.cancel(id);return this.view();}
 async remove(id){
  const m=this.find(id);if(!m)throw new GitError('Modelo desconhecido.');
  if(m.provider==='none')throw new GitError('O modo determinístico não pode ser removido.');
  if(this.settings.model===id){this.settings={...this.settings,model:'deterministic'};}
  this.pool.unload();
  if(m.provider==='llama'){await rm(this.modelPath(m),{force:true});await rm(this.modelPath(m)+'.part',{force:true});this.downloads.clear(id);}
  else this.custom=this.custom.filter(c=>c.id!==id); // importado: só sai da lista, o arquivo é da pessoa
  delete this.benchmarks[id];
  await this.persist();return this.view();
 }
 async importModel(file,name){
  if(typeof file!=='string'||!path.isAbsolute(file)||file.includes('\0'))throw new GitError('Informe o caminho completo do arquivo .gguf.');
  if(!/\.gguf$/i.test(file))throw new GitError('O arquivo precisa ser .gguf.');
  let info;
  try{info=await readGguf(file);}catch(e){throw new GitError(e.code==='not-gguf'?'Esse arquivo não é um modelo GGUF válido.':e.code==='gguf-version'?'Versão de GGUF não suportada.':'Não deu para ler esse arquivo.');}
  const compat=ggufCompatibility(info);
  if(!compat.ok)throw new GitError('Esse modelo não gera texto em chat (arquitetura {arch}).',400,{arch:info.architecture||'?'});
  const id='custom:'+createHash('sha256').update(file).digest('hex').slice(0,10);
  const entry={id,name:(typeof name==='string'&&name.trim()?name.trim():info.name||path.basename(file,'.gguf')).slice(0,80),path:file,params:info.sizeLabel,format:'GGUF',quant:info.fileType,size:info.size,
   memory:memoryEstimate({fileSize:info.size,...info},this.settings.context),context:info.contextLength,architecture:info.architecture,compatibility:compat.level,license:info.license||null,
   capabilities:['messages','classification',...(info.size>900*1024*1024?['grouping']:[])],importedAt:new Date().toISOString()};
  this.custom=[...this.custom.filter(c=>c.id!==id),entry];
  await this.persist();return this.view();
 }

 // ---- Execução ----
 /** Sessão de modelo para o Smart Commit, ou null quando o modo é determinístico. Lança se indisponível. */
 async open(id=this.settings.model,{signal}={}){
  const m=this.find(id);
  if(!m||m.provider==='none')return null;
  if(m.status==='unavailable')throw Object.assign(new Error('model unavailable'),{code:'model-unavailable'});
  if(!this.runtimeInfo||!await exists(this.runtimeInfo.binary))throw Object.assign(new Error('runtime missing'),{code:'runtime-missing'});
  if(!await this.installed(m))throw Object.assign(new Error('model missing'),{code:'model-missing'});
  const hw=this.hw||await this.hardware();
  const s=this.settings;
  const threads=s.threads||Math.max(1,Math.min(hw.cpu.cores||4,8));
  const context=Math.min(s.context,m.context||s.context);
  const {server,reused}=await this.pool.acquire({binary:this.runtimeInfo.binary,flags:new Set(this.runtimeInfo.flags||[]),model:this.modelPath(m),context,threads,gpuLayers:s.gpuLayers,backend:s.backend},{signal});
  let released=false;
  return {model:{id:m.id,name:m.name},capabilities:m.capabilities,loadMs:reused?0:server.loadMs,reused,server,
   chat:opts=>server.chat(opts),
   release:()=>{if(!released){released=true;this.pool.release();}}};
 }
 async benchmark(id,{signal,lang}={}){
  if(this.jobs.has(id))throw new GitError('Já existe um benchmark em andamento para esse modelo.',409);
  const m=this.find(id);if(!m||m.provider==='none')throw new GitError('Escolha um modelo de IA para o benchmark.');
  this.jobs.set(id,true);
  try{
   this.pool.unload(); // carregamento a frio, para medir de verdade
   const session=await this.open(id,{signal});
   try{
    const r=await runBenchmark(session,{...this.settings,context:Math.min(this.settings.context,4096)},{signal,lang});
    const mem=session.server.child?await processMemory(session.server.child.pid):{rss:null,peak:null};
    const result={...r,loadMs:session.loadMs,memory:mem.peak||mem.rss,model:m.id,backend:this.settings.backend,runtime:this.runtimeInfo?.version||null,devices:(this.runtimeInfo?.devices||[]).map(d=>d.name),date:new Date().toISOString()};
    this.benchmarks[id]=result;await this.persist();
    return result;
   }finally{session.release();if(this.settings.model!==id)this.pool.unload();}
  }finally{this.jobs.delete(id);}
 }
 dispose(){this.pool.unload();this.downloads.cancelAll();}
}
export {AI_DEFAULTS};
export const newId=()=>randomBytes(4).toString('hex');
