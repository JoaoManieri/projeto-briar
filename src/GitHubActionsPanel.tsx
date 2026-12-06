import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,ChevronDown,Clock,ExternalLink,GitBranch,Globe,LoaderCircle,Play,RefreshCw,X} from 'lucide-react';
import {useActionsJobs} from './actions-jobs';
import {t} from './i18n';
import {Status,ciTitle,date,duration,openIn,providerName,type Actions,type Run} from './GitHubActions';
import {runKey} from './actions-state';
function Jobs({root,run}:{root:string;run:Run}){
 const [page,setPage]=useState(1);
 const {jobs,more,error,loading,refresh}=useActionsJobs(root,run,page);
 return <div className="actions-jobs">
  <h3>{t('Jobs e passos')}{run.provider&&run.provider!=='github'?'':' · '+t('Tentativa {n}',{n:run.attempt})}</h3>
  {error&&<p className="inline-error" role="alert">{error} <button className="btn ghost sm" onClick={refresh}>{t('Tentar novamente')}</button></p>}
  {loading&&<p role="status"><LoaderCircle size={14} className="spinning"/>{t('Carregando…')}</p>}
  {!loading&&!error&&!jobs.length&&<p className="muted">{t('Nenhum job disponível nesta tentativa.')}</p>}
  {jobs.map(job=><section key={job.id} className={`actions-job ${job.conclusion==='failure'?'failed':''}`}>
   <h4><Status item={job}/><b>{job.name}</b>{job.url&&<a href={job.url} target="_blank" rel="noreferrer">{openIn(run.provider)}<ExternalLink size={12}/></a>}</h4>
   {job.steps.length>0&&<ol>{job.steps.map(step=><li key={step.number} className={step.conclusion==='failure'?'failed':''}><Status item={step}/><span>{step.name}</span></li>)}</ol>}
  </section>)}
  <div className="radar-actions">{page>1&&<button className="btn ghost sm" onClick={()=>setPage(p=>p-1)}>{t('Página anterior')}</button>}{more&&<button className="btn ghost sm" onClick={()=>setPage(p=>p+1)}>{t('Próxima página')}</button>}</div>
 </div>;
}

