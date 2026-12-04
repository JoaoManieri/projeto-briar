import {useEffect,useId,useMemo,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft,ArrowRight,ChevronDown,FileCode2,GitCompare,GitMerge,LoaderCircle,Radar,RefreshCw,Settings2,TriangleAlert,X} from 'lucide-react';
import {api} from './api';
import {DiffCode} from './DiffCode';
import {msg,t} from './i18n';
import {conflictCount,date,isRemote,pendingCount,radarName,radarRef,reasons,states,type Analysis,type Branch,type Mode,type Pair,type Settings,type useConflictRadar} from './ConflictRadar';

type Commit={sha:string;author:string;date:string;subject:string};
type RadarFile={path:string;types:string[];related:string[]};
type DiffKind='compare'|'file'|'base-source'|'base-target';
type Request={kind:'files'|'commits'|DiffKind;path?:string};
type InspectorResult={files?:RadarFile[];source?:Commit[];target?:Commit[];diff?:string;truncated?:boolean};


const modes={
  incoming:msg('Branches locais e remotas contra a atual'),
  current:msg('Branch atual contra o destino'),
  locals:msg('Branches locais contra o destino'),
  remotes:msg('Branches remotas selecionadas contra o destino'),
  pairs:msg('Pares personalizados'),
};
const conflictTypes:Record<string,string>={
  'CONFLICT (contents)':msg('Conteúdo'),
  'CONFLICT (content)':msg('Conteúdo'),
  'CONFLICT (binary)':msg('Arquivo binário'),
  'CONFLICT (modify/delete)':msg('Modificação e exclusão'),
  'CONFLICT (rename/delete)':msg('Renomeação e exclusão'),
  'CONFLICT (rename/rename)':msg('Renomeações divergentes'),
  'CONFLICT (file/directory)':msg('Arquivo e diretório'),
  'CONFLICT (add/add)':msg('Adição nos dois lados'),
};

function BranchSelect({refs,value,onChange,label,placeholder,disabled=false}:{refs:string[];value:string;onChange:(ref:string)=>void;label:string;placeholder:string;disabled?:boolean}){
  const options=(remote:boolean)=>refs.filter(ref=>isRemote(ref)===remote).map(ref=><option key={ref} value={ref}>{radarName(ref)}</option>);
  return <label className="field radar-field"><span>{label}</span><select disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}>
    <option value="">{placeholder}</option>
    {value&&!refs.includes(value)&&<option value={value}>{t('{name} (indisponível)',{name:radarName(value)})}</option>}
    <optgroup label={t('Local')}>{options(false)}</optgroup><optgroup label={t('Remota')}>{options(true)}</optgroup>
  </select></label>;
}

