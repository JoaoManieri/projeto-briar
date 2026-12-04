// Fotos dos autores dos commits, só quando a opção "Foto" está ligada nas configurações.
// Para cada e-mail, uma lista de {img, profile} em ordem de preferência: a foto e a página de perfil de
// onde ela vem. A interface tenta as fotos uma por uma e, se nenhuma carregar, mantém as iniciais:
//  1. e-mail noreply do GitHub (123+login@users.noreply.github.com): a foto dessa conta;
//  2. repositório no GitHub com a conta conectada no Briar: a conta ligada ao commit (GraphQL);
//  3. Gravatar, pelo hash SHA-256 do e-mail (d=404: quem não tem foto lá fica com as iniciais).
import {createHash} from 'node:crypto';
import {githubCommitAvatars} from './github.mjs';

export function githubRepoOf(url){
 const m=/github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/*$/i.exec(String(url||'').trim());
 return m?{owner:m[1],name:m[2]}:null;
}
const LOGIN='[a-z\\d](?:[a-z\\d-]{0,38})';
export function noreplyAvatar(email){
 let m=new RegExp(`^(\\d+)\\+(${LOGIN})@users\\.noreply\\.github\\.com$`,'i').exec(email);
 if(m)return {img:`https://avatars.githubusercontent.com/u/${m[1]}?s=80&v=4`,profile:`https://github.com/${m[2]}`};
 m=new RegExp(`^(${LOGIN})@users\\.noreply\\.github\\.com$`,'i').exec(email);
 return m?{img:`https://github.com/${m[1]}.png?size=80`,profile:`https://github.com/${m[1]}`}:null;
}
// gravatar.com/<hash> leva ao perfil público (404 para quem não tem; a interface só mostra o link se a foto carregou).
export function gravatar(email){const h=createHash('sha256').update(email.trim().toLowerCase()).digest('hex');return {img:`https://gravatar.com/avatar/${h}?s=80&d=404`,profile:`https://gravatar.com/${h}`};}

const HOUR=3600000;
export class Avatars{
 // token: async ()=>token|null (a conta do GitHub conectada no Briar).
 constructor(token){this.token=token;this.cache=new Map();}
 // { e-mail em minúsculas: [{img, profile}, …] } para os autores dos últimos 300 commits do repositório.
 async forRepo(repo){
  const raw=await repo.git(['log','--exclude=refs/stash','--all','-n','300','--format=%ae%x00%H']);
  const shas=new Map();
  for(const line of raw.split('\n')){const [email,sha]=line.split('\0');if(!email||!sha)continue;const k=email.trim().toLowerCase(),list=shas.get(k)||[];if(list.length<3)list.push(sha.trim());shas.set(k,list);}
  const gh=githubRepoOf(await remoteUrl(repo));
  const out={},ask=[];
  for(const [email,list] of shas){
   const direct=noreplyAvatar(email);
   if(direct){out[email]=[direct];continue;}
   const hit=gh&&this.cache.get(`${gh.owner}/${gh.name}\0${email}`);
   if(hit&&Date.now()-hit.at<HOUR){out[email]=hit.urls;continue;}
   if(gh)ask.push([email,list]);else out[email]=[gravatar(email)];
  }
  if(ask.length){
   const token=await this.token().catch(()=>null);
   let found=null;
   if(token){try{found=await githubCommitAvatars(token,gh.owner,gh.name,ask.flatMap(([,l])=>l));}catch{}}
   for(const [email,list] of ask){
    const hit=found&&list.map(s=>found.get(s)).find(Boolean);
    out[email]=hit?[hit,gravatar(email)]:[gravatar(email)];
    if(found)this.cache.set(`${gh.owner}/${gh.name}\0${email}`,{urls:out[email],at:Date.now()});
   }
  }
  return out;
 }
}
// Endereço do remoto de onde vem o repositório: origin, senão o primeiro.
async function remoteUrl(repo){
 const remotes=(await repo.git(['remote'])).split('\n').map(r=>r.trim()).filter(r=>r&&!r.startsWith('-'));
 const r=remotes.includes('origin')?'origin':remotes[0];
 return r?(await repo.git(['config','--get',`remote.${r}.url`],{allow:[0,1]})).trim():'';
}
