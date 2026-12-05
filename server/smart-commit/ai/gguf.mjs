// Local AI · leitura dos metadados de um arquivo GGUF (para validar modelos importados).
// Lê só o cabeçalho e os pares chave/valor; arrays grandes (vocabulário) são pulados.
import {open} from 'node:fs/promises';

// Arquiteturas de texto que o llama-server carrega para chat. Outras ficam como "não testadas".
export const KNOWN_ARCHS=new Set(['llama','qwen2','qwen2moe','qwen3','qwen3moe','phi2','phi3','gemma','gemma2','gemma3','starcoder','starcoder2','deepseek','deepseek2','granite','granitemoe','olmo','olmo2','stablelm','mistral3','command-r','cohere2','exaone','internlm2','minicpm','smollm3','falcon','gpt2','gptneox','bloom','mpt','chatglm','glm4','codeshell','orion','plamo','baichuan','xverse','nemotron']);
// Arquiteturas que não servem para gerar texto em chat (embeddings, encoder-decoder).
export const UNSUPPORTED_ARCHS=new Set(['bert','nomic-bert','jina-bert-v2','t5','t5encoder','clip','wavtokenizer-dec']);
const FILE_TYPES={0:'F32',1:'F16',2:'Q4_0',3:'Q4_1',7:'Q8_0',8:'Q5_0',9:'Q5_1',10:'Q2_K',11:'Q3_K_S',12:'Q3_K_M',13:'Q3_K_L',14:'Q4_K_S',15:'Q4_K_M',16:'Q5_K_S',17:'Q5_K_M',18:'Q6_K',19:'IQ2_XXS',20:'IQ2_XS',23:'IQ3_XXS',26:'IQ3_S',27:'IQ3_M',28:'IQ2_S',29:'IQ2_M',30:'IQ4_XS',31:'IQ1_M',32:'BF16',36:'TQ1_0',37:'TQ2_0'};

class Reader{
 constructor(fh,size){this.fh=fh;this.size=size;this.buf=Buffer.alloc(0);this.start=0;this.pos=0;}
 async need(n){
  if(this.pos+n<=this.start+this.buf.length)return;
  if(this.pos+n>this.size)throw new Error('gguf: truncated');
  const len=Math.max(n,4*1024*1024);const b=Buffer.alloc(Math.min(len,this.size-this.pos));
  await this.fh.read(b,0,b.length,this.pos);this.buf=b;this.start=this.pos;
 }
 async bytes(n){await this.need(n);const o=this.pos-this.start;this.pos+=n;return this.buf.subarray(o,o+n);}
 async skip(n){if(n<0||this.pos+n>this.size)throw new Error('gguf: truncated');this.pos+=n;}
 async u32(){return (await this.bytes(4)).readUInt32LE(0);}
 async u64(){return Number((await this.bytes(8)).readBigUInt64LE(0));}
 async str(){const n=await this.u64();if(n>16*1024*1024)throw new Error('gguf: string too long');return (await this.bytes(n)).toString('utf8');}
}
const SIZES={0:1,1:1,2:2,3:2,4:4,5:4,6:4,7:1,10:8,11:8,12:8};
async function value(r,type,keep){
 if(type in SIZES){
  const b=await r.bytes(SIZES[type]);
  switch(type){case 0:return b.readUInt8(0);case 1:return b.readInt8(0);case 2:return b.readUInt16LE(0);case 3:return b.readInt16LE(0);case 4:return b.readUInt32LE(0);case 5:return b.readInt32LE(0);case 6:return b.readFloatLE(0);case 7:return b[0]!==0;case 10:return Number(b.readBigUInt64LE(0));case 11:return Number(b.readBigInt64LE(0));case 12:return b.readDoubleLE(0);}
 }
 if(type===8)return keep?r.str():r.skip(await r.u64());
 if(type===9){
  const t=await r.u32(),n=await r.u64();
  if(t in SIZES){await r.skip(SIZES[t]*n);return {array:n};}
  for(let i=0;i<n;i++)await value(r,t,false);
  return {array:n};
 }
 throw new Error(`gguf: unknown type ${type}`);
}

/** Metadados úteis de um GGUF: {version, architecture, name, sizeLabel, fileType, contextLength, chatTemplate, tensors}. */
export async function readGguf(file){
 const fh=await open(file,'r');
 try{
  const {size}=await fh.stat();
  const r=new Reader(fh,size);
  if((await r.bytes(4)).toString('latin1')!=='GGUF')throw Object.assign(new Error('not a GGUF file'),{code:'not-gguf'});
  const version=await r.u32();
  if(version<2||version>3)throw Object.assign(new Error(`unsupported GGUF version ${version}`),{code:'gguf-version'});
  const tensors=await r.u64(),count=await r.u64();
  if(count>100000)throw new Error('gguf: too many keys');
  const meta={};
  for(let i=0;i<count;i++){
   const key=await r.str(),type=await r.u32();
   const keep=/^(general\.|[\w.-]+\.(context_length|block_count|embedding_length|attention\.head_count(_kv)?)$|tokenizer\.chat_template$|tokenizer\.ggml\.model$)/.test(key);
   const v=await value(r,type,keep);
   if(keep)meta[key]=key==='tokenizer.chat_template'?!!v:v;
  }
  const arch=meta['general.architecture']||null;
  return {version,size,tensors,architecture:arch,name:meta['general.name']||null,sizeLabel:meta['general.size_label']||null,license:meta['general.license']||null,
   fileType:FILE_TYPES[meta['general.file_type']]??(meta['general.file_type']!=null?String(meta['general.file_type']):null),
   contextLength:arch?meta[`${arch}.context_length`]||null:null,blocks:arch?meta[`${arch}.block_count`]||null:null,
   embedding:arch?meta[`${arch}.embedding_length`]||null:null,headsKv:arch?meta[`${arch}.attention.head_count_kv`]||null:null,heads:arch?meta[`${arch}.attention.head_count`]||null:null,
   chatTemplate:!!meta['tokenizer.chat_template'],tokenizer:meta['tokenizer.ggml.model']||null};
 }finally{await fh.close();}
}
/** Compatibilidade de um GGUF lido: {ok, level:'ok'|'untested'|'unsupported', reason}. */
export function ggufCompatibility(info){
 if(!info?.architecture)return {ok:false,level:'unsupported',reason:'no-architecture'};
 if(UNSUPPORTED_ARCHS.has(info.architecture))return {ok:false,level:'unsupported',reason:'architecture'};
 if(!info.chatTemplate)return {ok:true,level:'untested',reason:'no-chat-template'};
 if(!KNOWN_ARCHS.has(info.architecture))return {ok:true,level:'untested',reason:'unknown-architecture'};
 return {ok:true,level:'ok',reason:null};
}
/** Estimativa de memória (bytes) para rodar: arquivo + KV cache f16 + buffers de computação. */
export function memoryEstimate({fileSize,blocks,embedding,heads,headsKv},context=4096){
 const kvDim=blocks&&embedding&&heads?embedding/heads*(headsKv||heads):null;
 const kv=kvDim?2*blocks*kvDim*context*2:fileSize*.1;
 return Math.round(fileSize+kv+Math.min(512*1024*1024,fileSize*.25+96*1024*1024));
}
