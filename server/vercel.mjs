// Conta da Vercel para acompanhar os deploys de cada commit, do mesmo jeito que o GitHub Actions e o
// GitLab CI: estado do deploy (preview ou produção), aviso quando termina e as últimas linhas do log do
// build quando falha. Só leitura: o Briar nunca cria, promove nem cancela deploys.
// O projeto da Vercel é achado pelo repositório ligado a ele (link do GitHub ou do GitLab), na conta
// pessoal e nos times de que a pessoa faz parte.
import {GitError} from './git.mjs';
const API='https://api.vercel.com';

export const validVercelToken=t=>typeof t==='string'&&/^[\w-]{16,255}$/.test(t.trim());
const team=teamId=>teamId?`teamId=${encodeURIComponent(teamId)}`:'';
const join=(route,...params)=>{const q=params.filter(Boolean).join('&');return q?route+(route.includes('?')?'&':'?')+q:route;};

export async function vercelRead(token,route,{signal,etag,fetcher=fetch,api=API}={}){
 let r;
 try{r=await fetcher(api+route,{headers:{Accept:'application/json',...(token?{Authorization:`Bearer ${token}`}:{}),'User-Agent':'Briar-Git-Client',...(etag?{'If-None-Match':etag}:{})},signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)});}
 catch(e){if(signal?.aborted)throw e;throw new GitError('Não foi possível falar com a Vercel. Verifique a internet.',502);}
 if(r.status===304)return {unchanged:true,etag,link:''};
 // JSON, ou uma linha JSON por evento (o log de deploy pode vir assim).
 let data=null;try{const text=await r.text();try{data=JSON.parse(text);}catch{const rows=text.split('\n').filter(l=>l.trim());const parsed=rows.map(l=>{try{return JSON.parse(l);}catch{return null;}});data=rows.length&&parsed.every(Boolean)?parsed:null;}}catch{}
 if(r.status===401)throw new GitError('A Vercel recusou o acesso: o token é inválido ou expirou.',401);
 if(r.status===429||data?.error?.code==='rate_limited'){
  const e=new GitError('Limite de consultas à Vercel atingido. Tente de novo em alguns minutos.',429);
  const reset=Number(data?.error?.limit?.resetMs)||Number(data?.error?.limit?.reset)*1000||0;
  e.retryAt=Math.max(Date.now()+60000,reset);throw e;
 }
 if(r.status===403)throw new GitError('Sem permissão na Vercel. Confira o escopo do token (conta ou time).',403);
 if(r.status===404)throw new GitError('Projeto ou deploy inacessível na Vercel.',404);
 if(!r.ok||!data)throw new GitError('A Vercel respondeu com erro {status}.',502,{status:r.status});
 return {data,etag:r.headers.get('etag'),link:''};
}

export async function vercelUser(token,options){
 const {data}=await vercelRead(token,'/v2/user',options);
 const u=data?.user||{};
 return {id:String(u.id||''),login:String(u.username||''),name:u.name?String(u.name):null,avatar:null};
}

// Onde procurar projetos: a conta pessoal (sem teamId) e cada time.
export async function vercelScopes(token,options){
 const out=[{teamId:null,name:null}];
 try{const {data}=await vercelRead(token,'/v2/teams?limit=100',options);for(const t of Array.isArray(data?.teams)?data.teams:[])if(typeof t?.id==='string')out.push({teamId:t.id,name:String(t.name||t.slug||t.id)});}catch(e){if(e.status===401)throw e;}
 return out;
}

// Repositório ligado ao projeto: {provider:'github'|'gitlab', host, repository} (caminho em minúsculas) ou null.
export function linkedRepository(link){
 if(!link||typeof link!=='object')return null;
 if(link.type==='github'&&typeof link.org==='string'&&typeof link.repo==='string')return {provider:'github',host:'github.com',repository:`${link.org}/${link.repo}`.toLowerCase()};
 if(link.type==='gitlab'){
  try{const u=new URL(String(link.projectUrl||''));if(u.protocol==='https:'){const p=u.pathname.replace(/^\/+|\/+$/g,'').replace(/\.git$/i,'');if(p.includes('/'))return {provider:'gitlab',host:u.host.toLowerCase(),repository:p.toLowerCase()};}}catch{}
  if(typeof link.projectNamespace==='string'&&typeof link.projectName==='string')return {provider:'gitlab',host:'gitlab.com',repository:`${link.projectNamespace}/${link.projectName}`.toLowerCase()};
 }
 return null;
}

