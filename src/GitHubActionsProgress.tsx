import {useEffect,useId,useMemo,useState} from 'react';
import {CheckCircle2,ChevronDown,ChevronUp,Clock,ExternalLink,GitCommitHorizontal,Globe,LoaderCircle,MinusCircle,TriangleAlert,XCircle} from 'lucide-react';
import {openIn,type Actions,type Provider} from './GitHubActions';
import {useActionsJobs,type Job} from './actions-jobs';
import {canShowProgress,currentStep,failed,focusJob,formatDuration,itemElapsed,jobFraction,progressContext,runElapsed,runHistory,runKey,type Run} from './actions-state';
import {api} from './api';
import {dateFormat,msg,relativeFormat,t} from './i18n';

// Barra flutuante do GitHub Actions sobre o grafo. Recolhida: estado, jobs, passo atual e tempo.
// Expandida: workflows do commit, estimativa pelo histórico da branch, passos do job em destaque e,
// quando um job falha, as últimas linhas do log.

type Tone='running'|'queued'|'success'|'failure'|'neutral'|'waiting';
const toneOf=(item:{status:string;conclusion:string|null})=>item.status!=='completed'?(item.status==='in_progress'?'running':'queued'):failed(item)?'failure':item.conclusion==='success'?'success':'neutral';
function StateIcon({tone,size=16}:{tone:Tone;size?:number}){
 if(tone==='running')return <LoaderCircle size={size} className="spinning ap-ic running" aria-hidden/>;
 if(tone==='success')return <CheckCircle2 size={size} className="ap-ic success" aria-hidden/>;
 if(tone==='failure')return <XCircle size={size} className="ap-ic failure" aria-hidden/>;
 if(tone==='neutral')return <MinusCircle size={size} className="ap-ic neutral" aria-hidden/>;
 return <Clock size={size} className={`ap-ic ${tone}`} aria-hidden/>;
}
function runLabel(run:Run){
 if(run.status==='queued'||run.status==='waiting'||run.status==='pending'||run.status==='requested')return t('na fila');
 if(run.status!=='completed')return t('em execução');
 if(run.conclusion==='success')return t('concluído');
 if(failed(run))return t('falhou');
 if(run.conclusion==='cancelled')return t('cancelado');
 return t('encerrado');
}
function ago(iso:string,now:number){
 const s=Math.round((Date.parse(iso)-now)/1000);
 for(const [unit,n] of [['day',86400],['hour',3600],['minute',60]] as [Intl.RelativeTimeFormatUnit,number][])if(Math.abs(s)>=n)return relativeFormat().format(Math.round(s/n),unit);
 return relativeFormat().format(0,'minute');
}
const EVENTS:Record<string,string>={push:'push',pull_request:'pull request',workflow_dispatch:msg('manual'),schedule:msg('agendado'),release:'release',merge_request_event:'merge request',web:msg('manual'),production:msg('produção'),preview:'preview'};

// Log do job que falhou: um pedido por job concluído (o servidor também guarda em cache).
type LogLine={text:string;kind:'error'|'warning'|'dim'|'normal'};
type LogState={lines:LogLine[];loading:boolean;error:string};
const logCache=new Map<string,LogLine[]>();
function useJobLog(root:string,run:Run|null,job:Job|null){
 const enabled=!!run&&!!job&&job.status==='completed'&&failed(job);
 const key=enabled?`${root}|${run!.repository}|${run!.id}|${run!.attempt}|${job!.id}`:'';
 const [state,setState]=useState<LogState>({lines:[],loading:false,error:''});
 useEffect(()=>{
  if(!enabled){setState({lines:[],loading:false,error:''});return;}
  const hit=logCache.get(key);if(hit){setState({lines:hit,loading:false,error:''});return;}
  const ctrl=new AbortController();setState({lines:[],loading:true,error:''});
  api('actions/job-log',{repository:run!.repository,id:run!.id,attempt:run!.attempt,job:job!.id},ctrl.signal,root)
   .then((r:{lines:LogLine[];pending:boolean})=>{if(ctrl.signal.aborted)return;if(!r.pending){logCache.set(key,r.lines);while(logCache.size>24)logCache.delete(logCache.keys().next().value!);}setState({lines:r.lines,loading:false,error:''});})
   .catch((e:Error)=>{if(!ctrl.signal.aborted)setState({lines:[],loading:false,error:e.message});});
  return()=>ctrl.abort();
 },[key]); // eslint-disable-line react-hooks/exhaustive-deps
 return state;
}

