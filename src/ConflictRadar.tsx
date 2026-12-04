import {useEffect,useMemo,useRef,useState} from 'react';
import {Check,CircleCheck,FastForward,LoaderCircle,Radar,TriangleAlert,X} from 'lucide-react';
import {api} from './api';
import {dateFormat,msg,t} from './i18n';

export type Mode='incoming'|'current'|'locals'|'remotes'|'pairs';
export type Pair={source:string;target:string};
export type Settings={mode:Mode;target:string|null;remotes:string[];pairs:Pair[];automatic:boolean;notifications:boolean};
export type Branch={name:string;remote:boolean;sha:string};
type RadarState='pending'|'stale'|'clean'|'conflict'|'integrated'|'fast-forward'|'unrelated'|'error'|'unavailable';
type Reason='git'|'unsupported'|'external-driver'|'missing-ref';
export type Analysis=Pair&{id:string;state:RadarState;reason?:Reason;checkedAt?:string;revision?:string;
  sourceSha:string|null;targetSha:string|null;incoming?:number;outgoing?:number;fileCount?:number;bases?:string[]};
type Notice=Pair&{seq:number;count:number;date:string};
type View={settings:Settings;automaticTarget:string|null;target:string|null;analyses:Analysis[];omitted:number;limit:number;
  issue:'empty'|'detached'|'no-pair'|null;lastChecked:string|null;busy:boolean;error:Reason|null;notices:Notice[]};
export const radarRef=(branch:Branch)=>(branch.remote?'refs/remotes/':'refs/heads/')+branch.name;
export const radarName=(ref:string)=>ref.replace(/^refs\/(heads|remotes)\//,'');
export const isRemote=(ref:string)=>ref.startsWith('refs/remotes/');
export const date=(value:string)=>dateFormat({dateStyle:'short',timeStyle:'short'}).format(new Date(value));
export const conflictCount=(n:number)=>n===1?t('{n} arquivo em conflito',{n}):t('{n} arquivos em conflito',{n});
export const pendingCount=(n:number)=>n===1?t('{n} commit pendente',{n}):t('{n} commits pendentes',{n});
export const states={
  pending:{label:msg('Analisando…'),Icon:LoaderCircle},
  stale:{label:msg('Análise desatualizada'),Icon:TriangleAlert},
  clean:{label:msg('Sem conflitos detectados'),Icon:CircleCheck},
  conflict:{label:msg('Conflitos detectados'),Icon:TriangleAlert},
  'fast-forward':{label:msg('Fast-forward possível'),Icon:FastForward},
  integrated:{label:msg('Já integrada'),Icon:Check},
  unrelated:{label:msg('Sem ancestral comum'),Icon:TriangleAlert},
  error:{label:msg('Erro de análise'),Icon:TriangleAlert},
  unavailable:{label:msg('Análise indisponível'),Icon:TriangleAlert},
};
export const reasons={
  git:msg('O Git não conseguiu concluir a análise. Atualize para tentar novamente.'),
  unsupported:msg('Esta versão do Git não oferece a previsão de merge necessária.'),
  'external-driver':msg('A previsão foi desativada porque o Git tem drivers de merge ou filtros externos configurados.'),
  'missing-ref':msg('Uma das branches não existe nas referências locais do Git.'),
};
export function useConflictRadar(root:string,active:boolean,branches:Branch[]|undefined,current:string|null|undefined){
  const [view,setView]=useState<View|null>(null),[error,setError]=useState('');
  const sequence=useRef(0),applied=useRef(0);
  const [notice,setNotice]=useState<Notice|null>(null);
  const lastNotice=useRef(0);
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      const id=++sequence.current;
      try{
        const next:View=await api('conflict-radar',undefined,controller.signal,root);
        if(!controller.signal.aborted&&id>=applied.current){applied.current=id;setView(prev=>JSON.stringify(prev)===JSON.stringify(next)?prev:next);setError('');}
      }catch(e){
        if(!controller.signal.aborted&&id>=applied.current)setError((e as Error).message);
      }finally{if(!controller.signal.aborted)timer=setTimeout(poll,1500);}
    }
    void poll();
    return()=>{controller.abort();clearTimeout(timer);};
  },[root,active]);
  useEffect(()=>{
    if(!view?.settings.notifications){setNotice(null);return;}
    if(!active||notice)return;
    const recent=view.notices.find(item=>item.seq>lastNotice.current&&Date.now()-Date.parse(item.date)<60000);
    if(recent){lastNotice.current=recent.seq;setNotice(recent);}
  },[view,active,notice]);
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>setNotice(null),5000);
    return()=>clearTimeout(timer);
  },[notice]);

  async function update(operation:'refresh'|'settings',body:Settings|Record<string,never>={}){
    const next:View=await api('conflict-radar/'+operation,body,undefined,root);
    applied.current=++sequence.current;
    setView(next);
    setError('');
  }

  const refs=useMemo(()=>new Map(branches?.map(b=>[radarRef(b),b.sha])),[branches]);
  const analyses=useMemo(()=>view?.analyses.map(row=>{
    if(!branches||!row.revision||row.state==='stale')return row;
    const mode=view.settings.mode,currentRef=current?'refs/heads/'+current:null;
    if(current!==undefined&&((mode==='incoming'&&row.target!==currentRef)||(mode==='current'&&row.source!==currentRef))){
      return {...row,state:'stale' as const};
    }
    if(refs.get(row.source)!==row.sourceSha||refs.get(row.target)!==row.targetSha)return {...row,state:'stale' as const};
    return row;
  })??[],[view,refs,branches,current]);
  const byBranch=new Map<string,Analysis[]>(),byCommit=new Map<string,Analysis[]>();
  for(const row of analyses){
    if(row.state!=='conflict'||!row.sourceSha)continue;
    byBranch.set(row.source,[...(byBranch.get(row.source)??[]),row]);
    byCommit.set(row.sourceSha,[...(byCommit.get(row.sourceSha)??[]),row]);
  }
  return {view,analyses,byBranch,byCommit,error,notice,dismissNotice:()=>setNotice(null),update};
}

export function RadarIndicator({rows,open}:{rows?:Analysis[];open:(id:string)=>void}){
  if(!rows?.length)return null;
  const title=rows.map(row=>t('{source} → {target} · {files} · {date} · {state}',{
    source:radarName(row.source),target:radarName(row.target),files:conflictCount(row.fileCount??0),date:row.checkedAt?date(row.checkedAt):'—',state:t(states[row.state].label),
  })).join('\n');
  return <button type="button" className="radar-indicator" title={title} aria-label={title}
    onDoubleClick={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();open(rows[0].id);}}><TriangleAlert size={13}/></button>;
}

export function RadarToast({notice,onClose,onOpen}:{notice:Notice;onClose:()=>void;onOpen:()=>void}){
  return <div className="toast radar-toast" role="status"><Radar size={16}/>
    <button onClick={onOpen}>{t('Conflict Radar: {source} → {target} · {files}',{
      source:radarName(notice.source),target:radarName(notice.target),files:conflictCount(notice.count),
    })}</button>
    <button aria-label={t('Dispensar')} onClick={onClose}><X size={13}/></button>
  </div>;
}
