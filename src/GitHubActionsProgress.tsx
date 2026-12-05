import {useId,useState} from 'react';
import {ChevronDown,ChevronUp,Clock,ExternalLink,LoaderCircle,Play,TriangleAlert} from 'lucide-react';
import {Status,type Actions} from './GitHubActions';
import {useActionsJobs} from './actions-jobs';
import {canShowProgress,progressContext,runKey} from './actions-state';
import {t} from './i18n';

export default function GitHubActionsProgress({root,actions,head,branch,active,onOpen}:{root:string;actions:Actions;head:string|null;branch:string|null;active:boolean;onOpen:(sha:string|null,run?:string|null)=>void}){
 const [selected,setSelected]=useState(''),[collapsed,setCollapsed]=useState(true),uid=useId();
 const view=actions.view;
 const context=progressContext(view?.runs||[],view?.repository||null,head,view?.branch||branch,view?.watches||[]);
 const run=context.runs.find(r=>runKey(r)===selected)||context.runs.find(r=>r.status!=='completed')||context.runs[0]||null;
 const available=canShowProgress(context,view?.hasWorkflows??null);
 const jobs=useActionsJobs(root,run,1,active&&!collapsed&&available);
 const done=jobs.jobs.filter(job=>job.status==='completed').length;
 const stale=actions.error||view?.error?.message||jobs.error;
 if(!active||!view?.repository||!available)return null;
 const open=()=>onOpen(context.sha,run?runKey(run):null);
 return <section className={`actions-progress ${collapsed?'is-collapsed':''}`} aria-label={t('Progresso do GitHub Actions')}>
  <div className="actions-progress-head">
   <Play size={15} className="actions-progress-brand"/><b>GitHub Actions</b>
   {run?<>
    <select className="actions-progress-workflow" aria-label={t('Workflow acompanhado')} value={runKey(run)} onChange={e=>setSelected(e.target.value)}>
     {context.runs.map(item=><option key={runKey(item)} value={runKey(item)}>{item.workflow} · {item.branch} · {t('Tentativa {n}',{n:item.attempt})}</option>)}
    </select><Status item={run}/>
   </>:<span className="actions-progress-empty"><Clock size={13}/>{stale?t('Status indisponível'):context.waiting?t('Aguardando execução'):t('Nenhuma execução encontrada')}</span>}
   <button className="icon-btn" aria-label={collapsed?t('Expandir estágios'):t('Recolher estágios')} aria-expanded={!collapsed} aria-controls={uid} onClick={()=>setCollapsed(value=>!value)}>{collapsed?<ChevronUp size={15}/>:<ChevronDown size={15}/>}</button>
  </div>
  {!collapsed&&<div id={uid} className="actions-progress-body">
   <div className="actions-progress-meta">
    <span>{run?.branch||branch||'—'} · {run?t('Commit testado: {sha}',{sha:context.sha?.slice(0,8)||'—'}):t('Commit acompanhado: {sha}',{sha:context.sha?.slice(0,8)||'—'})}</span>
    {context.previous&&<span className="actions-progress-warning"><TriangleAlert size={12}/>{t('O commit atual ainda não tem execução.')}</span>}
    <span className="grow"/>{run&&<button className="btn ghost xs" onClick={open}>{t('Ver execução')}</button>}
    {run?.url&&<a href={run.url} target="_blank" rel="noreferrer" title={t('Abrir no GitHub')} aria-label={t('Abrir no GitHub')}><ExternalLink size={13}/></a>}
   </div>
   {stale&&<p className="actions-progress-warning" role="status"><TriangleAlert size={12}/>{stale}{jobs.loaded?' · '+t('Resultados desatualizados'):''}<button className="btn ghost xs" onClick={jobs.refresh} disabled={!run||jobs.loading}>{t('Tentar novamente')}</button></p>}
   {jobs.jobs.length>0?<>
    <div className="actions-progress-track" role="progressbar" aria-label={t('Jobs concluídos')} aria-valuemin={0} aria-valuemax={jobs.jobs.length} aria-valuenow={done} aria-valuetext={t('{done} de {total} jobs concluídos',{done,total:jobs.jobs.length})}>
     {jobs.jobs.map(job=><span key={job.id} className={`actions-progress-segment ${job.status==='completed'?job.conclusion||'neutral':job.status}`} title={job.name}/>)}
    </div>
    <ol className="actions-progress-stages" aria-label={t('Estágios do workflow')}>
     {jobs.jobs.map(job=><li key={job.id}><button onClick={open} title={job.name} className={job.status==='in_progress'?'current':''}><span className="actions-progress-dot"><Status item={job}/></span><span className="actions-progress-job-name">{job.name}</span><Status item={job}/></button></li>)}
    </ol>
    <div className="actions-progress-foot"><span>{t('{done} de {total} jobs concluídos',{done,total:jobs.jobs.length})}</span><span>{t('Jobs podem executar em paralelo.')}</span>{jobs.more&&<button onClick={open}>{t('Ver todos os jobs')}</button>}</div>
   </>:jobs.loading?<p className="actions-progress-message" role="status"><LoaderCircle size={13} className="spinning"/>{t('Carregando estágios…')}</p>:run&&!stale?<p className="actions-progress-message">{t('Os estágios aparecem quando o GitHub disponibilizar os jobs.')}</p>:!stale&&<p className="actions-progress-message">{context.waiting?t('O push pode não disparar um workflow. A espera termina em até dois minutos.'):t('Os estágios serão exibidos quando houver uma execução para acompanhar.')}</p>}
  </div>}
 </section>;
}