function RadarSettings({initial,branches,automaticTarget,limit,onSave,onClose}:{initial:Settings;branches:Branch[];automaticTarget:string|null;limit:number;onSave:(value:Settings)=>Promise<void>;onClose:()=>void}){
  const [draft,setDraft]=useState(initial),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const [source,setSource]=useState(''),[target,setTarget]=useState(''),[remote,setRemote]=useState('');
  const refs=useMemo(()=>branches.map(radarRef),[branches]);
  const remotes=refs.filter(ref=>isRemote(ref)&&!draft.remotes.includes(ref));
  const validPair=source!==target&&refs.includes(source)&&refs.includes(target)&&!draft.pairs.some(pair=>pair.source===source&&pair.target===target);
  const pairLabel=(pair:Pair)=><><code>{radarName(pair.source)}</code><ArrowRight size={13}/><code>{radarName(pair.target)}</code></>;
  return <form className="radar-settings" onSubmit={async e=>{
    e.preventDefault();setSaving(true);setError('');
    try{await onSave(draft);onClose();}catch(e){setError((e as Error).message);setSaving(false);}
  }}>
    <h3>{t('Configurações do radar')}</h3>
    <div className="radar-fields">
      <label className="field radar-field"><span>{t('Modo de monitoramento')}</span><select value={draft.mode} onChange={e=>setDraft({...draft,mode:e.target.value as Mode})}>
        {(Object.keys(modes) as Mode[]).map(mode=><option key={mode} value={mode}>{t(modes[mode])}</option>)}
      </select></label>
      {draft.mode!=='pairs'&&draft.mode!=='incoming'&&<BranchSelect refs={refs} value={draft.target??''} onChange={ref=>setDraft({...draft,target:ref||null})}
        label={t('Branch de destino')} placeholder={automaticTarget?t('Automática ({name})',{name:radarName(automaticTarget)}):t('Automática')}/>}
    </div>
    {draft.mode==='remotes'&&<><div className="radar-fields">
      <BranchSelect refs={remotes} value={remote} onChange={setRemote} label={t('Branch remota para monitorar')} placeholder={t('Selecione uma branch')}/>
      <button type="button" className="btn ghost sm" disabled={!remotes.includes(remote)||draft.remotes.length>=limit} onClick={()=>{
        setDraft({...draft,remotes:[...draft.remotes,remote]});setRemote('');
      }}>{t('Adicionar branch')}</button>
    </div><ul className="radar-selected">{draft.remotes.map(ref=><li key={ref}><code>{radarName(ref)}</code>
      <button type="button" className="icon-btn" aria-label={t('Remover {name}',{name:radarName(ref)})}
        onClick={()=>setDraft({...draft,remotes:draft.remotes.filter(r=>r!==ref)})}><X size={13}/></button></li>)}</ul></>}
    {draft.mode==='pairs'&&<><div className="radar-fields">
      <BranchSelect refs={refs} value={source} onChange={setSource} label={t('Branch de origem')} placeholder={t('Selecione uma branch')}/>
      <BranchSelect refs={refs} value={target} onChange={setTarget} label={t('Branch de destino')} placeholder={t('Selecione uma branch')}/>
      <button type="button" className="btn ghost sm" disabled={!validPair||draft.pairs.length>=limit} onClick={()=>{
        setDraft({...draft,pairs:[...draft.pairs,{source,target}]});setSource('');
      }}>{t('Adicionar par')}</button>
    </div><ul className="radar-selected">{draft.pairs.map((pair,i)=><li key={JSON.stringify(pair)}>{pairLabel(pair)}
      <button type="button" className="icon-btn" aria-label={t('Remover {name}',{name:radarName(pair.source)+' → '+radarName(pair.target)})}
        onClick={()=>setDraft({...draft,pairs:draft.pairs.filter((_,j)=>i!==j)})}><X size={13}/></button></li>)}</ul></>}
    <label className="check"><input type="checkbox" checked={draft.automatic} onChange={e=>setDraft({...draft,automatic:e.target.checked})}/>{t('Monitoramento automático')}</label>
    <label className="check"><input type="checkbox" checked={draft.notifications} onChange={e=>setDraft({...draft,notifications:e.target.checked})}/>{t('Notificar sobre novos conflitos')}</label>
    {error&&<p className="inline-error" role="alert">{error}</p>}
    <div className="radar-actions"><button type="button" className="btn ghost sm" onClick={onClose} disabled={saving}>{t('Cancelar')}</button>
      <button className="btn primary sm" disabled={saving}>{saving?t('Salvando…'):t('Salvar')}</button></div>
  </form>;
}

function useInspection(root:string,row:Analysis,request:Request|null){
  const [data,setData]=useState<{request:Request;value?:InspectorResult;error?:string}|null>(null);
  useEffect(()=>{
    if(!request)return;
    const ctrl=new AbortController();
    api('conflict-radar/inspect',{...request,id:row.id,revision:row.revision},ctrl.signal,root)
      .then(value=>{if(!ctrl.signal.aborted)setData({request,value});})
      .catch(e=>{if(!ctrl.signal.aborted)setData({request,error:e.message});});
    return()=>ctrl.abort();
  },[root,row.id,row.revision,request]);
  return request&&data?.request===request?data:null;
}

