import {useEffect,useState} from 'react';

// Endereço de imagem → carregou ou não. Compartilhado entre as abas: cada foto é testada uma vez.
const known=new Map<string,boolean>(),pending=new Map<string,Promise<boolean>>();
function probe(url:string){
  const k=known.get(url);if(k!==undefined)return Promise.resolve(k);
  let p=pending.get(url);
  if(!p){
    p=new Promise<boolean>(resolve=>{const img=new Image();img.onload=()=>resolve(true);img.onerror=()=>resolve(false);img.src=url;})
      .then(ok=>{known.set(url,ok);pending.delete(url);return ok;});
    pending.set(url,p);
  }
  return p;
}

// Foto e página de perfil (GitHub ou Gravatar) de onde ela vem.
export type Avatar={img:string;profile:string|null};
// Fotos dos autores: e-mail → a primeira foto que carregou. Para cada e-mail o servidor manda as opções em
// ordem de preferência; quem não tem nenhuma que carregue fica com as iniciais. Vazio com "Iniciais".
// key: muda quando entram autores novos no histórico.
export function useAvatars(enabled:boolean,load:()=>Promise<{avatars:Record<string,Avatar[]>}>,key:string){
  const [photos,setPhotos]=useState<ReadonlyMap<string,Avatar>>(new Map());
  useEffect(()=>{
    if(!enabled){setPhotos(new Map());return;}
    let alive=true;
    load().then(({avatars})=>{for(const [email,list] of Object.entries(avatars))void (async()=>{
      for(const a of list)if(await probe(a.img)){if(alive)setPhotos(m=>m.get(email)?.img===a.img?m:new Map(m).set(email,a));return;}
    })();}).catch(()=>{});
    return()=>{alive=false;};
  },[enabled,key]);
  return photos;
}
