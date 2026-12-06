import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {CheckCircle2,Clock,Play,TriangleAlert,X,XCircle,MinusCircle} from 'lucide-react';
import {api} from './api';
import {actionsJobs} from './actions-jobs';
import {dateFormat,msg,t} from './i18n';

import {canShowProgress,latestAttempts,progressContext,runKey,runsForCommit,type Run} from './actions-state';
export type {Run} from './actions-state';
type Watch={repository:string;remote:string;ref:string;sha:string;until:number;waiting:boolean};
type Notice={seq:number;run:Run};
type Problem={message:string;status:number;retryAt:number|null};
export type Provider='github'|'gitlab'|'vercel';
type View={remotes:{name:string;repository:string;pushRepository:string|null;provider?:Provider}[];repository:string|null;provider?:Provider|null;hasWorkflows:boolean|null;hasPipelines?:boolean|null;deploys?:{name:string;team:string|null}[];deployError?:Problem|null;branch:string|null;filter:string;page:number;more:boolean;settings:{remote:string|null;notifications:boolean};runs:Run[];watches:Watch[];notices:Notice[];listed:string[];checked:string|null;following:boolean;busy:boolean;error:{message:string;status:number;retryAt:number|null}|null};
const states={
 queued:{label:msg('Na fila'),Icon:Clock},in_progress:{label:msg('Em execução'),Icon:Play},success:{label:msg('Sucesso'),Icon:CheckCircle2},failure:{label:msg('Falha'),Icon:XCircle},
 cancelled:{label:msg('Cancelada'),Icon:MinusCircle},skipped:{label:msg('Ignorada'),Icon:MinusCircle},action_required:{label:msg('Ação necessária'),Icon:TriangleAlert},
 waiting:{label:msg('Aguardando aprovação'),Icon:Clock},pending:{label:msg('Pendente'),Icon:Clock},requested:{label:msg('Solicitada'),Icon:Clock},
 timed_out:{label:msg('Tempo esgotado'),Icon:XCircle},neutral:{label:msg('Neutra'),Icon:MinusCircle},stale:{label:msg('Expirada'),Icon:TriangleAlert},unknown:{label:msg('Status indisponível'),Icon:TriangleAlert},
};
export function Status({item}:{item:{status:string;conclusion:string|null}}){
 const key=item.status==='completed'?item.conclusion||'unknown':item.status;
 const {label,Icon}=states[key as keyof typeof states]||states.unknown;
 return <span className={`actions-state ${key}`}><Icon size={14}/>{t(label)}</span>;
}
// Nome do serviço, para títulos e links. Sem provider (execuções antigas), GitHub.
export const providerName=(p?:Provider|null)=>p==='gitlab'?'GitLab':p==='vercel'?'Vercel':'GitHub';
export const openIn=(p?:Provider|null)=>p==='gitlab'?t('Abrir no GitLab'):p==='vercel'?t('Abrir na Vercel'):t('Abrir no GitHub');
// Título do painel: o CI do remoto escolhido e, se houver projeto ligado, a Vercel.
export function ciTitle(view:{provider?:Provider|null;hasPipelines?:boolean|null;deploys?:unknown[]}|null|undefined){
 const parts:string[]=[];
 if(view?.provider&&(view.hasPipelines!==false||!view.deploys?.length))parts.push(view.provider==='gitlab'?'GitLab CI':'GitHub Actions');
 if(view?.deploys?.length)parts.push('Vercel');
 return parts.join(' + ')||'CI/CD';
}
export const date=(value:string)=>dateFormat({dateStyle:'short',timeStyle:'short'}).format(new Date(value));
export const duration=(run:Run)=>{
 if(!run.started)return '—';
 const seconds=Math.max(0,Math.floor(((run.status==='completed'?Date.parse(run.updated):Date.now())-Date.parse(run.started))/1000));
 return `${Math.floor(seconds/60)}m ${seconds%60}s`;
};