function Inspection({data,children}:{data:ReturnType<typeof useInspection>;children:(value:InspectorResult)=>ReactNode}){
  return data?.error?<p className="inline-error" role="alert">{data.error}</p>:data?.value?children(data.value):
    <p className="radar-progress"><LoaderCircle size={14} className="spinning"/>{t('Carregando…')}</p>;
}

function openFileType(type:string){
  return Object.hasOwn(conflictTypes,type)?t(conflictTypes[type]):t('Conflito de integração');
}

function AnalysisDetails({root,row,prepare,refresh}:{root:string;row:Analysis;prepare?:()=>void;refresh:()=>void}){
  const [request,setRequest]=useState<Request>({kind:row.state==='conflict'?'files':'commits'});
  const [fileRequest,setFileRequest]=useState<Request|null>(null);
  const ready=!!row.revision&&row.state!=='stale';
  const data=useInspection(root,row,ready?request:null),fileData=useInspection(root,row,ready&&request.kind==='files'?fileRequest:null);
  const fileKind=(kind:DiffKind,path:string)=>{setFileRequest({kind,path});};
  const patch=(value:InspectorResult)=><>{value.diff?<DiffCode text={value.diff}/>:<p className="muted">{t('Nenhuma diferença textual neste arquivo.')}</p>}
    {value.truncated&&<p className="muted">{t('[diff truncado em 250 KB]')}</p>}</>;
  const commitList=(title:string,commits:Commit[],count=commits.length)=><section><h4>{title}</h4>
    {commits.length?<ul className="radar-commits">{commits.map(c=><li key={c.sha}><code title={c.sha}>{c.sha.slice(0,8)}</code>
      <span>{c.subject||t('(sem mensagem)')}<small>{c.author||t('Autor desconhecido')} · {date(c.date)}</small></span>
    </li>)}</ul>:<p className="muted">{t('Nenhum commit exclusivo.')}</p>}
    {count>commits.length&&<p className="muted small">{t('Mostrando {n} de {total} commits.',{n:commits.length,total:count})}</p>}
  </section>;

  if(!row.revision||row.state==='stale')return <div className="radar-details">
    {row.reason&&<p className="muted">{t(reasons[row.reason])}</p>}
    <button className="btn ghost sm" disabled={row.state==='pending'} onClick={refresh}><RefreshCw size={13}/>{t('Atualizar análise')}</button>
  </div>;
  return <div className="radar-details">
    <div className="radar-actions">
      {row.state==='conflict'&&<button className={`btn ghost sm ${request.kind==='files'?'picked':''}`} onClick={()=>setRequest({kind:'files'})}><FileCode2 size={13}/>{t('Arquivos em conflito')}</button>}
      <button className={`btn ghost sm ${request.kind==='commits'?'picked':''}`} onClick={()=>setRequest({kind:'commits'})}>{t('Commits exclusivos')}</button>
      <button className={`btn ghost sm ${request.kind==='compare'?'picked':''}`} onClick={()=>setRequest({kind:'compare'})}><GitCompare size={13}/>{t('Comparar branches')}</button>
      {prepare&&<button className="btn ghost sm" onClick={prepare}><GitMerge size={13}/>{t('Abrir previsão de merge')}</button>}
    </div>
    <div className="radar-base"><b>{t('Base comum')}</b>{row.bases?.length?row.bases.map(base=><code key={base} title={base}>{base}</code>):<span>{t('Indisponível')}</span>}</div>
    {row.state==='unrelated'&&<p className="muted">{t('As branches não têm ancestral comum neste clone.')}</p>}
    <Inspection data={data}>{value=>{
      if(request.kind==='commits')return <div className="radar-commit-groups">
        {commitList(t('Só na origem ({branch})',{branch:radarName(row.source)}),value.source??[],row.incoming??0)}
        {commitList(t('Só no destino ({branch})',{branch:radarName(row.target)}),value.target??[],row.outgoing??0)}
      </div>;
      if(request.kind==='compare')return <div className="radar-diff"><p className="muted">{t('Diferenças do destino para a origem')}</p>{patch(value)}</div>;
      const files=value.files??[];
      return <>
        {files.length?<ul className="radar-files">{files.map(file=><li key={file.path}>
          <button className={file.path===fileRequest?.path?'on':''} onClick={()=>fileKind('file',file.path)} title={file.path}><FileCode2 size={14}/><code>{file.path}</code></button>
          <span>{file.types.length?file.types.map(openFileType).filter((type,i,list)=>list.indexOf(type)===i).join(' · '):t('Tipo não identificado')}</span>
        </li>)}</ul>:<p className="muted">{t('O Git detectou um conflito sem indicar um caminho de arquivo.')}</p>}
        {(row.fileCount??0)>files.length&&<p className="muted small">{t('Mostrando {n} de {total} arquivos.',{n:files.length,total:row.fileCount??0})}</p>}
        {fileRequest?.path&&<div className="radar-diff">
          <div className="radar-actions">{([
            ['file',msg('Destino → Origem')],['base-target',msg('Base → Destino')],['base-source',msg('Base → Origem')],
          ] as const).map(([kind,label])=><button key={kind} className={`btn ghost sm ${fileRequest.kind===kind?'picked':''}`}
            disabled={kind!=='file'&&row.bases?.length!==1} onClick={()=>fileKind(kind,fileRequest.path!)}>{t(label)}</button>)}</div>
          <Inspection data={fileData}>{value=><>{patch(value)}
            {fileRequest.kind==='file'&&<div className="radar-commit-groups">
              {commitList(t('Commits recentes no arquivo · origem'),value.source??[])}
              {commitList(t('Commits recentes no arquivo · destino'),value.target??[])}
            </div>}
          </>}</Inspection>
        </div>}
      </>;
    }}</Inspection>
  </div>;
}