// Todos os projetos com repositório ligado, em todos os escopos (até 5 páginas de 100 por escopo).
export async function vercelProjects(token,options){
 const out=[],seen=new Set();
 for(const scope of await vercelScopes(token,options)){
  let until=null;
  for(let page=0;page<5;page++){
   let data;
   try{({data}=await vercelRead(token,join('/v10/projects?limit=100',team(scope.teamId),until?`until=${until}`:''),options));}
   catch(e){if(e.status===401||e.status===429)throw e;break;} // time sem acesso: segue para o próximo
   const list=Array.isArray(data)?data:Array.isArray(data?.projects)?data.projects:[];
   for(const p of list){
    const linked=linkedRepository(p?.link);
    if(!linked||typeof p.id!=='string'||seen.has(p.id))continue;
    seen.add(p.id);out.push({id:p.id,name:String(p.name||p.id),teamId:scope.teamId,team:scope.name,...linked});
   }
   until=data?.pagination?.next;if(!until)break;
  }
 }
 return out;
}

const STATES={QUEUED:['queued',null],INITIALIZING:['queued',null],BUILDING:['in_progress',null],READY:['completed','success'],ERROR:['completed','failure'],CANCELED:['completed','cancelled'],BLOCKED:['completed','action_required'],DELETED:['completed','neutral']};
const iso=n=>{const v=Number(n);return Number.isFinite(v)&&v>0?new Date(v).toISOString():null;};
const deployId=/^dpl_[A-Za-z0-9]{6,64}$/;
export const validDeployId=id=>typeof id==='string'&&deployId.test(id);
const sha40=s=>typeof s==='string'&&/^[0-9a-f]{40,64}$/i.test(s)?s.toLowerCase():'';
const hostOk=h=>typeof h==='string'&&/^[a-z0-9.-]+$/i.test(h)&&h.length<=253;

// Deploy no formato de execução do painel de CI (mesmos campos do GitHub Actions, mais o endereço do site).
export function normalizeDeployment(d,project,repository){
 const [status,conclusion]=STATES[String(d.state||d.readyState||'').toUpperCase()]||['completed','neutral'];
 const meta=d.meta&&typeof d.meta==='object'?d.meta:{};
 const created=iso(d.created||d.createdAt)||new Date(0).toISOString(),started=iso(d.buildingAt);
 const inspector=typeof d.inspectorUrl==='string'&&d.inspectorUrl.startsWith('https://vercel.com/')?d.inspectorUrl:null;
 const actor=meta.githubCommitAuthorLogin||meta.gitlabCommitAuthorLogin||d.creator?.username;
 return {provider:'vercel',repository,id:String(d.uid||d.id),attempt:1,workflow:`Vercel · ${project.name}`,
  branch:String(meta.githubCommitRef||meta.gitlabCommitRef||meta.gitCommitRef||d.gitSource?.ref||''),
  sha:sha40(meta.githubCommitSha||meta.gitlabCommitSha||meta.gitCommitSha||d.gitSource?.sha),
  event:d.target==='production'?'production':'preview',status,conclusion,created,started,
  updated:status==='completed'?iso(d.ready)||started||created:started||created,
  url:inspector,site:hostOk(d.url)?`https://${d.url}`:null,actor:typeof actor==='string'?actor.slice(0,100):null,
  project:project.id,team:project.teamId||null,error:typeof d.errorMessage==='string'?d.errorMessage.slice(0,300):null};
}

// Deploys recentes do projeto; com branch ou sha, só os desse commit/branch (filtro da própria API).
export async function vercelDeployments(read,project,repository,{branch,sha,limit=20}={},signal,force){
 const route=join(`/v7/deployments?projectId=${encodeURIComponent(project.id)}&limit=${limit}`,team(project.teamId),branch?`branch=${encodeURIComponent(branch)}`:'',sha?`sha=${encodeURIComponent(sha)}`:'');
 const result=await read(route,signal,{force});
 const list=Array.isArray(result.data?.deployments)?result.data.deployments:[];
 return list.filter(d=>validDeployId(String(d?.uid||d?.id||''))).map(d=>normalizeDeployment(d,project,repository));
}

// Log do build: os eventos mais recentes (stdout/stderr dos comandos), em ordem.
export function vercelLogLines(events){
 const list=Array.isArray(events)?events:Array.isArray(events?.events)?events.events:[];
 return list.filter(e=>e&&['stdout','stderr','command','fatal'].includes(e.type))
  .sort((a,b)=>(Number(a.created)||0)-(Number(b.created)||0)||(Number(a.serial)||0)-(Number(b.serial)||0))
  .flatMap(e=>String(e.text??e.payload?.text??'').split('\n').map(text=>({text,error:e.type==='fatal'||e.level==='error'})));
}
