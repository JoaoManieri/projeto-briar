// Painel do Smart Commit (no lugar do grafo): mostra o plano de commits sugerido para as alterações do
// WIP e deixa a pessoa editar tudo antes de executar. Nada é commitado sem o botão de confirmação; fechar
// ou cancelar não mexe no repositório. Arquivos excluídos do plano continuam no WIP.
import {useEffect,useMemo,useState} from 'react';
import {ArrowDown,ArrowLeft,ArrowUp,Check,ChevronDown,CircleAlert,Cpu,FileCode2,GitCommitHorizontal,Link2,LoaderCircle,LockKeyhole,Merge,RefreshCw,Scissors,Settings2,Sparkles,SplitSquareVertical,TriangleAlert,Undo2,X} from 'lucide-react';
import {createPortal} from 'react-dom';
import {api} from './api';
import {DiffCode} from './DiffCode';
import {t,tx} from './i18n';
import {COMMIT_TYPES,STAGES,TYPE_LABEL,atomicText,fallbackText,rationaleText,signalText,unitDiff,warningText,withPrefix,type CommitType,type ExecResult,type Group,type SmartCommitState,type Unit} from './smart-commit';

type Edit=Group&{key:string};
let seq=0;
const keyOf=()=>'k'+(++seq);
const short=(sha:string)=>sha.slice(0,7);
const base=(p:string)=>p.split('/').pop()||p;