export function useGitHubActions(root:string,visible:boolean,current:string|null|undefined,notify:(notice:Notice)=>void,previewVisible=false,head:string|null=null){
 const [view,setView]=useState<View|null>(null),[error,setError]=useState(''),[tick,setTick]=useState(0);
 const request=useRef<AbortController|null>(null);
 const context=progressContext(view?.runs||[],view?.repository||null,head,view?.branch||current||null,view?.watches||[]);
 const monitoring=visible||(previewVisible&&canShowProgress(context,view?.hasWorkflows??null));
 const wasVisible=useRef(false),lastNotice=useRef(0),notifyRef=useRef(notify),viewRef=useRef(view),sequence=useRef(0),mounted=useRef(true);
 notifyRef.current=notify;viewRef.current=view;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;sequence.current++;request.current?.abort();actionsJobs.disposeRoot(root);};},[]);
 useEffect(()=>{
  request.current?.abort();const ctrl=new AbortController();request.current=ctrl;let timer:ReturnType<typeof setTimeout>;let first=true;const opening=visible&&!wasVisible.current;wasVisible.current=visible;
  async function poll(){
   const id=++sequence.current;
   try{
    const next:View=await api(`actions?visible=${monitoring?1:0}${first&&opening?'&refresh=1&current=1':''}`,undefined,ctrl.signal,root);
    if(ctrl.signal.aborted||id!==sequence.current)return;
    first=false;setView(next);setError('');
    for(const notice of next.notices)if(notice.seq>lastNotice.current){lastNotice.current=notice.seq;notifyRef.current(notice);}
   }catch(e){if(!ctrl.signal.aborted)setError((e as Error).message);}
   finally{if(!ctrl.signal.aborted)timer=setTimeout(poll,monitoring||viewRef.current?.following?5000:15000);}
  }
  void poll();
  return()=>{ctrl.abort();clearTimeout(timer);};
 },[root,visible,previewVisible,monitoring,current,tick]);
 async function requestView(route:string,body?:unknown){
  request.current?.abort();const ctrl=new AbortController();request.current=ctrl;const id=++sequence.current;
  try{
   const next:View=await api(route,body,ctrl.signal,root);
   if(mounted.current&&id===sequence.current){setView(next);setError('');}
  }finally{if(mounted.current&&id===sequence.current)setTick(x=>x+1);}
 }
 const change=(input:{remote?:string;notifications?:boolean})=>requestView('actions/settings',input);
 const query=(branch:string,page=1)=>requestView(`actions?visible=1&refresh=1&branch=${encodeURIComponent(branch)}&page=${page}`);

 return {view,error,change,query,refresh:()=>setTick(x=>x+1),reload:()=>setTick(x=>x+1),setView};
}
export type Actions=ReturnType<typeof useGitHubActions>;

export function ActionsIndicator({actions,sha,open,remoteHead=false}:{actions:Actions;sha:string;remoteHead?:boolean;open:(sha:string)=>void}){
 const view=actions.view;if(!view?.repository)return null;
 const runs=latestAttempts(runsForCommit(view.runs,view.repository,sha)),waiting=view.watches.some(w=>w.sha===sha&&w.waiting);
 // Every indicator is scoped to the chosen GitHub repository and the exact head_sha.
 if(!runs.length&&!waiting&&!remoteHead&&!view.watches.some(w=>w.sha===sha))return null;
 const worst=runs.find(r=>r.conclusion==='failure'||r.conclusion==='timed_out')||runs.find(r=>r.status!=='completed')||runs[0];
 const label=view.error||actions.error?t('Status indisponível'):waiting?t('Aguardando execução'):runs.length?t('CI/CD: {n} execuções',{n:runs.length}):view.error?t('Status indisponível'):t('Nenhuma execução encontrada');
 return <button className="actions-indicator" title={label} aria-label={label} onDoubleClick={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();open(sha);}}>
  {worst?<Status item={worst}/>:view.error||actions.error?<TriangleAlert size={13}/>:waiting?<Clock size={13}/>:<MinusCircle size={13}/>}<span>{runs.length||''}</span>
 </button>;
}


export function ActionsToast({notice,repository,onClose,onOpen}:{notice:Notice;repository:string;onClose:()=>void;onOpen:()=>void}){
 useEffect(()=>{const timer=setTimeout(onClose,8000);return()=>clearTimeout(timer);},[notice]);
 return createPortal(<div className="toast actions-toast" role="status"><Status item={notice.run}/><button onClick={onOpen}>{repository} · {notice.run.workflow} · {notice.run.sha.slice(0,8)}</button><button aria-label={t('Dispensar')} onClick={onClose}><X size={13}/></button></div>,document.body);
}
