// Local AI · Hardware Detector. Só lê informações locais (sem rede): processador, núcleos, memória, GPU,
// VRAM e quais acelerações o sistema parece suportar. O que não der para descobrir fica null.
import os from 'node:os';
import {execFile} from 'node:child_process';
import {readFile,readdir,access} from 'node:fs/promises';
import path from 'node:path';

const run=(cmd,args,timeout=4000)=>new Promise(resolve=>{execFile(cmd,args,{timeout,windowsHide:true,encoding:'utf8',maxBuffer:4*1024*1024},(e,stdout)=>resolve(e?null:stdout));});
const exists=p=>access(p).then(()=>true,()=>false);
const MiB=1024*1024;

async function physicalCores(){
 const threads=os.cpus().length||1;
 try{
  if(process.platform==='linux'){
   const info=await readFile('/proc/cpuinfo','utf8');const set=new Set();let phys='0';
   for(const line of info.split('\n')){const m=/^(physical id|core id)\s*:\s*(\d+)/.exec(line);if(!m)continue;if(m[1]==='physical id')phys=m[2];else set.add(phys+':'+m[2]);}
   if(set.size)return set.size;
  }
  if(process.platform==='darwin'){const v=Number((await run('sysctl',['-n','hw.physicalcpu']))?.trim());if(v)return v;}
  if(process.platform==='win32'){const v=Number((await run('powershell.exe',['-NoProfile','-Command','(Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum']))?.trim());if(v)return v;}
 }catch{}
 return Math.max(1,Math.round(threads/2));
}

