// Local AI · extração de .tar.gz e .zip sem dependências (runtime do llama.cpp).
// Recusa caminhos absolutos, "..", e links simbólicos que apontem para fora da pasta de destino.
import {createReadStream} from 'node:fs';
import {open,mkdir,writeFile,symlink,chmod} from 'node:fs/promises';
import path from 'node:path';
import {createGunzip,inflateRawSync} from 'node:zlib';

function safeTarget(dest,name){
 const clean=name.replace(/\\/g,'/').replace(/^\.\/+/,'');
 if(!clean||clean.startsWith('/')||/^[A-Za-z]:/.test(clean)||clean.split('/').includes('..'))throw new Error(`unsafe archive path: ${name}`);
 const out=path.resolve(dest,clean);
 if(out!==dest&&!out.startsWith(dest+path.sep))throw new Error(`unsafe archive path: ${name}`);
 return out;
}
function safeLink(dest,file,target){
 if(path.isAbsolute(target))throw new Error(`unsafe link: ${target}`);
 const out=path.resolve(path.dirname(file),target);
 if(!out.startsWith(dest+path.sep))throw new Error(`unsafe link: ${target}`);
}

/** Extrai um .tar.gz em dest. Devolve a lista de arquivos extraídos. */
export async function extractTarGz(file,dest){
 dest=path.resolve(dest);await mkdir(dest,{recursive:true});
 const chunks=[];
 await new Promise((resolve,reject)=>{createReadStream(file).on('error',reject).pipe(createGunzip()).on('error',reject).on('data',c=>chunks.push(c)).on('end',resolve);});
 const buf=Buffer.concat(chunks);const files=[];
 let pos=0,longName=null,pax={};
 const str=(b)=>{const i=b.indexOf(0);return b.subarray(0,i<0?b.length:i).toString('utf8');};
 const num=(b)=>{const s=str(b).trim();return s?parseInt(s,8):0;};
 while(pos+512<=buf.length){
  const h=buf.subarray(pos,pos+512);
  if(h.every(x=>x===0))break;
  const size=num(h.subarray(124,136)),type=String.fromCharCode(h[156]||48);
  const prefix=str(h.subarray(345,500)),base=str(h.subarray(0,100));
  let name=pax.path||longName||(prefix?prefix+'/'+base:base);
  const linkName=pax.linkpath||str(h.subarray(157,257));
  const mode=num(h.subarray(100,108));
  const data=buf.subarray(pos+512,pos+512+size);
  pos+=512+Math.ceil(size/512)*512;
  if(type==='L'){longName=str(data);continue;}
  if(type==='x'){pax={};for(const rec of data.toString('utf8').split('\n')){const m=/^\d+ ([^=]+)=(.*)$/.exec(rec);if(m)pax[m[1]]=m[2];}continue;}
  if(type==='g'){continue;}
  longName=null;pax={};
  const target=safeTarget(dest,name);
  if(type==='5'){await mkdir(target,{recursive:true});continue;}
  await mkdir(path.dirname(target),{recursive:true});
  if(type==='2'){safeLink(dest,target,linkName);try{await symlink(linkName,target);}catch(e){if(e.code!=='EEXIST')throw e;}files.push(target);continue;}
  if(type==='0'||type==='\0'||type==='7'){await writeFile(target,data);if(process.platform!=='win32')await chmod(target,mode&0o777||0o644);files.push(target);}
 }
 return files;
}

/** Extrai um .zip em dest (stored e deflate). Lê entrada por entrada, sem carregar o arquivo todo. */
export async function extractZip(file,dest){
 dest=path.resolve(dest);await mkdir(dest,{recursive:true});
 const fh=await open(file,'r');const files=[];
 try{
  const {size}=await fh.stat();
  const tailLen=Math.min(size,65557);const tail=Buffer.alloc(tailLen);
  await fh.read(tail,0,tailLen,size-tailLen);
  let eocd=-1;for(let i=tailLen-22;i>=0;i--)if(tail.readUInt32LE(i)===0x06054b50){eocd=i;break;}
  if(eocd<0)throw new Error('zip: end of central directory not found');
  let count=tail.readUInt16LE(eocd+10),cdSize=tail.readUInt32LE(eocd+12),cdOffset=tail.readUInt32LE(eocd+16);
  if(cdOffset===0xffffffff||count===0xffff){
   // ZIP64
   const loc=eocd-20;if(loc<0||tail.readUInt32LE(loc)!==0x07064b50)throw new Error('zip64 locator missing');
   const recOff=Number(tail.readBigUInt64LE(loc+8));const rec=Buffer.alloc(56);await fh.read(rec,0,56,recOff);
   count=Number(rec.readBigUInt64LE(32));cdSize=Number(rec.readBigUInt64LE(40));cdOffset=Number(rec.readBigUInt64LE(48));
  }
  const cd=Buffer.alloc(cdSize);await fh.read(cd,0,cdSize,cdOffset);
  let p=0;
  for(let n=0;n<count;n++){
   if(cd.readUInt32LE(p)!==0x02014b50)throw new Error('zip: bad central header');
   const method=cd.readUInt16LE(p+10);let csize=cd.readUInt32LE(p+20),usize=cd.readUInt32LE(p+24);
   const nameLen=cd.readUInt16LE(p+28),extraLen=cd.readUInt16LE(p+30),commentLen=cd.readUInt16LE(p+32);
   const attrs=cd.readUInt32LE(p+38);let local=cd.readUInt32LE(p+42);
   const name=cd.subarray(p+46,p+46+nameLen).toString('utf8');
   const extra=cd.subarray(p+46+nameLen,p+46+nameLen+extraLen);
   for(let e=0;e+4<=extra.length;){const id=extra.readUInt16LE(e),len=extra.readUInt16LE(e+2);if(id===1){let q=e+4;if(usize===0xffffffff){usize=Number(extra.readBigUInt64LE(q));q+=8;}if(csize===0xffffffff){csize=Number(extra.readBigUInt64LE(q));q+=8;}if(local===0xffffffff){local=Number(extra.readBigUInt64LE(q));}}e+=4+len;}
   p+=46+nameLen+extraLen+commentLen;
   const target=safeTarget(dest,name);
   if(name.endsWith('/')){await mkdir(target,{recursive:true});continue;}
   const lh=Buffer.alloc(30);await fh.read(lh,0,30,local);
   if(lh.readUInt32LE(0)!==0x04034b50)throw new Error('zip: bad local header');
   const start=local+30+lh.readUInt16LE(26)+lh.readUInt16LE(28);
   const raw=Buffer.alloc(csize);await fh.read(raw,0,csize,start);
   const data=method===0?raw:method===8?inflateRawSync(raw):null;
   if(!data)throw new Error(`zip: unsupported method ${method}`);
   if(data.length!==usize)throw new Error('zip: size mismatch');
   await mkdir(path.dirname(target),{recursive:true});
   const unixMode=(attrs>>>16)&0xffff;
   if((unixMode&0o170000)===0o120000){const link=data.toString('utf8');safeLink(dest,target,link);try{await symlink(link,target);}catch(e){if(e.code!=='EEXIST')throw e;}}
   else{await writeFile(target,data);if(process.platform!=='win32'&&unixMode&0o111)await chmod(target,0o755);}
   files.push(target);
  }
 }finally{await fh.close();}
 return files;
}
export const extractArchive=(file,dest)=>/\.zip$/i.test(file)?extractZip(file,dest):extractTarGz(file,dest);
