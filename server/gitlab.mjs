// Conta do GitLab (gitlab.com ou uma instância própria) para listar projetos, clonar com um clique,
// autenticar fetch/pull/push e acompanhar o GitLab CI. Duas formas de conectar, sem o Briar pedir senha:
//  - o login do GitLab CLI (`glab`), quando ele está instalado e logado nesse servidor;
//  - um token de acesso pessoal colado pelo usuário (escopos api ou read_api + read_repository/write_repository).
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {GitError} from './git.mjs';
const exec=promisify(execFile);
const quiet={timeout:10000,windowsHide:true,env:{...process.env,NO_COLOR:'1',GLAB_NO_PROMPT:'1'}};

export const GITLAB_HOST='gitlab.com';
// Servidor do GitLab: só o nome (e a porta), sempre por HTTPS. "https://gitlab.empresa.com/" vira "gitlab.empresa.com".
export function cleanHost(input){
 const h=String(input||'').trim().toLowerCase().replace(/^https:\/\//,'').replace(/\/+$/,'');
 if(!h)return GITLAB_HOST;
 if(!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+(?::\d{1,5})?$/.test(h))throw new GitError('Endereço do GitLab inválido. Use só o nome do servidor, como gitlab.com ou gitlab.suaempresa.com.');
 return h;
}
export const validGitLabToken=t=>typeof t==='string'&&/^[\w.-]{16,255}$/.test(t.trim());

export async function glabToken(host=GITLAB_HOST){try{const {stdout}=await exec('glab',['config','get','token','--host',host],quiet);const t=stdout.trim();return validGitLabToken(t)?t:null;}catch{return null;}}
export async function glabProtocol(host=GITLAB_HOST){try{const {stdout}=await exec('glab',['config','get','git_protocol','--host',host],quiet);const p=stdout.trim();return p==='ssh'||p==='https'?p:null;}catch{return null;}}

// Caminho do projeto (grupo/subgrupo/projeto) num remoto desse servidor; null se o remoto é de outro lugar.
// Aceita https://host/…, git@host:… e ssh://git@host[:porta]/….
export function gitlabRemote(url,host=GITLAB_HOST){
 const u=String(url||'').trim(),name=host.replace(/:\d+$/,'').replace(/\./g,'\\.');
 const m=new RegExp(`^(?:https://${host.replace(/\./g,'\\.')}/|git@${name}:|ssh://git@${name}(?::\\d+)?/)((?:[\\w.-]+/)+[\\w.-]+?)(?:\\.git)?/?$`,'i').exec(u);
 return m&&!m[1].split('/').some(p=>p==='.'||p==='..'||p==='-')?m[1].toLowerCase():null;
}
export const projectRoute=path=>'/projects/'+encodeURIComponent(path);

// Cliente de leitura da API v4. Mesmo contrato do githubRead: {data, etag, link, next} ou {unchanged}.
export async function gitlabRead(token,route,{host=GITLAB_HOST,signal,etag,fetcher=fetch,api}={}){
 let r;
 const base=api||`https://${host}/api/v4`;
 try{r=await fetcher(base+route,{headers:{Accept:'application/json',...(token?{Authorization:`Bearer ${token}`}:{}),'User-Agent':'Briar-Git-Client',...(etag?{'If-None-Match':etag}:{})},signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)});}
 catch(e){if(signal?.aborted)throw e;throw new GitError('Não foi possível falar com o GitLab. Verifique a internet e o endereço do servidor.',502);}
 if(r.status===304)return {unchanged:true,etag,link:'',next:null};
 if(r.status===401)throw new GitError('O GitLab recusou o acesso: o token é inválido ou expirou.',401);
 if(r.status===429){const e=new GitError('Limite de consultas ao GitLab atingido. Tente de novo em alguns minutos.',429);e.retryAt=Math.max(Date.now()+60000,(Number(r.headers.get('ratelimit-reset'))||0)*1000,Date.now()+(Number(r.headers.get('retry-after'))||0)*1000);throw e;}
 if(r.status===403)throw new GitError('Sem permissão no GitLab. Confira se o token tem o escopo read_api (ou api).',403);
 if(r.status===404)throw new GitError('Projeto ou pipeline inacessível no GitLab. Confira o acesso da conta conectada.',404);
 if(!r.ok)throw new GitError('O GitLab respondeu com erro {status}.',502,{status:r.status});
 const next=r.headers.get('x-next-page')||null;
 return {data:await r.json(),etag:r.headers.get('etag'),link:next?'rel="next"':'',next};
}

export async function gitlabUser(token,options){
 const {data}=await gitlabRead(token,'/user',options);
 const avatar=typeof data.avatar_url==='string'&&data.avatar_url.startsWith('https://')?data.avatar_url:null;
 return {id:Number(data.id)||null,login:String(data.username||''),name:data.name?String(data.name):null,avatar,email:typeof data.email==='string'?data.email:null};
}

// Projetos de que a pessoa é membro (dela, dos grupos e onde colabora); os de atividade mais recente primeiro.
export async function gitlabRepos(token,options){
 const out=[];
 for(let page=1;page<=10;page++){
  const {data,next}=await gitlabRead(token,`/projects?membership=true&order_by=last_activity_at&sort=desc&per_page=100&page=${page}`,options);
  if(!Array.isArray(data))break;
  for(const p of data){
   if(typeof p?.path_with_namespace!=='string')continue;
   const ns=p.path_with_namespace.split('/');
   out.push({fullName:p.path_with_namespace,owner:ns.slice(0,-1).join('/'),name:ns.at(-1),private:p.visibility?p.visibility!=='public':true,fork:!!p.forked_from_project,archived:!!p.archived,description:p.description||'',pushedAt:p.last_activity_at||null,https:String(p.http_url_to_repo||''),ssh:String(p.ssh_url_to_repo||'')});
  }
  if(!next)break;
 }
 return out;
}