export default function GitHubActionsPanel({root,actions,sha,initialRun,visible,onClose,onClearSha}:{root:string;actions:Actions;sha:string|null;initialRun?:string|null;visible:boolean;onClose:()=>void;onClearSha:()=>void}){
 const {view}=actions;
 const [expanded,setExpanded]=useState<string|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [filter,setFilter]=useState(view?.filter||'');
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{heading.current?.focus();},[]);
 useEffect(()=>{setFilter(view?.filter||'');},[view?.filter]);
 useEffect(()=>{setExpanded(initialRun??null);},[view?.repository,initialRun]);
 async function query(branch:string,page=1){
  setBusy(true);setError('');
  try{await actions.query(branch,page);}
  catch(e){if((e as Error).name!=='AbortError')setError((e as Error).message);}
  finally{setBusy(false);}
 }
 async function change(input:{remote?:string;notifications?:boolean}){setBusy(true);setError('');try{await actions.change(input);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 const cached=new Map((view?.runs||[]).map(r=>[runKey(r),r]));
 const runs=sha?(view?.runs||[]).filter(r=>r.sha===sha).sort((a,b)=>Date.parse(b.created)-Date.parse(a.created)||b.attempt-a.attempt):(view?.listed||[]).flatMap(key=>cached.has(key)?[cached.get(key)!]:[]);
 const waiting=view?.watches.some(w=>(!sha||w.sha===sha)&&w.waiting);
 return <section className="radar-panel actions-panel" aria-label={ciTitle(view)}>
  <header className="radar-header"><button className="btn ghost sm" onClick={onClose}><ArrowLeft size={14}/>{t('Grafo')}</button><h1 tabIndex={-1} ref={heading}><Play size={21}/>{ciTitle(view)}</h1><span className="grow"/>
   <button className="btn ghost sm" disabled={busy} onClick={()=>void query(view?.filter||'')}><RefreshCw size={14} className={busy?'spinning':''}/>{t('Atualizar')}</button>
  </header>
  <div className="radar-scroll">
   <p className="radar-note">{t('Acompanhamento somente leitura. Os logs completos ficam no serviço de cada execução.')}</p>
   {!view?<p role="status">{actions.error||t('Carregando…')}</p>:<>
    <div className="actions-filters">
     <label className="field radar-field"><span>{t('Repositório remoto')}</span><select aria-label={t('Repositório remoto')} disabled={busy} value={view.remotes.find(r=>r.repository===view.repository&&r.name===view.settings.remote)?.name||view.remotes.find(r=>r.repository===view.repository)?.name||''} onChange={e=>{onClearSha();void change({remote:e.target.value});}}>
      {view.remotes.map(r=><option key={r.name} value={r.name}>{r.name} · {r.repository}{r.provider==='gitlab'?' (GitLab)':''}</option>)}</select></label>
     <form className="actions-filter-form" onSubmit={e=>{e.preventDefault();onClearSha();void query(filter);}}><label className="field radar-field"><span>{t('Branch ou tag')}</span><input aria-label={t('Branch ou tag')} value={filter} onChange={e=>setFilter(e.target.value)} placeholder={t('Todas as execuções recentes')}/></label><button className="btn ghost sm" disabled={busy}>{t('Filtrar')}</button></form>
     <button className="btn ghost sm" disabled={busy} onClick={()=>{setFilter('');onClearSha();void query('');}}>{t('Todas as execuções recentes')}</button>
    </div>
    <label className="check"><input type="checkbox" checked={view.settings.notifications} disabled={busy} onChange={e=>void change({notifications:e.target.checked})}/>{t('Avisar quando uma execução acompanhada terminar')}</label>
    <div className="radar-meta"><span>{t('Última verificação: {date}',{date:view.checked?date(view.checked):'—'})}</span>{sha&&<button className="btn ghost xs" onClick={onClearSha}><code>{sha.slice(0,8)}</code><X size={12}/></button>}</div>
    {(view.error||actions.error||error)&&<p className="inline-error" role="alert">{view.error?.message||actions.error||error}{!!view.runs.length&&' · '+t('Resultados desatualizados')}{view.error?.retryAt&&<span> · {t('Nova consulta após {date}',{date:date(new Date(view.error.retryAt).toISOString())})}</span>}</p>}
    {view.deployError&&<p className="inline-error" role="alert">Vercel: {view.deployError.message}</p>}
    {!!view.deploys?.length&&<p className="radar-note">{t('Deploys da Vercel: {projects}',{projects:view.deploys.map(p=>p.team?`${p.team}/${p.name}`:p.name).join(', ')})}</p>}
    {!view.repository&&<p className="radar-note">{t('Este clone não tem um remoto do GitHub ou do GitLab compatível.')}</p>}
    {waiting&&<p className="radar-note" role="status"><Clock size={14}/>{t('Aguardando execução')} · {t('O push pode não disparar um workflow. A espera termina em até dois minutos.')}</p>}
    {view.hasWorkflows===false&&<p className="radar-note">{view.provider==='gitlab'?t('Nenhuma pipeline neste projeto do GitLab (sem .gitlab-ci.yml).'):t('Nenhum workflow ativo neste repositório.')}</p>}
    {view.repository&&view.hasWorkflows!==false&&!runs.length&&!waiting&&<p className="radar-note">{view.error?t('Status indisponível'):t('Nenhuma execução encontrada')}</p>}
    <div className="radar-results">{runs.map(run=>{
     const key=runKey(run),open=expanded===key;
     return <article key={key} className="radar-result">
      <button className="actions-summary" aria-expanded={open} onClick={()=>setExpanded(open?null:key)}>
       <span><b>{run.workflow}</b><small><GitBranch size={12}/>{run.branch} · {run.provider==='vercel'?(run.event==='production'?t('produção'):'preview'):run.event} · <code title={run.sha}>{run.sha.slice(0,8)}</code>{run.provider&&run.provider!=='github'?` · ${providerName(run.provider)}`:` · ${t('Tentativa {n}',{n:run.attempt})}`}</small></span>
       <Status item={run}/><span><time dateTime={run.created}>{date(run.created)}</time><small>{t('Duração: {duration}',{duration:duration(run)})}</small></span><ChevronDown size={14} className={open?'expanded':''}/>
      </button>
      {open&&<div className="radar-details">{run.error&&<p className="inline-error">{run.error}</p>}{run.url&&<a className="btn ghost sm" href={run.url} target="_blank" rel="noreferrer"><ExternalLink size={14}/>{openIn(run.provider)}</a>}{run.site&&<a className="btn ghost sm" href={run.site} target="_blank" rel="noreferrer"><Globe size={14}/>{t('Abrir o site')}</a>}{visible&&<Jobs key={key} root={root} run={run}/>}</div>}
     </article>;
    })}</div>
    {!sha&&<div className="radar-actions">{view.page>1&&<button className="btn ghost sm" disabled={busy} onClick={()=>void query(view.filter,view.page-1)}>{t('Página anterior')}</button>}{view.more&&<button className="btn ghost sm" disabled={busy} onClick={()=>void query(view.filter,view.page+1)}>{t('Próxima página')}</button>}</div>}
   </>}
  </div>
 </section>;
}