export default function GitHubActionsProgress({root,actions,head,branch,active,onOpen}:{root:string;actions:Actions;head:string|null;branch:string|null;active:boolean;onOpen:(sha:string|null,run?:string|null)=>void}){
 const [selected,setSelected]=useState(''),[collapsed,setCollapsed]=useState(true),[picked,setPicked]=useState<number|null>(null),uid=useId();
 const [now,setNow]=useState(Date.now());
 const view=actions.view;
 const context=progressContext(view?.runs||[],view?.repository||null,head,view?.branch||branch,view?.watches||[],now);
 // Sem escolha da pessoa: o que está rodando, senão o que falhou, senão o mais novo.
 const run=context.runs.find(r=>runKey(r)===selected)||context.runs.find(r=>r.status!=='completed')||context.runs.find(failed)||context.runs[0]||null;
 const available=canShowProgress(context,view?.hasWorkflows??null);
 // Os jobs alimentam também a barra recolhida (segmentos e passo atual). Execução concluída: uma leitura só.
 const jobs=useActionsJobs(root,run,1,active&&available);
 const live=!!run&&run.status!=='completed'||!run&&context.waiting;
 useEffect(()=>{if(!active||!live)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[active,live]);
 useEffect(()=>{setPicked(null);},[run?.id,run?.attempt]);
 const history=useMemo(()=>run?runHistory(view?.runs||[],run):null,[view?.runs,run]);
 const focus=jobs.jobs.find(j=>j.id===picked)||focusJob(jobs.jobs);
 const log=useJobLog(root,run,!collapsed?focus:null);
 const stale=actions.error||view?.error?.message||jobs.error;
 if(!active||!view?.repository||!available)return null;

 const open=()=>onOpen(context.sha,run?runKey(run):null);
 const sha8=context.sha?.slice(0,8)||'—';
 const total=jobs.jobs.length,done=jobs.jobs.filter(j=>j.status==='completed').length;
 const broken=jobs.jobs.find(failed)||null;
 const active1=jobs.jobs.find(j=>j.status==='in_progress')||null;
 const where=broken||active1;const whereStep=where?currentStep(where.steps):null;
 const others=context.runs.length-1;
 const tone:Tone=run?toneOf(run):'waiting';
 const ms=run?runElapsed(run,now):null;

 const toggle=<button className="ap-toggle" aria-label={collapsed?t('Expandir detalhes'):t('Recolher detalhes')} aria-expanded={!collapsed} aria-controls={uid} onClick={()=>setCollapsed(v=>!v)}>{collapsed?<ChevronUp size={16}/>:<ChevronDown size={16}/>}</button>;

 // Sem execução ainda: espera depois do push, com contagem regressiva até desistir.
 if(!run){
  const left=context.until?Math.max(0,Math.ceil((context.until-now)/1000)):null;
  return <section className="actions-progress is-collapsed" aria-label={t('Progresso do CI/CD')}>
   <div className="ap-head">
    <StateIcon tone={stale?'neutral':'waiting'} size={18}/>
    <span className="ap-title"><b>{stale?t('Status indisponível'):context.waiting?(view.provider==='gitlab'&&view.hasPipelines!==false?t('Aguardando o GitLab'):view.hasPipelines===false&&view.deploys?.length?t('Aguardando a Vercel'):t('Aguardando o GitHub')):t('Nenhuma execução encontrada')}</b><span className="mono">{branch||view.branch||'—'} · {t('push de {sha}',{sha:sha8})}</span></span>
    <span className="ap-wait-bar" aria-hidden/>
    {context.waiting&&left!=null&&<><span className="ap-muted ap-wide">{view.provider==='github'&&view.hasPipelines!==false?t('nenhum workflow iniciou ainda · desiste em'):t('nada começou ainda · desiste em')}</span><span className="mono ap-count">{Math.floor(left/60)}:{String(left%60).padStart(2,'0')}</span></>}
   </div>
  </section>;
 }

 const segments=total?jobs.jobs.map(job=>{const k=toneOf(job);return <span key={job.id} className={`ap-seg ${k}`} title={job.name}>{k==='running'&&<span style={{width:`${Math.max(8,jobFraction(job)*100)}%`}}/>}</span>;}):<span className={`ap-seg ${tone}`}>{tone==='running'&&<span style={{width:'30%'}}/>}</span>;

 return <section className={`actions-progress ${collapsed?'is-collapsed':''} tone-${tone}`} aria-label={t('Progresso do CI/CD')}>
  <div className="ap-head">
   <StateIcon tone={tone} size={18}/>
   <span className="ap-title"><b className={tone}>{run.workflow} · {runLabel(run)}</b><span className="mono">{run.branch||branch||'—'} · {sha8}</span></span>
   <span className="ap-segs" role="progressbar" aria-label={t('Jobs concluídos')} aria-valuemin={0} aria-valuemax={total||1} aria-valuenow={done} aria-valuetext={total?t('{done} de {total} jobs concluídos',{done,total}):runLabel(run)}>{segments}</span>
   {broken?<span className="mono ap-count failure">{t('{job} falhou',{job:broken.name})}</span>:total>0&&<span className="mono ap-count">{t('{done}/{total} jobs',{done,total})}</span>}
   {run.status==='completed'&&!broken?<><span className="ap-sep ap-mid" aria-hidden/><span className="ap-muted ap-mid">{t('terminou {when}',{when:ago(run.updated,now)})}</span></>
    :where&&<><span className="ap-sep ap-mid" aria-hidden/><span className="ap-step ap-mid" title={`${where.name} › ${whereStep?.name||''}`}><span className="ap-muted">{where.name}{whereStep?' ›':''}</span> {whereStep?.name}</span></>}
   <span className="ap-sep" aria-hidden/><span className="mono ap-time">{formatDuration(ms)}</span>
   {context.previous?<span className="ap-pill warn ap-wide" title={t('O commit atual ainda não tem execução.')}><TriangleAlert size={12}/>{t('commit anterior')}</span>
    :others>0&&<span className="ap-pill ap-wide">{others===1?t('+{n} workflow',{n:1}):t('+{n} workflows',{n:others})}</span>}
   {toggle}
  </div>

  {!collapsed&&<div id={uid} className="ap-body">
   <div className="ap-row">
    <div className="ap-tabs" role="group" aria-label={t('Workflows deste commit')}>
     {context.runs.map(item=><button key={runKey(item)} aria-pressed={runKey(item)===runKey(run)} onClick={()=>setSelected(runKey(item))} title={`${item.workflow} · ${t('Tentativa {n}',{n:item.attempt})}`}><StateIcon tone={toneOf(item)} size={14}/>{item.workflow}<span className="mono ap-faint">{formatDuration(runElapsed(item,now))}</span></button>)}
    </div>
    <span className="grow"/>
    <span className="ap-meta"><GitCommitHorizontal size={14}/><span className="mono">{sha8}</span>· {run.actor?t('{event} por {actor}',{event:(EVENTS[run.event]?t(EVENTS[run.event]):run.event||t('execução')),actor:run.actor}):(EVENTS[run.event]?t(EVENTS[run.event]):run.event||t('execução'))} {(!run.provider||run.provider==='github')&&<>· {t('tentativa {n}',{n:run.attempt})}</>}</span>
    <button className="ap-btn" onClick={open}>{t('Ver execução')}</button>
    {run.site&&<a className="ap-btn icon" href={run.site} target="_blank" rel="noreferrer" title={t('Abrir o site')} aria-label={t('Abrir o site')}><Globe size={14}/></a>}
    {run.url&&<a className="ap-btn icon" href={run.url} target="_blank" rel="noreferrer" title={openIn(run.provider)} aria-label={openIn(run.provider)}><ExternalLink size={14}/></a>}
   </div>

   {stale&&<p className="ap-warning" role="status"><TriangleAlert size={12}/>{stale}{jobs.loaded?' · '+t('Resultados desatualizados'):''}<button className="btn ghost xs" onClick={jobs.refresh} disabled={jobs.loading}>{t('Tentar novamente')}</button></p>}

   <Summary run={run} jobs={jobs.jobs} history={history} ms={ms} now={now}/>

   {total>0&&focus?<div className="ap-grid">
    <JobCard job={focus} now={now} log={log} provider={run.provider||'github'}/>
    <div className="ap-card ap-jobs">
     <div className="ap-jobs-head"><span>{t('Jobs')}</span><span className="ap-faint">{t('passos · duração')}</span></div>
     {jobs.jobs.map(job=>{const steps=job.steps.length,ok=job.steps.filter(s=>s.status==='completed').length,sel=job.id===focus.id;
      return <button key={job.id} aria-pressed={sel} className={`${sel?'on':''} ${failed(job)?'bad':''}`} onClick={()=>setPicked(job.id)}>
       <StateIcon tone={toneOf(job)} size={15}/><span className="ap-job-name">{job.name}</span>
       <span className="mono ap-muted">{steps?`${ok}/${steps}`:'—'}</span><span className="mono ap-job-time">{job.started?formatDuration(itemElapsed(job,now)):'—'}</span>
      </button>;})}
     {jobs.more&&<button className="ap-more" onClick={open}>{t('Ver todos os jobs')}</button>}
    </div>
   </div>
   :jobs.loading?<p className="ap-message" role="status"><LoaderCircle size={13} className="spinning"/>{t('Carregando estágios…')}</p>
   :!stale&&<p className="ap-message">{!run.provider||run.provider==='github'?t('Os estágios aparecem quando o GitHub disponibilizar os jobs.'):t('Os jobs aparecem quando o serviço disponibilizar.')}</p>}
  </div>}
 </section>;
}

// Resumo: tempo corrido, estimativa pela média das execuções com sucesso, contagem de jobs por estado e histórico.
function Summary({run,jobs,history,ms,now}:{run:Run;jobs:Job[];history:ReturnType<typeof runHistory>|null;ms:number|null;now:number}){
 const avg=history?.average??null,running=run.status!=='completed',bad=failed(run);
 const scale=Math.max(avg||0,ms||0)||1;
 const fill=running?(avg?Math.min(100,(ms||0)/scale*100):Math.min(92,30+jobs.filter(j=>j.status==='completed').length/(jobs.length||1)*60)):100;
 const marker=avg&&running?Math.min(100,avg/scale*100):null;
 const counts:[string,number,string][]=[
  ['success',jobs.filter(j=>j.status==='completed'&&j.conclusion==='success').length,t('concluído')],
  ['failure',jobs.filter(failed).length,t('falhou')],
  ['running',jobs.filter(j=>j.status==='in_progress').length,t('em execução')],
  ['queued',jobs.filter(j=>j.status!=='completed'&&j.status!=='in_progress').length,t('na fila')],
  ['neutral',jobs.filter(j=>j.status==='completed'&&!failed(j)&&j.conclusion!=='success').length,t('ignorado')],
 ];
 let note='';
 if(running&&avg){const left=avg-(ms||0);note=left>60000?t('termina em ~{n} min',{n:Math.round(left/60000)}):left>0?t('termina em menos de 1 min'):t('passou da média');}
 else if(bad&&history){note=history.lastFailure?t('primeira falha desde {date}',{date:dateFormat({day:'numeric',month:'short'}).format(new Date(history.lastFailure.created))}):history.previous.length?t('primeira falha nas últimas {n}',{n:history.previous.length+1}):'';}
 const prev=history?.previous||[],bars=[...prev].reverse(),max=Math.max(...bars.map(r=>runElapsed(r)||0),ms||0,1);
 return <div className="ap-card ap-summary">
  <div className="ap-sum-main">
   <div className="ap-sum-line"><span className="mono ap-big">{formatDuration(ms)}</span>
    <span className="ap-muted">{running?(avg?t('de ~{d} estimados',{d:formatDuration(avg)}):t('rodando')):bad?(avg?t('até falhar · média {d}',{d:formatDuration(avg)}):t('até falhar')):avg?t('média {d}',{d:formatDuration(avg)}):t('no total')}</span>
    <span className="grow"/>{note&&<span className="ap-note">{note}</span>}</div>
   <div className="ap-track" aria-hidden><span className={`ap-fill ${bad?'failure':running?'running':run.conclusion==='success'?'success':'neutral'}`} style={{width:`${fill}%`}}/>{marker!=null&&<span className="ap-marker" style={{left:`${marker}%`}}/>}</div>
   <div className="ap-counts">{counts.filter(([,n])=>n>0).map(([k,n,label])=><span key={k}><i className={k}/>{n} {label}</span>)}</div>
  </div>
  {prev.length>0&&<><span className="ap-vsep" aria-hidden/>
   <div className="ap-history">
    <span className="ap-bars" aria-hidden>
     {bars.map(r=><span key={runKey(r)} className={`ap-bar ${toneOf(r)}`} style={{height:`${Math.max(30,(runElapsed(r)||0)/max*100)}%`}} title={`${dateFormat({dateStyle:'short',timeStyle:'short'}).format(new Date(r.created))} · ${formatDuration(runElapsed(r))}`}/>)}
     <span className={`ap-bar current ${toneOf(run)}`} style={{height:`${Math.max(30,(ms||0)/max*100)}%`}}>{running&&<span style={{height:`${avg?Math.min(100,(ms||0)/avg*100):50}%`}}/>}</span>
    </span>
    <span className="ap-hist-text"><b>{t('Últimas {n} em {branch}',{n:prev.length+1,branch:run.branch})}</b>
     <span>{bad&&history&&history.successes===prev.length?t('As {n} anteriores passaram: a falha começou neste commit.',{n:prev.length})
      :avg?t('{ok} de {n} com sucesso · média {d}',{ok:history!.successes,n:prev.length,d:formatDuration(avg)}):t('{ok} de {n} com sucesso',{ok:history!.successes,n:prev.length})}</span></span>
   </div></>}
 </div>;
}

// Jobs do GitLab e o build da Vercel não têm passos: o log do que falhou aparece direto no card.
function JobCard({job,now,log,provider}:{job:Job;now:number;log:LogState;provider:Provider}){
 const step=currentStep(job.steps),idx=step?job.steps.indexOf(step)+1:0,n=job.steps.length,bad=failed(job),running=job.status==='in_progress';
 const title=bad&&step?t('{job} falhou em “{step}”',{job:job.name,step:step.name}):job.name;
 const sub=bad?(step?t('Passo {i} de {n} · após {d}',{i:idx,n,d:formatDuration(itemElapsed(job,now))}):t('Falhou após {d}',{d:formatDuration(itemElapsed(job,now))}))
  :running?(step?t('Passo {i} de {n} · {d} rodando',{i:idx,n,d:formatDuration(itemElapsed(job,now))}):t('{d} rodando',{d:formatDuration(itemElapsed(job,now))}))
  :job.status==='completed'?(n?t('{n} passos · {d}',{n,d:formatDuration(itemElapsed(job,now))}):t('Duração: {duration}',{duration:formatDuration(itemElapsed(job,now))})):t('Na fila');
 const logView=log.loading?<p className="ap-message"><LoaderCircle size={13} className="spinning"/>{t('Lendo o log…')}</p>
  :log.error?<p className="ap-message">{t('Não foi possível ler o log: {error}',{error:log.error})}</p>
  :log.lines.length>0&&<div className="ap-log" role="log" aria-label={t('Últimas linhas do log')}>{log.lines.map((l,i)=><div key={i} className={l.kind}>{l.text}</div>)}</div>;
 const where=provider==='gitlab'?{full:t('Log completo no GitLab'),live:t('Ver ao vivo no GitLab')}:provider==='vercel'?{full:t('Log completo na Vercel'),live:t('Ver ao vivo na Vercel')}:{full:t('Log completo no GitHub'),live:t('Ver ao vivo no GitHub')};
 return <div className={`ap-card ap-job ${bad?'bad':''}`}>
  <div className="ap-job-head"><StateIcon tone={toneOf(job)} size={18}/><span className="ap-title"><b>{title}</b><span>{sub}</span></span>
   {job.url&&<a className={`ap-btn ${bad?'danger':''}`} href={job.url} target="_blank" rel="noreferrer"><ExternalLink size={14}/>{bad?where.full:running?where.live:openIn(provider)}</a>}</div>
  {n>0?<ol className="ap-steps" aria-label={t('Passos do job {job}',{job:job.name})}>
   {job.steps.map(s=>{const k=toneOf(s),cur=s===step;return [
    <li key={s.number} className={`${cur?'cur '+k:''} ${k==='queued'||k==='neutral'?'dim':''}`}><StateIcon tone={k} size={14}/><span className="ap-step-name">{s.name}</span>{s.started&&<span className="mono ap-muted">{formatDuration(itemElapsed(s,now))}</span>}</li>,
    cur&&bad?<li key={s.number+'log'} className="ap-log-row">{logView}</li>:null];})}
  </ol>:bad?<div className="ap-log-row">{logView}</div>:provider==='github'&&<p className="ap-message">{t('O GitHub ainda não informou os passos deste job.')}</p>}
  {running&&<p className="ap-faint ap-foot">{t('Se um passo falhar, as últimas linhas do log aparecem aqui.')}</p>}
 </div>;
}