export default function ConflictRadarPanel({root,radar,branches,selection,onSelect,onClose,onPrepare}:{root:string;radar:ReturnType<typeof useConflictRadar>;branches:Branch[];
  selection:string|null;onSelect:(id:string|null)=>void;onClose:()=>void;onPrepare:(row:Analysis)=>void}){
  const [configure,setConfigure]=useState(false),[error,setError]=useState(''),[refreshing,setRefreshing]=useState(false);
  const {view,analyses}=radar;
  const current=useRef<HTMLElement|null>(null),heading=useRef<HTMLHeadingElement|null>(null),uid=useId();
  useEffect(()=>{heading.current?.focus({preventScroll:true});},[]);
  useEffect(()=>{current.current?.scrollIntoView({block:'nearest'});},[selection]);
  const busy=refreshing||view?.busy;
  const failed=radar.error||error||(view?.error?t(reasons[view.error]):'');
  const issue=view?.issue==='empty'?t('Faça o primeiro commit para monitorar branches.'):
    view?.issue==='detached'?t('HEAD destacado. Escolha uma branch ou configure outro modo de monitoramento.'):
    view?.issue==='no-pair'?t('Nenhum par para analisar. Selecione branches diferentes nas configurações.'):'';
  const conflict=analyses.filter(row=>row.state==='conflict').length;
  const clean=analyses.filter(row=>['clean','fast-forward','integrated'].includes(row.state)).length;
  const analyzed=conflict+clean+analyses.filter(row=>row.state==='unrelated').length;
  const pending=analyses.filter(row=>row.state==='pending'||(busy&&row.state==='stale')).length;
  async function refresh(){
    setRefreshing(true);setError('');
    try{await radar.update('refresh');}catch(e){setError((e as Error).message);}
    finally{setRefreshing(false);}
  }
  function canPrepare(row:Analysis){
    const source=radarName(row.source),target=radarName(row.target);
    return !!row.incoming&&['clean','conflict','fast-forward'].includes(row.state)&&!isRemote(row.target)
      &&branches.filter(b=>b.name===source).length===1&&branches.filter(b=>b.name===target).length===1;
  }
  return <section className="radar-panel" aria-label={t('Conflict Radar')}>
    <header className="radar-header"><button className="btn ghost sm" onClick={onClose}><ArrowLeft size={14}/>{t('Grafo')}</button>
      <h1 ref={heading} tabIndex={-1}><Radar size={21}/>{t('Conflict Radar')}</h1><span className="grow"/>
      <button className="btn ghost sm" disabled={!!busy} onClick={refresh}><RefreshCw size={14} className={busy?'spinning':''}/>{t('Atualizar análise')}</button>
      <button className="btn ghost sm" aria-expanded={configure} onClick={()=>setConfigure(!configure)} disabled={!view}><Settings2 size={14}/>{t('Configurações')}</button>
    </header>
    <div className="radar-scroll">
      {configure&&view&&<RadarSettings initial={view.settings} branches={branches} automaticTarget={view.automaticTarget}
        limit={view.limit} onSave={value=>radar.update('settings',value)} onClose={()=>setConfigure(false)}/>}
      <dl className="radar-metrics">
        <div><dt>{t('Analisadas')}</dt><dd>{analyzed}</dd></div><div><dt>{t('Com conflitos')}</dt><dd>{conflict}</dd></div>
        <div><dt>{t('Sem conflitos')}</dt><dd>{clean}</dd></div><div><dt>{t('Pendentes')}</dt><dd>{pending}</dd></div>
      </dl>
      <div className="radar-meta">
        {view?.target&&<span>{t('Destino monitorado: {branch}',{branch:radarName(view.target)})}</span>}
        <span>{t('Última verificação: {date}',{date:view?.lastChecked?date(view.lastChecked):'—'})}</span>
        {view&&!view.settings.automatic&&<span><TriangleAlert size={13}/>{t('Monitoramento automático pausado')}</span>}
        {busy&&<span role="status"><LoaderCircle size={13} className="spinning"/>{t('Analisando…')}</span>}
      </div>
      <p className="radar-note">{t('O radar verifica conflitos de merge do Git. A previsão não avalia o comportamento do código após a integração.')}</p>
      {failed&&<p className="inline-error" role="alert">{failed}</p>}
      {view?.omitted? <p className="radar-note">{t('Limite de {limit} pares por verificação. {n} ficaram de fora. Use pares personalizados para escolher quais analisar.',{limit:view.limit,n:view.omitted})}</p>:null}
      {!analyses.length&&issue&&!busy&&<p className="radar-note">{issue}</p>}
      <div className="radar-results">{analyses.map(row=>{
        const expanded=selection===row.id,{label,Icon}=states[row.state];
        return <article key={row.id} className="radar-result" ref={expanded?current:undefined}>
          <button className="radar-summary" aria-expanded={expanded} aria-controls={expanded?uid:undefined} onClick={()=>onSelect(expanded?null:row.id)}>
            <span className="radar-pair"><code title={row.source}>{radarName(row.source)}</code><ArrowRight size={14}/><code title={row.target}>{radarName(row.target)}</code></span>
            <span className={`radar-state ${row.state}`} title={row.reason?t(reasons[row.reason]):undefined}><Icon size={14} className={row.state==='pending'?'spinning':''}/>{t(label)}</span>
            <span className="radar-counts">{row.incoming===undefined?'—':pendingCount(row.incoming)} · {row.fileCount===undefined?'—':conflictCount(row.fileCount)}</span>
            <time dateTime={row.checkedAt}>{row.checkedAt?date(row.checkedAt):'—'}</time><ChevronDown size={14} className={expanded?'expanded':''}/>
          </button>
          {expanded&&<div id={uid}><AnalysisDetails key={row.id+(row.revision??row.state)+row.state} root={root} row={row}
            prepare={canPrepare(row)?()=>onPrepare(row):undefined} refresh={refresh}/></div>}
        </article>;
      })}</div>
    </div>
  </section>;
}