async function nvidia(){
 const out=await run('nvidia-smi',['--query-gpu=name,memory.total,memory.free,driver_version','--format=csv,noheader,nounits']);
 if(!out)return [];
 return out.trim().split('\n').filter(Boolean).map(l=>{const [name,total,free,driver]=l.split(',').map(s=>s.trim());return {name,vendor:'nvidia',vram:Number(total)*MiB||null,freeVram:Number(free)*MiB||null,driver:driver||null};});
}
async function linuxGpus(){
 const out=[];
 try{
  for(const card of (await readdir('/sys/class/drm')).filter(n=>/^card\d+$/.test(n))){
   const dev=`/sys/class/drm/${card}/device`;
   const vendor=(await readFile(`${dev}/vendor`,'utf8').catch(()=>'')).trim();
   const v={'0x10de':'nvidia','0x1002':'amd','0x8086':'intel'}[vendor]||null;if(!v)continue;
   const total=Number((await readFile(`${dev}/mem_info_vram_total`,'utf8').catch(()=>'')).trim())||null;
   const used=Number((await readFile(`${dev}/mem_info_vram_used`,'utf8').catch(()=>'')).trim())||null;
   out.push({name:null,vendor:v,vram:total,freeVram:total&&used!=null?total-used:null,driver:null});
  }
 }catch{}
 if(out.some(g=>!g.name)){
  const lspci=await run('lspci',['-mm']);
  if(lspci){const names=lspci.split('\n').filter(l=>/VGA|3D|Display/.test(l)).map(l=>[...l.matchAll(/"([^"]*)"/g)].map(m=>m[1]));
   for(const g of out.filter(g=>!g.name)){const hit=names.find(n=>(n[1]||'').toLowerCase().includes(g.vendor==='amd'?'amd':g.vendor));if(hit)g.name=`${hit[1].replace(/ Corporation| \[AMD\/ATI\]|, Inc\./g,'')} ${hit[2]}`.trim();}}
 }
 return out;
}
async function windowsGpus(){
 const out=await run('powershell.exe',['-NoProfile','-Command','Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress'],8000);
 if(!out)return [];
 try{const list=[].concat(JSON.parse(out));return list.map(g=>({name:g.Name,vendor:/nvidia/i.test(g.Name)?'nvidia':/amd|radeon/i.test(g.Name)?'amd':/intel/i.test(g.Name)?'intel':null,vram:g.AdapterRAM>0?g.AdapterRAM:null,freeVram:null,driver:g.DriverVersion||null}));}catch{return [];}
}
async function macGpus(){
 const out=await run('system_profiler',['SPDisplaysDataType','-json'],8000);
 if(!out)return [];
 try{return (JSON.parse(out).SPDisplaysDataType||[]).map(g=>{const vram=/(\d+)\s*(GB|MB)/i.exec(g.spdisplays_vram||g['spdisplays_vram_shared']||'');return {name:g.sppci_model||g._name,vendor:/apple/i.test(g.sppci_model||'')?'apple':/amd|radeon/i.test(g.sppci_model||'')?'amd':/intel/i.test(g.sppci_model||'')?'intel':null,vram:vram?Number(vram[1])*(vram[2].toUpperCase()==='GB'?1024:1)*MiB:null,freeVram:null,driver:null,unified:/apple/i.test(g.sppci_model||'')};});}catch{return [];}
}
async function vulkanAvailable(){
 if(process.platform==='win32')return exists(path.join(process.env.SystemRoot||'C:\\Windows','System32','vulkan-1.dll'));
 if(process.platform==='linux'){
  for(const dir of ['/usr/lib/x86_64-linux-gnu','/usr/lib/aarch64-linux-gnu','/usr/lib64','/usr/lib','/lib/x86_64-linux-gnu'])if(await exists(path.join(dir,'libvulkan.so.1')))return true;
  const ld=await run('ldconfig',['-p']);return !!ld&&/libvulkan\.so\.1/.test(ld);
 }
 return false;
}

let cached=null;
/** Hardware da máquina. refresh=true ignora o cache. */
export async function detectHardware({refresh=false}={}){
 if(cached&&!refresh)return {...cached,memory:{total:os.totalmem(),free:os.freemem()}};
 const cpus=os.cpus();
 const [cores,nv,vulkan]=await Promise.all([physicalCores(),nvidia(),vulkanAvailable()]);
 let gpus=nv;
 if(process.platform==='linux'){const other=(await linuxGpus()).filter(g=>!(g.vendor==='nvidia'&&nv.length));gpus=[...nv,...other];}
 else if(process.platform==='win32'&&!nv.length)gpus=await windowsGpus();
 else if(process.platform==='win32')gpus=[...nv,...(await windowsGpus()).filter(g=>g.vendor!=='nvidia')];
 else if(process.platform==='darwin')gpus=await macGpus();
 const metal=process.platform==='darwin'&&process.arch==='arm64';
 cached={
  cpu:{model:(cpus[0]?.model||'').replace(/\s+/g,' ').replace(/\s*\d+-Core Processor\s*$/i,'').trim()||null,cores,threads:cpus.length||1,arch:process.arch,speed:cpus[0]?.speed||null},
  memory:{total:os.totalmem(),free:os.freemem()},
  gpus,platform:process.platform,os:`${os.type()} ${os.release()}`,
  backends:{cpu:true,cuda:nv.length>0,vulkan:vulkan&&gpus.some(g=>g.vendor&&g.vendor!=='apple'),metal},
  detectedAt:new Date().toISOString(),
 };
 return cached;
}

/** Modelo indicado para a máquina (sem baixar nem selecionar nada). benchmarks: resultados salvos. */
export function recommendModel(hw,benchmarks={}){
 const ram=hw.memory.total/1024**3,threads=hw.cpu.threads;
 const vram=Math.max(0,...hw.gpus.map(g=>g.vram||0))/1024**3;
 const fast=hw.backends.metal||(vram>=3&&(hw.backends.vulkan||hw.backends.cuda));
 const b15=benchmarks['qwen2.5-coder-1.5b'],b05=benchmarks['qwen2.5-coder-0.5b'];
 // Benchmark manda quando existe: velocidade aceitável E respostas válidas.
 if(b15?.ok&&b15.tokensPerSecond>=12&&b15.validity>=.75)return {id:'qwen2.5-coder-1.5b',reason:'benchmark'};
 if(b05?.ok&&b05.tokensPerSecond>=10&&b05.validity>=.75&&!(b15?.ok))return {id:'qwen2.5-coder-0.5b',reason:'benchmark'};
 if((fast&&ram>=6)||(ram>=12&&threads>=8))return {id:'qwen2.5-coder-1.5b',reason:fast?'gpu':'cpu-strong'};
 if(ram>=4&&threads>=4)return {id:'qwen2.5-coder-0.5b',reason:'cpu-modest'};
 return {id:'deterministic',reason:'low-memory'};
}
/** Variante do llama.cpp indicada: GPU quando há Vulkan/Metal, senão CPU. */
export function recommendVariant(hw,variants){
 if(!variants.length)return null;
 if(hw.backends.metal){const m=variants.find(v=>v.accel==='metal');if(m)return m.id;}
 if(hw.backends.vulkan){const v=variants.find(v=>v.accel==='vulkan');if(v)return v.id;}
 return variants.find(v=>v.accel==='cpu')?.id||variants[0].id;
}