function majorityType(units:Unit[]):CommitType{
  const count=new Map<CommitType,number>();for(const u of units)count.set(u.class.type,(count.get(u.class.type)||0)+u.additions+u.deletions+1);
  return [...count.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||'chore';
}

/** Resultado da execução: no painel e, depois que o modal fecha sozinho, na janela aberta pelo aviso. */
export function SmartCommitResult({result,failedLabel,closeLabel,onClose,onAnalyzeRest}:{result:ExecResult;failedLabel?:string;closeLabel:string;onClose:()=>void;onAnalyzeRest:()=>void}){
  return <div className="sc-result">
    <h2>{result.failed?<><TriangleAlert size={17} className="warn"/>{t('Execução interrompida')}</>:<><Check size={17} className="ok"/>{result.done.length===1?t('{n} commit criado',{n:1}):t('{n} commits criados',{n:result.done.length})}</>}</h2>
    {result.done.length>0&&<ol className="sc-done">{result.done.map(d=><li key={d.sha}><GitCommitHorizontal size={13}/><code>{short(d.sha)}</code><span>{d.subject}</span></li>)}</ol>}
    {result.failed&&<div className="inline-error"><b>{t('Falhou no commit {id}:',{id:failedLabel||result.failed.id})}</b> {result.failed.error==='cancelled'?t('cancelado'):result.failed.error}
      <p>{t('Os commits anteriores foram mantidos e nada foi desfeito automaticamente. As alterações restantes continuam no WIP.')}</p></div>}
    {result.warnings.map((w,i)=><p key={i} className="sc-warn"><TriangleAlert size={13}/>{warningText(w)}</p>)}
    <p className="muted small">{t('O Smart Commit não compila nem roda testes: confira se cada commit faz sentido sozinho antes de publicar.')}</p>
    <div className="sc-result-actions">
      {result.remaining.length>0&&<button className="btn primary sm" onClick={onAnalyzeRest}><Sparkles size={13}/>{t('Analisar o que sobrou ({n})',{n:result.remaining.length})}</button>}
      <button className="btn ghost sm" onClick={onClose}>{closeLabel}</button>
    </div>
  </div>;
}

export default function SmartCommitPanel({root,sc,branch,modal=false,onClose,onCommitted,onSettings,onDone}:{root:string;sc:SmartCommitState;branch:string|null;modal?:boolean;onClose:()=>void;onCommitted:()=>void;onSettings:()=>void;onDone?:(r:ExecResult)=>void}){
  const {analysis,progress,error}=sc;
  const [groups,setGroups]=useState<Edit[]>([]);
  const [excluded,setExcluded]=useState<string[]>([]);
  const [focus,setFocus]=useState<string|null>(null);
  const [picked,setPicked]=useState<Set<string>>(new Set());
  const [open,setOpen]=useState<Set<string>>(new Set());
  const [confirm,setConfirm]=useState(false);
  const [running,setRunning]=useState(false);
  const [result,setResult]=useState<ExecResult|null>(null);
  const [execError,setExecError]=useState('');
  const conventional=analysis?.options?.style!=='plain';

  // Abre o painel já analisando (ou reaproveita a análise da aba, se houver).
  useEffect(()=>{if(!sc.analysis&&!sc.progress)void sc.analyze();},[]); // eslint-disable-line react-hooks/exhaustive-deps
  // Plano novo: começa a edição do zero.
  useEffect(()=>{
    setGroups((analysis?.plan?.groups||[]).map(g=>({...g,key:keyOf()})));
    setExcluded(analysis?.plan?.excluded||[]);setPicked(new Set());setOpen(new Set());setConfirm(false);setExecError('');
    setFocus(analysis?.plan?.groups[0]?.units[0]||null);
    if(analysis)setResult(null);
  },[analysis]);

  // No modal, Esc fecha a confirmação ou o próprio modal (nunca no meio da execução).
  useEffect(()=>{if(!modal)return;const key=(e:KeyboardEvent)=>{if(e.key!=='Escape'||running)return;e.preventDefault();if(confirm)setConfirm(false);else onClose();};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[modal,running,confirm,onClose]);
  const units=useMemo(()=>new Map((analysis?.units||[]).map(u=>[u.id,u])),[analysis]);
  const idx=useMemo(()=>new Map(groups.map((g,i)=>[g.id,i])),[groups]);
  const selected=groups.filter(g=>g.selected&&g.units.length);
  const invalid=selected.filter(g=>!g.subject.trim()||g.subject.includes('\n'));
  const busy=running||!!progress;

  const patch=(key:string,p:Partial<Edit>)=>setGroups(list=>list.map(g=>g.key===key?{...g,...p}:g));
  const clean=(list:Edit[])=>list.filter(g=>g.units.length);
  function setType(g:Edit,type:CommitType){patch(g.key,{type,subject:withPrefix(g.subject,type,g.scope,conventional)});}
  function setScope(g:Edit,raw:string){const scope=raw.replace(/[^\w./-]/g,'').slice(0,24)||null;patch(g.key,{scope,subject:withPrefix(g.subject,g.type,scope,conventional)});}
  function move(i:number,d:number){setGroups(list=>{const n=[...list];const j=i+d;if(j<0||j>=n.length)return list;[n[i],n[j]]=[n[j],n[i]];return n;});}
  function mergeNext(i:number){setGroups(list=>{if(i+1>=list.length)return list;const a=list[i],b=list[i+1];const body=[a.body,b.body].filter(Boolean).join('\n');
    return [...list.slice(0,i),{...a,units:[...a.units,...b.units],body,dependsOn:[...new Set([...a.dependsOn,...b.dependsOn])].filter(x=>x!==a.id&&x!==b.id),rationale:a.rationale,splitFile:a.splitFile||b.splitFile},...list.slice(i+2)];});}
  function newGroup(ids:string[],from?:Edit):Edit{
    const us=ids.map(id=>units.get(id)!).filter(Boolean);const type=majorityType(us);const scope=from?.scope??null;
    return {id:'n'+keyOf(),key:keyOf(),name:us.length===1?base(us[0].path):type,type,scope,subject:from?withPrefix(from.subject,type,scope,conventional):withPrefix('',type,scope,true),body:'',units:ids,rationale:[],dependsOn:[],order:0,uncertainty:'medium',confidence:0,ambiguous:[],splitFile:false,selected:true,source:'rules'};
  }
  // Trechos marcados: para outro grupo, para um grupo novo ou para fora do plano (ficam no WIP).
  function movePicked(target:string){
    const ids=[...picked];if(!ids.length)return;
    setGroups(list=>{
      let from:Edit|undefined;
      let next=list.map(g=>{const keep=g.units.filter(id=>!picked.has(id));if(keep.length!==g.units.length&&!from)from=g;return keep.length===g.units.length?g:{...g,units:keep};});
      if(target==='new'){const at=next.findIndex(g=>g.key===from?.key);next.splice(at<0?next.length:at+1,0,newGroup(ids,from));}
      else if(target!=='exclude')next=next.map(g=>g.key===target?{...g,units:[...g.units,...ids]}:g);
      return clean(next);
    });
    setExcluded(list=>target==='exclude'?[...list.filter(id=>!picked.has(id)),...ids]:list.filter(id=>!picked.has(id)));
    setPicked(new Set());
  }
  function excludeGroup(g:Edit){setExcluded(list=>[...list,...g.units]);setGroups(list=>list.filter(x=>x.key!==g.key));}
  function include(id:string){setExcluded(list=>list.filter(x=>x!==id));setGroups(list=>{const u=units.get(id);const target=list.find(g=>g.units.some(x=>units.get(x)?.path===u?.path))||null;return target?list.map(g=>g===target?{...g,units:[...g.units,id]}:g):[...list,newGroup([id])];});}
  // Um commit só com tudo o que está marcado; os assuntos dos outros viram o corpo.
  function single(){
    if(selected.length<2)return;
    const first=selected[0];const body=selected.length>1?selected.map(g=>'- '+g.subject.replace(/^[a-z]+(\([^)]*\))?!?:\s*/,'')).join('\n'):first.body;
    const merged:Edit={...first,units:selected.flatMap(g=>g.units),body,dependsOn:[],rationale:[],splitFile:false,type:majorityType(selected.flatMap(g=>g.units.map(id=>units.get(id)!)).filter(Boolean))};
    merged.subject=withPrefix(first.subject,merged.type,merged.scope,conventional);
    setGroups(list=>[merged,...list.filter(g=>!selected.includes(g))]);
  }
  function togglePick(id:string){setPicked(s=>{const n=new Set(s);if(n.has(id))n.delete(id);else n.add(id);return n;});}

  async function execute(){
    if(!analysis)return;
    setRunning(true);setExecError('');
    try{
      const r=await api('smart-commit/execute',{snapshotId:analysis.snapshotId,groups:selected.map(g=>({id:g.id,subject:g.subject.trim(),body:g.body.trim(),units:g.units}))},undefined,root) as ExecResult;
      setConfirm(false);if(r.done.length)onCommitted();
      // Tudo certo: quem abriu o modal fecha a janela e mostra um aviso. Com falha, o resultado fica aqui.
      if(onDone&&!r.failed&&r.done.length){onDone(r);return;}
      setResult(r);
    }catch(e){setExecError((e as Error).message);setConfirm(false);}
    finally{setRunning(false);}
  }

  // Avisos de ordem: um commit marcado que depende (suspeita sintática) de outro que vem depois ou ficou de fora.
  const orderWarnings=(g:Edit)=>g.dependsOn.filter(d=>idx.has(d)).filter(d=>{const dep=groups[idx.get(d)!];return !dep.selected||idx.get(d)!>idx.get(g.id)!;});
  const focusUnit=focus?units.get(focus):null;
  const pickedFrom=groups.find(g=>g.units.some(id=>picked.has(id)));
  const engine=analysis?.engine;

  const unitRow=(id:string,g:Edit|null)=>{const u=units.get(id);if(!u)return null;const amb=g?.ambiguous.includes(id);return <div key={id} className={`sc-unit ${focus===id?'on':''}`}>
    {g&&<input type="checkbox" className="sc-pick" checked={picked.has(id)} onChange={()=>togglePick(id)} aria-label={t('Marcar {path} para mover',{path:u.path})}/>}
    <button className="sc-unit-main" onClick={()=>setFocus(id)} title={u.oldPath?`${u.oldPath} → ${u.path}`:u.path}>
      <FileCode2 size={13}/><span className="sc-unit-path">{u.path}</span>
      {u.type==='hunk'?<code className="sc-unit-loc">{u.symbol?.name||`@@ ${u.newStart}`}</code>:<span className="sc-unit-loc">{atomicText(u.reason||u.status)}</span>}
      {amb&&<span className="sc-flag warn" title={t('Classificação fraca: confira se esse trecho pertence a este commit')}>?</span>}
      {analysis?.engine.suspicious?.includes(id)&&<span className="sc-flag danger" title={t('O conteúdo tem texto que parece instrução para a IA: tratado só como dado, revise')}><TriangleAlert size={11}/></span>}
      <span className="sc-unit-type">{u.class.type}</span>
      <span className="numstat"><span className="plus">+{u.additions}</span><span className="minus">−{u.deletions}</span></span>
    </button>
    {!g&&<button className="btn ghost xs" onClick={()=>include(id)}><Undo2 size={11}/>{t('Incluir')}</button>}
  </div>;};

  const header=<header className="radar-header sc-header">
    {!modal&&<button className="btn ghost sm" onClick={onClose}><ArrowLeft size={14}/>{t('Grafo')}</button>}
    <h1><Sparkles size={18}/>Smart Commit</h1>
    <span className="sc-badge local" title={t('A análise e o modelo rodam neste computador. Nenhum código sai daqui.')}><LockKeyhole size={11}/>{t('100% local')}</span>
    {engine&&<span className={`sc-badge ${engine.kind==='ai'?'ai':''}`} title={engine.fallback.length?t('Usou o modo determinístico em parte: {why}',{why:engine.fallback.map(fallbackText).join('; ')}):undefined}>
      {engine.kind==='ai'?<><Cpu size={11}/>{engine.model?.name}</>:engine.model?<><TriangleAlert size={11}/>{t('Determinístico (o modelo falhou)')}</>:t('Determinístico')}{engine.fallback.length>0&&engine.kind==='ai'&&<span className="sc-badge-note">· {t('parcial')}</span>}{engine.cached&&<span className="sc-badge-note">· {t('cache')}</span>}
    </span>}
    <span className="grow"/>
    <div className="seg sc-scope" role="radiogroup" aria-label={t('O que analisar')}>
      {(['all','staged'] as const).map(s=><button key={s} role="radio" aria-checked={analysis?.scope===s} className={analysis?.scope===s?'on':''} disabled={busy} onClick={()=>{if(analysis?.scope!==s)void sc.analyze({scope:s});}}>{s==='all'?t('Todas as alterações'):t('Só as preparadas')}</button>)}
    </div>
    <button className="btn ghost sm" disabled={busy} onClick={()=>void sc.analyze({regenerate:true,scope:analysis?.scope})} title={t('Analisar de novo, sem usar o resultado guardado')}><RefreshCw size={13}/>{t('Regenerar')}</button>
    <button className="icon-btn" onClick={onSettings} title={t('Configurações da IA local')} aria-label={t('Configurações da IA local')}><Settings2 size={16}/></button>
    {modal&&<button className="icon-btn" onClick={onClose} title={t('Fechar')} aria-label={t('Fechar')}><X size={16}/></button>}
  </header>;

  if(progress&&(!analysis||progress.running))return <div className="radar-panel sc-panel">{header}<div className="empty sc-progress" role="status">
    <LoaderCircle size={22} className="spinning"/><b>{t(STAGES[progress.stage||'snapshot']||STAGES.snapshot)}</b>
    {progress.total?<span>{t('{done} de {total}',{done:progress.done||0,total:progress.total})}</span>:null}
    <button className="btn ghost sm" onClick={sc.cancel}><X size={13}/>{t('Cancelar análise')}</button>
    <p className="muted small">{t('A análise só lê o repositório: nada é alterado até você aprovar os commits.')}</p>
  </div></div>;

  if(!analysis)return <div className="radar-panel sc-panel">{header}<div className="empty">
    {error?<><CircleAlert size={22} className="danger"/><b>{error}</b></>:<Sparkles size={22}/>}
    <button className="btn primary sm" onClick={()=>void sc.analyze()}><Sparkles size={13}/>{t('Analisar alterações')}</button>
  </div></div>;

  if(result)return <div className="radar-panel sc-panel">{header}<div className="radar-scroll">
    <SmartCommitResult result={result} failedLabel={result.failed?String((idx.get(result.failed.id)??-1)+1||result.failed.id):undefined} closeLabel={modal?t('Fechar'):t('Voltar ao grafo')} onClose={()=>{sc.discard();onClose();}} onAnalyzeRest={()=>void sc.analyze()}/>
  </div></div>;

  if(analysis.empty||!analysis.plan)return <div className="radar-panel sc-panel">{header}<div className="empty"><Check size={22}/><b>{analysis.scope==='staged'?t('Nada preparado (stage) para analisar.'):t('Nenhuma alteração para analisar.')}</b>
    {analysis.notes.length>0&&<p className="muted small">{t('Submódulos ficam fora do Smart Commit: {paths}',{paths:analysis.notes.map(n=>n.path).join(', ')})}</p>}</div></div>;

  const plan=analysis.plan;
  const totals={files:new Set(selected.flatMap(g=>g.units.map(id=>units.get(id)?.path))).size,units:selected.reduce((s,g)=>s+g.units.length,0)};

  return <div className="radar-panel sc-panel">
    {header}
    <div className="sc-body">
      <div className="sc-plan">
        <dl className="radar-metrics sc-metrics">
          <div><dt>{t('Arquivos')}</dt><dd>{plan.summary.files}</dd></div>
          <div><dt>{t('Trechos')}</dt><dd>{plan.summary.units}</dd></div>
          <div><dt>{t('Linhas')}</dt><dd><span className="plus">+{plan.summary.additions}</span> <span className="minus">−{plan.summary.deletions}</span></dd></div>
          <div><dt>{t('Commits sugeridos')}</dt><dd>{groups.length}</dd></div>
        </dl>
        {plan.summaryText&&<p className="sc-summary-text"><Sparkles size={12}/>{plan.summaryText}</p>}
        {analysis.revert&&<p className="sc-note"><Undo2 size={13}/>{t('As alterações desfazem exatamente o último commit ({subject}).',{subject:analysis.revert.subject})}</p>}
        {analysis.history&&analysis.history.sample>0&&<p className="sc-note"><GitCommitHorizontal size={13}/>{t('Estilo adaptado a {n} commits do histórico: {style}, idioma {lang}.',{n:analysis.history.sample,style:analysis.options?.style==='plain'?t('mensagens livres'):'Conventional Commits',lang:analysis.options?.lang||'?'})}</p>}
        {engine&&engine.fallback.length>0&&<p className="sc-note warn"><TriangleAlert size={13}/>{t('Fallback determinístico: {why}',{why:engine.fallback.map(fallbackText).join('; ')})}</p>}
        {analysis.notes.length>0&&<p className="sc-note"><CircleAlert size={13}/>{t('Submódulos ficam fora do Smart Commit: {paths}',{paths:analysis.notes.map(n=>n.path).join(', ')})}</p>}

        {picked.size>0&&<div className="sc-movebar">
          <span>{picked.size===1?t('{n} trecho marcado',{n:1}):t('{n} trechos marcados',{n:picked.size})}</span>
          <select className="set-input" value="" onChange={e=>{if(e.target.value)movePicked(e.target.value);}} aria-label={t('Mover os trechos marcados')}>
            <option value="">{t('Mover para…')}</option>
            {groups.filter(g=>g!==pickedFrom||!g.units.every(id=>picked.has(id))).map(g=><option key={g.key} value={g.key}>{`#${idx.get(g.id)!+1} ${g.subject.slice(0,60)}`}</option>)}
            <option value="new">{t('Novo commit (dividir)')}</option>
            <option value="exclude">{t('Fora do plano (continua no WIP)')}</option>
          </select>
          <button className="btn ghost xs" onClick={()=>movePicked('new')}><Scissors size={11}/>{t('Dividir')}</button>
          <button className="btn ghost xs" onClick={()=>setPicked(new Set())}>{t('Desmarcar')}</button>
        </div>}

        <ol className="sc-groups">
          {groups.map((g,i)=>{const warn=orderWarnings(g);const isOpen=open.has(g.key);const files=[...new Set(g.units.map(id=>units.get(id)?.path))];
            return <li key={g.key} className={`sc-group ${g.selected?'':'off'} unc-${g.uncertainty}`}>
              <div className="sc-group-head">
                <input type="checkbox" checked={g.selected} onChange={()=>patch(g.key,{selected:!g.selected})} aria-label={t('Incluir o commit {n} na execução',{n:i+1})}/>
                <span className="sc-order">#{i+1}</span>
                <input className="sc-name" value={g.name} maxLength={60} onChange={e=>patch(g.key,{name:e.target.value})} aria-label={t('Nome do grupo')}/>
                <span className={`sc-badge unc ${g.uncertainty}`} title={t('Confiança da classificação: {n}%',{n:Math.round(g.confidence*100)})}>{g.uncertainty==='low'?t('confiável'):g.uncertainty==='medium'?t('revise'):t('incerto')}</span>
                <span className={`sc-badge ${g.source==='ai'?'ai':''}`}>{g.source==='ai'?t('IA'):t('regras')}</span>
                {g.splitFile&&<span className="sc-badge" title={t('Um mesmo arquivo foi dividido entre commits')}><SplitSquareVertical size={11}/>{t('arquivo dividido')}</span>}
                {g.dependsOn.filter(d=>idx.has(d)).map(d=><span key={d} className="sc-badge dep" title={t('Dependência suspeita (relação sintática, não comprovada)')}><Link2 size={11}/>{t('depende de #{n}',{n:idx.get(d)!+1})}</span>)}
                <span className="grow"/>
                <button className="icon-btn" disabled={i===0} onClick={()=>move(i,-1)} title={t('Subir')} aria-label={t('Subir')}><ArrowUp size={13}/></button>
                <button className="icon-btn" disabled={i===groups.length-1} onClick={()=>move(i,1)} title={t('Descer')} aria-label={t('Descer')}><ArrowDown size={13}/></button>
                <button className="icon-btn" disabled={i===groups.length-1} onClick={()=>mergeNext(i)} title={t('Juntar com o próximo')} aria-label={t('Juntar com o próximo')}><Merge size={13}/></button>
                <button className="icon-btn" onClick={()=>excludeGroup(g)} title={t('Tirar do plano (as alterações continuam no WIP)')} aria-label={t('Tirar do plano')}><X size={13}/></button>
              </div>
              <div className="sc-message">
                <select className="sc-type" value={g.type} onChange={e=>setType(g,e.target.value as CommitType)} aria-label={t('Tipo')} title={t(TYPE_LABEL[g.type])}>{COMMIT_TYPES.map(x=><option key={x} value={x}>{x}</option>)}</select>
                <input className="sc-scope-input" value={g.scope||''} placeholder={t('escopo')} onChange={e=>setScope(g,e.target.value)} aria-label={t('Escopo')}/>
                <input className={`sc-subject ${!g.subject.trim()?'bad':''}`} value={g.subject} maxLength={300} onChange={e=>patch(g.key,{subject:e.target.value.replace(/\n/g,' ')})} aria-label={t('Resumo do commit')}/>
                <span className={`counter ${g.subject.length>72?'over':''}`}>{g.subject.length}/72</span>
                <button className={`icon-btn ${isOpen?'on':''}`} onClick={()=>setOpen(s=>{const n=new Set(s);if(n.has(g.key))n.delete(g.key);else n.add(g.key);return n;})} title={t('Descrição e detalhes')} aria-expanded={isOpen}><ChevronDown size={14} className={isOpen?'flip':''}/></button>
              </div>
              {isOpen&&<div className="sc-details">
                <textarea rows={3} value={g.body} maxLength={9000} placeholder={t('Descrição (opcional)')} onChange={e=>patch(g.key,{body:e.target.value})} aria-label={t('Descrição do commit')}/>
                {g.rationale.length>0&&<ul className="sc-why">{g.rationale.map((r,k)=><li key={k}>{rationaleText(r)}</li>)}</ul>}
                <p className="muted small">{files.length===1?t('{n} arquivo',{n:1}):t('{n} arquivos',{n:files.length})} · {[...new Set(g.units.flatMap(id=>units.get(id)?.class.signals||[]))].slice(0,6).map(signalText).join(', ')}</p>
              </div>}
              {!isOpen&&g.rationale[0]&&<p className="sc-why-line">{rationaleText(g.rationale[0])}{g.rationale.length>1&&<span className="muted"> · +{g.rationale.length-1}</span>}</p>}
              {warn.length>0&&<p className="sc-warn"><TriangleAlert size={12}/>{t('Este commit parece depender de {list}, que vem depois ou está desmarcado.',{list:warn.map(d=>'#'+(idx.get(d)!+1)).join(', ')})}</p>}
              <div className="sc-units">{g.units.map(id=>unitRow(id,g))}</div>
            </li>;})}
        </ol>
        {excluded.length>0&&<section className="sc-excluded"><h3>{t('Fora do plano')} <span className="muted">· {t('continuam no WIP')}</span></h3>{excluded.map(id=>unitRow(id,null))}</section>}
      </div>
      <aside className="sc-preview">
        {focusUnit?<>
          <div className="sc-preview-head"><b title={focusUnit.path}>{focusUnit.path}</b>{focusUnit.oldPath&&<span className="muted small">{t('de {path}',{path:focusUnit.oldPath})}</span>}
            <span className="sc-preview-meta">{t(TYPE_LABEL[focusUnit.class.type])} · {Math.round(focusUnit.class.confidence*100)}%{focusUnit.class.signals.length>0&&<> · {focusUnit.class.signals.slice(0,4).map(signalText).join(', ')}</>}</span></div>
          {focusUnit.type==='file'&&<p className="sc-note"><FileCode2 size={13}/>{t('Vai inteiro num commit: {why}.',{why:atomicText(focusUnit.reason||focusUnit.status)})}</p>}
          {unitDiff(focusUnit)?<DiffCode text={unitDiff(focusUnit)}/>:<p className="muted small sc-pad">{focusUnit.binary?t('Arquivo binário: sem prévia.'):t('Sem prévia para esta alteração.')}</p>}
        </>:<p className="muted small sc-pad">{t('Clique num trecho para ver a alteração.')}</p>}
      </aside>
    </div>
    <footer className="sc-footer">
      {execError&&<span className="sc-error"><CircleAlert size={13}/>{execError} <button className="linkish" onClick={()=>void sc.analyze()}>{t('Analisar de novo')}</button></span>}
      {!execError&&<span className="muted small">{tx('<b>{n}</b> commits · {units} trechos em {files} arquivos',{n:selected.length,units:totals.units,files:totals.files})}{excluded.length>0&&<> · {t('{n} fora do plano',{n:excluded.length})}</>}</span>}
      <span className="grow"/>
      <button className="btn ghost sm" disabled={running} onClick={()=>{sc.discard();onClose();}}>{t('Cancelar')}</button>
      <button className="btn ghost sm" disabled={running||selected.length<2} onClick={single} title={t('Junta os commits marcados num só, para revisar antes de executar')}><Merge size={13}/>{t('Commit único')}</button>
      <button className="btn primary sm" disabled={running||!selected.length||invalid.length>0||!branch} onClick={()=>setConfirm(true)} title={!branch?t('HEAD destacado: crie uma branch antes de commitar.'):invalid.length?t('Todo commit precisa de um resumo.'):undefined}>
        <Check size={13}/>{selected.length===1?t('Criar {n} commit',{n:1}):t('Criar {n} commits',{n:selected.length})}</button>
    </footer>
    {confirm&&createPortal(<div className="backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!running)setConfirm(false);}}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="sc-confirm-title">
      <button className="modal-close icon-btn" aria-label={t('Fechar')} disabled={running} onClick={()=>setConfirm(false)}><X size={16}/></button>
      <h2 id="sc-confirm-title"><Sparkles size={17}/>{selected.length===1?t('Criar {n} commit em {branch}?',{n:1,branch:branch||'HEAD'}):t('Criar {n} commits em {branch}?',{n:selected.length,branch:branch||'HEAD'})}</h2>
      <ol className="sc-confirm-list">{selected.map(g=><li key={g.key}><code>{g.subject}</code><span className="muted small">{g.units.length===1?t('{n} trecho',{n:1}):t('{n} trechos',{n:g.units.length})}</span></li>)}</ol>
      <p className="modal-text">{t('Os commits são criados na ordem acima, só com os trechos de cada grupo. Hooks e assinatura do Git valem normalmente. O que ficar fora continua no WIP; o que você já tinha preparado (stage) e não entrou continua preparado.')}</p>
      <p className="modal-text muted small">{t('Antes de cada commit o GitBriar confere se o HEAD, o stage e os arquivos continuam como na análise. Se algo falhar, ele para, mantém os commits já criados e não desfaz nada sozinho.')}</p>
      <div className="modal-actions"><button className="btn ghost" disabled={running} onClick={()=>setConfirm(false)}>{t('Voltar')}</button><button className="btn primary" disabled={running} onClick={()=>void execute()}>{running?<><LoaderCircle size={13} className="spinning"/>{t('Criando commits…')}</>:t('Criar commits')}</button></div>
    </div></div>,document.body)}
  </div>;
}
