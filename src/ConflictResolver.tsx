// Tela de resolução de conflitos de um arquivo. Cada trecho em conflito vira um cartão com os dois lados
// (e a base, quando o Git tem), saídas rápidas (sua, recebida, as duas), a montagem por linha ou por
// palavra, a sugestão da IA local e a edição livre do resultado. Também dá para editar o arquivo inteiro
// ou abrir num editor ou ferramenta de merge de fora. Nada é gravado até "Salvar e marcar resolvido".
import {useEffect,useMemo,useRef,useState,type KeyboardEvent,type ReactNode} from 'react';
import {ArrowDown,ArrowUp,Check,ChevronDown,Combine,ExternalLink,FileCode2,Layers,LoaderCircle,PencilLine,RotateCcw,Sparkles,TriangleAlert,Undo2,Wand2,X} from 'lucide-react';
import {msg,t,tx} from './i18n';
import type {MenuItem,MenuTrigger} from './ContextMenu';
import {buildFile,compose,emptyState,fillState,hasMarkers,pieces,quickLines,readConflict,suggest,type ChoiceState,type Grain,type Hunk,type Piece,type Quick,type Segment} from './conflict-merge';

type View={path:string;text:string|null;diff3:string|null;binary:boolean;tooLarge:boolean;missing:boolean;deleted:'ours'|'theirs'|null;ai:boolean;tools:{configured:string|null;available:string[]}};
type How=Quick|'compose'|'ai'|'manual';
type Res={how:How;lines:string[];note?:string;conf?:'high'|'medium'|'low';model?:string|null};
type Cmp={grain:Grain;states:ChoiceState[]};
type Props={
  path:string;ours:string;theirs:string;busy:boolean;
  call:(route:string,body?:unknown,signal?:AbortSignal)=>Promise<any>;
  onResolve:(side:'ours'|'theirs'|'content'|'mark',content?:string)=>void;
  onRefresh:()=>Promise<void>|void;onSettings:()=>void;onToast:(text:string)=>void;onError:(text:string)=>void;
  openMenu:(e:MenuTrigger,title:string,items:MenuItem[])=>void;
};

const HOW_LABEL:Record<How,string>={ours:msg('Sua versão'),theirs:msg('Versão recebida'),both:msg('As duas (sua primeiro)'),'both-rev':msg('As duas (recebida primeiro)'),compose:msg('Montado por você'),ai:msg('Sugestão da IA'),manual:msg('Editado à mão')};
const TOOL_NAME:Record<string,string>={vscode:'VS Code',meld:'Meld',kdiff3:'KDiff3',p4merge:'P4Merge',smerge:'Sublime Merge',bc:'Beyond Compare',bc3:'Beyond Compare',bc4:'Beyond Compare',winmerge:'WinMerge',tortoisemerge:'TortoiseMerge',opendiff:'FileMerge',araxis:'Araxis Merge',diffmerge:'DiffMerge',codecompare:'Code Compare',gvimdiff:'gVim',tkdiff:'TkDiff',xxdiff:'xxdiff',diffuse:'Diffuse',guiffy:'Guiffy',deltawalker:'DeltaWalker',ecmerge:'ECMerge',examdiff:'ExamDiff'};
const toolName=(id:string)=>TOOL_NAME[id]||id;
const isTyping=(el:EventTarget|null)=>el instanceof HTMLElement&&(el.isContentEditable||['TEXTAREA','INPUT','SELECT'].includes(el.tagName));

export function ConflictResolver(props:Props){
  const {path,call}=props;
  const [view,setView]=useState<View|null>(null);
  const [loadError,setLoadError]=useState('');
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    const c=new AbortController();setLoadError('');
    call('conflict',{path},c.signal).then(v=>setView(v)).catch(e=>{if(e.name!=='AbortError')setLoadError(e.message);});
    return()=>c.abort();
  },[path,reload]);
  if(loadError)return <div className="cr-empty"><TriangleAlert size={16}/><p>{loadError}</p><button className="btn ghost sm" onClick={()=>setReload(x=>x+1)}><RotateCcw size={13}/>{t('Tentar de novo')}</button></div>;
  if(!view)return <div className="cr-empty" role="status"><LoaderCircle size={16} className="spinning"/><p>{t('Carregando o conflito…')}</p></div>;
  if(view.text===null||!hasMarkers(view.text))return <Special {...props} view={view} onReload={()=>setReload(x=>x+1)}/>;
  return <Resolver key={reload} {...props} view={view as View&{text:string}} onReload={()=>setReload(x=>x+1)}/>;
}

// Arquivo sem trechos para escolher: binário, grande demais, apagado de um lado ou já sem marcadores.
function Special({view,ours,theirs,busy,onResolve,onReload,...props}:Props&{view:View;onReload:()=>void}){
  const external=useExternal({...props,ours,theirs,busy,onResolve,view,onReload});
  const why=view.deleted==='theirs'?t('A versão recebida ({branch}) apagou este arquivo, e a sua versão o alterou.',{branch:theirs})
    :view.deleted==='ours'?t('A sua versão ({branch}) apagou este arquivo, e a versão recebida o alterou.',{branch:ours})
    :view.binary?t('Arquivo binário: não dá para combinar por trechos. Escolha um dos lados inteiro.')
    :view.tooLarge?t('Arquivo maior que 250 KB: escolha um dos lados ou resolva num editor.')
    :view.text!==null?t('O arquivo não tem mais marcadores de conflito. Se o conteúdo está certo, marque como resolvido.')
    :t('Não deu para ler o arquivo do disco. Escolha um dos lados.');
  const keep=view.deleted==='theirs'?'ours':'theirs',drop=keep==='ours'?'theirs':'ours';
  return <div className="cr-special">
    <div className="cr-special-card">
      <TriangleAlert size={18}/>
      <p>{why}</p>
      <div className="cr-special-acts">
        {view.deleted?<>
          <button className={`btn ${keep} sm`} disabled={busy} onClick={()=>onResolve(keep)}>{t('Manter o arquivo')}</button>
          <button className="btn danger sm" disabled={busy} onClick={()=>onResolve(drop)}>{t('Apagar o arquivo')}</button>
        </>:view.text!==null&&!view.binary?<button className="btn primary sm" disabled={busy} onClick={()=>onResolve('mark')}><Check size={13}/>{t('Marcar resolvido')}</button>:<>
          <button className="btn ours sm" disabled={busy} onClick={()=>onResolve('ours')}>{t('Usar a sua ({branch})',{branch:ours})}</button>
          <button className="btn theirs sm" disabled={busy} onClick={()=>onResolve('theirs')}>{t('Usar a recebida ({branch})',{branch:theirs})}</button>
        </>}
        {!view.deleted&&external.button}
      </div>
    </div>
    {external.banner}
    {view.text!==null&&!view.binary&&<pre className="cr-plain">{view.text}</pre>}
  </div>;
}

// Editor externo e git mergetool, com o aviso enquanto a pessoa trabalha fora.
function useExternal({path,call,busy,onResolve,onRefresh,onToast,onError,openMenu,view,onReload,beforeOpen}:Props&{view:View;onReload:()=>void;beforeOpen?:()=>Promise<void>}){
  const [state,setState]=useState<null|{kind:'editor'}|{kind:'tool';tool:string;abort:AbortController}>(null);
  useEffect(()=>()=>{if(state?.kind==='tool')state.abort.abort();},[state]);
  async function editor(){
    try{await beforeOpen?.();await call('conflict/editor',{path});setState({kind:'editor'});}
    catch(e){onError((e as Error).message);}
  }
  async function tool(id:string){
    const abort=new AbortController();setState({kind:'tool',tool:id,abort});
    try{
      const r=await call('conflict/mergetool',{path,tool:id},abort.signal);
      setState(null);
      if(r.resolved){onToast(r.markers?t('O {tool} marcou {path} como resolvido, mas o arquivo ainda tem marcadores de conflito. Confira antes do commit.',{tool:toolName(id),path}):t('{path} resolvido no {tool}.',{path,tool:toolName(id)}));await onRefresh();}
      else{onToast(t('O {tool} fechou e {path} continua em conflito.',{tool:toolName(id),path}));onReload();}
    }catch(e){setState(null);if(!abort.signal.aborted)onError((e as Error).message);}
  }
  const tools=view.tools.available;
  const items:MenuItem[]=[
    {label:t('Abrir no editor do sistema'),icon:<FileCode2 size={14}/>,run:()=>void editor()},
    ...(tools.length?['sep' as const,...tools.map(id=>({label:t('Resolver no {tool}',{tool:toolName(id)}),icon:<Combine size={14}/>,hint:id===view.tools.configured?t('padrão'):undefined,run:()=>void tool(id)}))]
      :[{label:t('Nenhuma ferramenta de merge encontrada'),disabled:true,title:t('Instale uma (Meld, KDiff3, VS Code…) ou configure merge.tool no Git.')}]),
  ];
  const button=<button className="btn ghost sm" disabled={busy||!!state} onClick={e=>openMenu(e,t('Resolver fora do GitBriar'),items)} aria-haspopup="menu"><ExternalLink size={13}/>{t('Abrir fora')}<ChevronDown size={12}/></button>;
  const banner=state&&<div className="cr-external" role="status">
    {state.kind==='tool'?<><LoaderCircle size={14} className="spinning"/><span>{t('Esperando o {tool} fechar. Resolva lá, salve e feche a janela.',{tool:toolName(state.tool)})}</span><span className="grow"/>
      <button className="btn ghost xs" onClick={()=>{state.abort.abort();setState(null);}}>{t('Parar de esperar')}</button></>
    :<><ExternalLink size={14}/><span>{t('Aberto no editor do sistema. Resolva lá, salve o arquivo e volte aqui.')}</span><span className="grow"/>
      <button className="btn ghost xs" onClick={()=>{setState(null);onReload();}}><RotateCcw size={12}/>{t('Recarregar o arquivo')}</button>
      <button className="btn primary xs" disabled={busy} onClick={()=>{setState(null);onResolve('mark');}}><Check size={12}/>{t('Marcar resolvido')}</button></>}
  </div>;
  return {button,banner};
}

function Resolver(props:Props&{view:View&{text:string};onReload:()=>void}){
  const {path,ours:oursLabel,theirs:theirsLabel,busy,call,view}=props;
  // Texto de onde saem os trechos: o arquivo do disco ou o que a pessoa deixou na edição do arquivo inteiro.
  const [override,setOverride]=useState<string|null>(null);
  const {segments,withBase}=useMemo(()=>override!==null?readConflict(override,null):readConflict(view.text,view.diff3),[override,view]);
  const hunks=useMemo(()=>segments.flatMap((s,i)=>s.type==='conflict'?[{hunk:s.hunk,at:i}]:[]),[segments]);
  const total=hunks.length;
  const [res,setRes]=useState<Record<number,Res>>({});
  const [cmp,setCmp]=useState<Record<number,Cmp>>({});
  const [active,setActive]=useState(0);
  const [showBase,setShowBase]=useState(false);
  const [editing,setEditing]=useState<Record<number,boolean>>({});
  const [fileText,setFileText]=useState<string|null>(null);
  const [aiBusy,setAiBusy]=useState<{k:number;batch?:{done:number;total:number}}|null>(null);
  const [aiNote,setAiNote]=useState<Record<number,{text:string;settings?:boolean}>>({});
  const aiAbort=useRef<AbortController|null>(null);
  const cards=useRef<(HTMLElement|null)[]>([]);
  const results=hunks.map((_,k)=>res[k]?.lines);
  const done=results.filter(Boolean).length;
  const dirty=done>0||override!==null;
  const suggestions=useMemo(()=>hunks.map(h=>suggest(h.hunk)),[hunks]);
  const safePending=suggestions.filter((s,k)=>s?.safe&&!res[k]).length;
  const labels={ours:oursLabel,theirs:theirsLabel};
  const current=()=>fileText!==null?fileText:buildFile(segments,results,labels);
  const external=useExternal({...props,beforeOpen:async()=>{if(dirty)await call('conflict/write',{path,content:current()});}});
  useEffect(()=>()=>aiAbort.current?.abort(),[]);

  function focus(k:number,scroll=true){
    const n=Math.max(0,Math.min(total-1,k));setActive(n);
    if(scroll)requestAnimationFrame(()=>cards.current[n]?.scrollIntoView({block:'nearest',behavior:'smooth'}));
  }
  function nextPending(from=active){for(let i=1;i<=total;i++){const k=(from+i)%total;if(!res[k])return k;}return -1;}
  function setResult(k:number,r:Res|null,advance=false){
    setRes(prev=>{const next={...prev};if(r)next[k]=r;else delete next[k];return next;});
    if(r&&advance){const n=(()=>{for(let i=1;i<total;i++){const j=(k+i)%total;if(!res[j]&&j!==k)return j;}return -1;})();if(n>=0)focus(n);}
  }
  function quick(k:number,how:Quick){setCmp(c=>{const n={...c};delete n[k];return n;});setEditing(e=>({...e,[k]:false}));setResult(k,{how,lines:quickLines(hunks[k].hunk,how)},true);}
  function undo(k:number){setCmp(c=>{const n={...c};delete n[k];return n;});setEditing(e=>({...e,[k]:false}));setAiNote(a=>{const n={...a};delete n[k];return n;});setResult(k,null);}
  function edit(k:number){
    if(!res[k])setResult(k,{how:'manual',lines:quickLines(hunks[k].hunk,'both')});
    setEditing(e=>({...e,[k]:true}));
    requestAnimationFrame(()=>cards.current[k]?.querySelector('textarea')?.focus());
  }
  function openCompose(k:number){
    if(cmp[k]){setCmp(c=>{const n={...c};delete n[k];return n;});return;}
    const h=hunks[k].hunk,small=h.ours.length<=40&&h.theirs.length<=40;
    const grain:Grain=small&&pieces(h.ours,h.theirs,'word')?'word':'line';
    startCompose(k,grain);
  }
  function startCompose(k:number,grain:Grain){
    const h=hunks[k].hunk,list=pieces(h.ours,h.theirs,grain);
    if(!list){props.onError(t('Este trecho é grande demais para montar por palavras. Use a montagem por linhas.'));return;}
    const r=res[k];
    const states=list.filter(p=>p.kind==='choice').map(p=>{
      const c=p as Extract<Piece,{kind:'choice'}>;
      if(r?.how==='ours'||r?.how==='theirs')return fillState(c,grain,r.how);
      if(r?.how==='both'||r?.how==='both-rev'){const s=fillState(c,grain,'ours');return {...s,theirs:s.theirs.map(()=>true),first:r.how==='both'?'ours' as const:'theirs' as const};}
      return emptyState(c,grain);
    });
    setCmp(c=>({...c,[k]:{grain,states}}));
    setEditing(e=>({...e,[k]:false}));
    const lines=compose(list,grain,states);
    if(lines)setResult(k,{how:'compose',lines});else if(r)setResult(k,null);
  }
  function updateCompose(k:number,states:ChoiceState[]){
    const c=cmp[k];if(!c)return;
    const h=hunks[k].hunk,list=pieces(h.ours,h.theirs,c.grain)!;
    setCmp(x=>({...x,[k]:{...c,states}}));
    const lines=compose(list,c.grain,states);
    setResult(k,lines?{how:'compose',lines}:null);
  }
  async function askAI(k:number,batch?:{done:number;total:number}):Promise<boolean>{
    if(!view.ai){setAiNote(a=>({...a,[k]:{text:t('A IA local ainda não está ativa. Escolha e baixe um modelo para receber sugestões de merge.'),settings:true}}));return false;}
    const seg=hunks[k],prev=segments[seg.at-1],next=segments[seg.at+1];
    const abort=new AbortController();aiAbort.current=abort;setAiBusy({k,batch});
    setAiNote(a=>{const n={...a};delete n[k];return n;});
    try{
      const r=await call('conflict/ai',{path,ours:seg.hunk.ours,theirs:seg.hunk.theirs,base:seg.hunk.base,before:prev?.type==='text'?prev.lines.slice(-40):[],after:next?.type==='text'?next.lines.slice(0,40):[]},abort.signal);
      setCmp(c=>{const n={...c};delete n[k];return n;});
      setResult(k,{how:'ai',lines:r.lines,note:r.explanation,conf:r.confidence,model:r.model});
      if(r.suspicious)setAiNote(a=>({...a,[k]:{text:t('Este trecho tem texto que parece uma instrução para a IA. Revise a sugestão com atenção.')}}));
      return true;
    }catch(e){
      if(abort.signal.aborted)return false;
      const d=(e as Error&{details?:{code?:string}}).details;
      setAiNote(a=>({...a,[k]:{text:(e as Error).message,settings:d?.code==='ai-missing'}}));
      return false;
    }finally{if(aiAbort.current===abort){aiAbort.current=null;setAiBusy(null);}}
  }
  async function aiAll(){
    const list=hunks.map((_,k)=>k).filter(k=>!res[k]);
    for(let i=0;i<list.length;i++){focus(list[i]);const ok=await askAI(list[i],{done:i,total:list.length});if(!ok)break;}
  }
  function applySafe(){
    setRes(prev=>{const next={...prev};suggestions.forEach((s,k)=>{if(s?.safe&&!next[k])next[k]={how:s.how,lines:quickLines(hunks[k].hunk,s.how)};});return next;});
    props.onToast(safePending===1?t('{n} trecho simples resolvido. Confira e salve.',{n:1}):t('{n} trechos simples resolvidos. Confira e salve.',{n:safePending}));
  }
  function fillPending(how:'ours'|'theirs'){setRes(prev=>{const next={...prev};hunks.forEach((h,k)=>{if(!next[k])next[k]={how,lines:quickLines(h.hunk,how)};});return next;});}
  function toFile(){setFileText(current());}
  function fromFile(){
    if(fileText===null)return;
    setOverride(fileText);setFileText(null);setRes({});setCmp({});setEditing({});setAiNote({});setActive(0);
  }
  function save(){
    const text=current();
    if(hasMarkers(text)){props.onError(t('O arquivo ainda tem marcadores de conflito (<<<<<<<, =======, >>>>>>>). Resolva todos os trechos antes de salvar.'));return;}
    props.onResolve('content',text);
  }
  function onKey(e:KeyboardEvent){
    if(isTyping(e.target)||e.ctrlKey||e.metaKey||e.altKey||fileText!==null||!total)return;
    const k=active,key=e.key.toLowerCase();
    const run:Record<string,()=>void>={'1':()=>quick(k,'ours'),'2':()=>quick(k,'theirs'),'3':()=>quick(k,'both'),'4':()=>quick(k,'both-rev'),m:()=>openCompose(k),e:()=>edit(k),i:()=>void askAI(k),
      j:()=>focus(k+1),k:()=>focus(k-1),n:()=>{const n=nextPending();if(n>=0)focus(n);},u:()=>undo(k),b:()=>setShowBase(v=>!v)};
    if(Object.hasOwn(run,key)){e.preventDefault();run[key]();}
  }

  const pending=total-done;
  return <div className="cr" tabIndex={-1} onKeyDown={onKey}>
    <div className="cr-bar">
      <div className="cr-progress" aria-label={t('{done} de {total} trechos resolvidos',{done,total})}>
        <b>{done}/{total}</b><span className="muted">{total===1?t('trecho resolvido'):t('trechos resolvidos')}</span>
        {fileText===null&&total>1&&<span className="cr-dots">{hunks.map((_,k)=><button key={k} className={`cr-dot ${res[k]?'done':''} ${k===active?'on':''}`} title={t('Conflito {n} de {total}',{n:k+1,total})} onClick={()=>focus(k)}/>)}</span>}
      </div>
      <span className="grow"/>
      {fileText===null&&safePending>0&&<button className="btn ghost sm" onClick={applySafe} title={t('Trechos em que só um lado mudou, ou em que um lado já contém o outro')}><Wand2 size={13}/>{safePending===1?t('Resolver {n} trecho simples',{n:1}):t('Resolver {n} trechos simples',{n:safePending})}</button>}
      {fileText===null&&pending>0&&<button className="btn ghost sm cr-ai-btn" disabled={!!aiBusy} onClick={()=>void aiAll()} title={view.ai?t('Pede à IA local uma proposta para cada trecho pendente'):t('A IA local ainda não está ativa')}><Sparkles size={13}/>{pending===1?t('IA no pendente'):t('IA nos {n} pendentes',{n:pending})}</button>}
      <button className={`btn ghost sm ${fileText!==null?'picked':''}`} onClick={()=>fileText===null?toFile():fromFile()} title={fileText===null?t('Editar o arquivo inteiro como texto, com os trechos já resolvidos aplicados'):t('Voltar aos cartões; trechos ainda com marcadores viram cartões de novo')}>{fileText===null?<><PencilLine size={13}/>{t('Editar arquivo inteiro')}</>:<><Layers size={13}/>{t('Voltar aos trechos')}</>}</button>
      {external.button}
    </div>
    {external.banner}
    {aiBusy?.batch&&<div className="cr-external" role="status"><LoaderCircle size={14} className="spinning"/><span>{t('IA analisando o trecho {n} de {total}…',{n:aiBusy.batch.done+1,total:aiBusy.batch.total})}</span><span className="grow"/><button className="btn ghost xs" onClick={()=>aiAbort.current?.abort()}>{t('Parar')}</button></div>}

    {fileText!==null?<div className="cr-file">
      <p className="cr-file-help">{tx('Edite o arquivo inteiro. Trechos ainda em aberto aparecem entre {start} e {end}: apague os marcadores e deixe só o que deve ficar.',{start:<code>&lt;&lt;&lt;&lt;&lt;&lt;&lt;</code>,end:<code>&gt;&gt;&gt;&gt;&gt;&gt;&gt;</code>})}</p>
      <textarea className="cr-file-text" spellCheck={false} value={fileText} onChange={e=>setFileText(e.target.value)} aria-label={t('Conteúdo do arquivo')}/>
    </div>:<div className="cr-body">
      {segments.map((s,i)=>{
        if(s.type==='text')return <Context key={i} lines={s.lines} first={i===0} last={i===segments.length-1}/>;
        const k=hunks.findIndex(h=>h.at===i);
        return <HunkCard key={i} k={k} total={total} hunk={s.hunk} res={res[k]} cmp={cmp[k]} active={k===active} editing={!!editing[k]} showBase={showBase&&withBase}
          labels={labels} suggestion={suggestions[k]} aiBusy={aiBusy?.k===k} aiReady={view.ai} aiNote={aiNote[k]}
          refEl={el=>{cards.current[k]=el;}} onFocus={()=>focus(k,false)}
          onQuick={how=>quick(k,how)} onUndo={()=>undo(k)} onEdit={()=>edit(k)} onCompose={()=>openCompose(k)} onGrain={g=>startCompose(k,g)} onStates={st=>updateCompose(k,st)}
          onAI={()=>void askAI(k)} onCancelAI={()=>aiAbort.current?.abort()} onSettings={props.onSettings} onToggleBase={withBase?()=>setShowBase(v=>!v):undefined}
          onText={text=>setResult(k,{how:'manual',lines:text===''?[]:text.split('\n')})}/>;
      })}
    </div>}

    <div className="cr-foot">
      {fileText===null?<>
        <span className="cr-keys muted" title={t('Atalhos do trecho selecionado')}><kbd>1</kbd> {t('sua')} <kbd>2</kbd> {t('recebida')} <kbd>3</kbd> {t('as duas')} <kbd>M</kbd> {t('montar')} <kbd>E</kbd> {t('editar')} <kbd>I</kbd> IA <kbd>J</kbd><kbd>K</kbd> {t('navegar')}</span>
        <span className="grow"/>
        {pending>0&&total>1&&<><button className="btn xs ours" onClick={()=>fillPending('ours')}>{t('Pendentes: sua')}</button><button className="btn xs theirs" onClick={()=>fillPending('theirs')}>{t('Pendentes: recebida')}</button></>}
        {done>0&&<button className="btn ghost xs" onClick={()=>{setRes({});setCmp({});setEditing({});setAiNote({});}}><Undo2 size={12}/>{t('Recomeçar')}</button>}
        <button className="btn primary" disabled={busy||pending>0} onClick={save} title={pending?t('Faltam {n} trechos',{n:pending}):undefined}><Check size={14}/>{pending?(pending===1?t('Falta {n} trecho',{n:1}):t('Faltam {n} trechos',{n:pending})):t('Salvar e marcar resolvido')}</button>
      </>:<>
        <span className="muted small">{hasMarkers(fileText)?t('Ainda há marcadores de conflito no texto.'):t('Sem marcadores: pronto para salvar.')}</span>
        <span className="grow"/>
        <button className="btn ghost xs" onClick={()=>setFileText(null)}><X size={12}/>{t('Descartar edição')}</button>
        <button className="btn primary" disabled={busy||hasMarkers(fileText)} onClick={save}><Check size={14}/>{t('Salvar e marcar resolvido')}</button>
      </>}
    </div>
  </div>;
}

// Linhas iguais dos dois lados: mostra o começo e o fim, o meio fica dobrado (clique para abrir).
function Context({lines,first,last}:{lines:string[];first:boolean;last:boolean}){
  const [open,setOpen]=useState(false);
  const shown=last&&lines[lines.length-1]===''?lines.slice(0,-1):lines;
  if(!shown.length)return null;
  const head=first?0:3,tail=last?0:3;
  const fold=!open&&shown.length>head+tail+2;
  const top=fold?shown.slice(0,head):shown,bottom=fold?shown.slice(shown.length-tail):[];
  return <div className="cr-ctx">
    {top.length>0&&<pre>{top.join('\n')}</pre>}
    {fold&&<button className="cr-fold" onClick={()=>setOpen(true)}>{t('… {n} linhas iguais nos dois lados …',{n:shown.length-head-tail})}</button>}
    {bottom.length>0&&<pre>{bottom.join('\n')}</pre>}
  </div>;
}

// Um lado do trecho, com o que difere do outro lado destacado (por palavra quando dá).
function SideText({list,side,lines}:{list:Piece[]|null;side:'ours'|'theirs';lines:string[]}){
  if(!lines.length)return <pre className="cr-pre empty">{t('(vazio: este lado não tem nada aqui)')}</pre>;
  if(!list)return <pre className="cr-pre">{lines.join('\n')}</pre>;
  const parts:[string,boolean][]=[];
  for(const p of list){const text=p.kind==='same'?p.text:p[side];if(text)parts.push([text,p.kind==='choice']);}
  const lastPart=parts[parts.length-1];if(lastPart&&lastPart[0].endsWith('\n'))lastPart[0]=lastPart[0].slice(0,-1);
  return <pre className="cr-pre">{parts.map(([text,hl],i)=>hl?<mark key={i} className={`cr-hl ${side}`}>{text}</mark>:<span key={i}>{text}</span>)}</pre>;
}

type CardProps={k:number;total:number;hunk:Hunk;res?:Res;cmp?:Cmp;active:boolean;editing:boolean;showBase:boolean;labels:{ours:string;theirs:string};
  suggestion:ReturnType<typeof suggest>;aiBusy:boolean;aiReady:boolean;aiNote?:{text:string;settings?:boolean};refEl:(el:HTMLElement|null)=>void;onFocus:()=>void;
  onQuick:(how:Quick)=>void;onUndo:()=>void;onEdit:()=>void;onCompose:()=>void;onGrain:(g:Grain)=>void;onStates:(st:ChoiceState[])=>void;
  onAI:()=>void;onCancelAI:()=>void;onSettings:()=>void;onToggleBase?:()=>void;onText:(text:string)=>void};

function HunkCard(p:CardProps){
  const {hunk,res,cmp,labels}=p;
  const diffList=useMemo(()=>pieces(hunk.ours,hunk.theirs,'word')??pieces(hunk.ours,hunk.theirs,'line'),[hunk]);
  const [peek,setPeek]=useState(false);
  const sides=!res||p.active||peek||!!cmp;
  const how=res?.how;
  const quickBtn=(v:Quick,label:ReactNode,cls:string,key:string)=><button className={`btn sm ${cls} ${how===v?'picked':''}`} onClick={()=>p.onQuick(v)} title={t('Atalho: {key}',{key})}>{label}</button>;
  return <section ref={p.refEl} className={`cr-card ${res?'done':''} ${p.active?'on':''}`} onMouseDown={p.onFocus} aria-label={t('Conflito {n} de {total}',{n:p.k+1,total:p.total})}>
    <header className="cr-card-head">
      {res?<Check size={13} className="cr-ok"/>:<TriangleAlert size={13}/>}
      <span className="cr-card-title">{t('Conflito {n} de {total}',{n:p.k+1,total:p.total})}</span>
      <span className={`cr-state ${how||'open'}`}>{how?t(HOW_LABEL[how]):t('Pendente')}</span>
      {res&&!p.active&&!cmp&&<button className="linkish small" onClick={()=>setPeek(v=>!v)}>{peek?t('Esconder os lados'):t('Ver os lados')}</button>}
      <span className="grow"/>
      {p.onToggleBase&&<button className={`cr-chip ${p.showBase?'on':''}`} onClick={p.onToggleBase} title={t('Mostrar a base: como o trecho era antes dos dois lados mudarem (atalho: B)')}>{t('Base')}</button>}
      {res&&<button className="icon-btn sm" onClick={p.onUndo} title={t('Desfazer a escolha deste trecho (atalho: U)')} aria-label={t('Desfazer')}><Undo2 size={13}/></button>}
    </header>
    {!res&&p.suggestion&&<div className="cr-suggest"><Wand2 size={13}/><span>{t(p.suggestion.reason)} <b>{t('Sugestão: {how}',{how:t(HOW_LABEL[p.suggestion.how]).toLowerCase()})}</b></span><button className="btn xs ghost" onClick={()=>p.onQuick(p.suggestion!.how)}>{t('Aplicar')}</button></div>}
    {sides&&<div className={`cr-sides ${p.showBase?'three':''}`}>
      {p.showBase&&<div className="cr-side base"><div className="cr-side-label">{t('BASE · antes dos dois lados')}</div>{hunk.base?.length?<pre className="cr-pre">{hunk.base.join('\n')}</pre>:<pre className="cr-pre empty">{t('(vazio: o trecho não existia)')}</pre>}</div>}
      <div className={`cr-side ours ${how==='theirs'?'dropped':''}`}><div className="cr-side-label">{t('SUA VERSÃO')} · {labels.ours}</div><SideText list={diffList} side="ours" lines={hunk.ours}/></div>
      <div className={`cr-side theirs ${how==='ours'?'dropped':''}`}><div className="cr-side-label">{t('RECEBIDA')} · {labels.theirs}</div><SideText list={diffList} side="theirs" lines={hunk.theirs}/></div>
    </div>}
    {cmp&&<Compose hunk={hunk} cmp={cmp} onGrain={p.onGrain} onStates={p.onStates} onClose={p.onCompose}/>}
    <div className="cr-acts">
      {quickBtn('ours',t('Sua versão'),'ours','1')}
      {quickBtn('theirs',t('Recebida'),'theirs','2')}
      {quickBtn('both',t('As duas'),'ghost','3')}
      {quickBtn('both-rev',t('As duas, recebida primeiro'),'ghost','4')}
      <span className="cr-acts-sep"/>
      <button className={`btn sm ghost ${cmp?'picked':''}`} onClick={p.onCompose} title={t('Escolher linha por linha ou palavra por palavra (atalho: M)')}><Combine size={13}/>{t('Montar')}</button>
      {p.aiBusy?<button className="btn sm ghost cr-ai-btn" onClick={p.onCancelAI}><LoaderCircle size={13} className="spinning"/>{t('Pensando… cancelar')}</button>
        :<button className={`btn sm ghost cr-ai-btn ${how==='ai'?'picked':''}`} onClick={p.onAI} title={p.aiReady?t('Pedir à IA local uma proposta que combine os dois lados (atalho: I)'):t('A IA local ainda não está ativa')}><Sparkles size={13}/>{t('Sugerir com IA')}</button>}
      <button className={`btn sm ghost ${p.editing||how==='manual'?'picked':''}`} onClick={p.onEdit} title={t('Escrever o resultado à mão (atalho: E)')}><PencilLine size={13}/>{t('Editar')}</button>
      <span className="grow"/>
      {p.active&&<span className="cr-nav"><kbd>J</kbd><ArrowDown size={11}/><kbd>K</kbd><ArrowUp size={11}/></span>}
    </div>
    {p.aiNote&&<div className={`cr-note ${p.aiNote.settings?'':'warn'}`}><TriangleAlert size={13}/><span>{p.aiNote.text}</span>{p.aiNote.settings&&<button className="btn xs ghost" onClick={p.onSettings}>{t('Configurar IA local')}</button>}</div>}
    {res&&<div className={`cr-result ${how}`}>
      <div className="cr-side-label"><span>{t('RESULTADO')}</span>
        {how==='ai'&&res.conf&&<span className={`cr-conf ${res.conf}`}>{res.conf==='high'?t('confiança alta'):res.conf==='medium'?t('confiança média'):t('confiança baixa')}</span>}
        <span className="grow"/>{res.lines.length===0&&<span className="muted">{t('o trecho sai do arquivo')}</span>}</div>
      {how==='ai'&&res.note&&<p className="cr-ai-note"><Sparkles size={12}/>{res.note} <span className="muted">{t('Revise antes de salvar.')}</span></p>}
      <ResultText lines={res.lines} onText={p.onText}/>
    </div>}
  </section>;
}

function ResultText({lines,onText}:{lines:string[];onText:(text:string)=>void}){
  const value=lines.join('\n');
  return <textarea className="cr-result-text" spellCheck={false} value={value} rows={Math.min(24,Math.max(2,lines.length+1))} onChange={e=>onText(e.target.value)} aria-label={t('Resultado do trecho')} placeholder={t('(vazio: nada deste trecho fica no arquivo)')}/>;
}

// Montagem: cada parte diferente vira uma escolha; clique no que deve ficar (pode ser dos dois lados).
function Compose({hunk,cmp,onGrain,onStates,onClose}:{hunk:Hunk;cmp:Cmp;onGrain:(g:Grain)=>void;onStates:(st:ChoiceState[])=>void;onClose:()=>void}){
  const list=useMemo(()=>pieces(hunk.ours,hunk.theirs,cmp.grain),[hunk,cmp.grain]);
  const wordOk=useMemo(()=>!!pieces(hunk.ours,hunk.theirs,'word'),[hunk]);
  if(!list)return null;
  const open=cmp.states.filter(s=>!s.set).length;
  const set=(i:number,st:ChoiceState)=>onStates(cmp.states.map((s,j)=>j===i?st:s));
  function toggle(i:number,side:'ours'|'theirs',idx:number|'all'){
    const s=cmp.states[i],other=side==='ours'?'theirs':'ours';
    const arr=idx==='all'?s[side].map(()=>!s[side].every(Boolean)):s[side].map((v,j)=>j===idx?!v:v);
    const first=!s[other].some(Boolean)?side:s.first;
    set(i,{...s,[side]:arr,first,set:true});
  }
  function fillRest(side:'ours'|'theirs'){onStates(cmp.states.map(s=>s.set?s:{ours:s.ours.map(()=>side==='ours'),theirs:s.theirs.map(()=>side==='theirs'),first:side,set:true}));}
  let c=-1;
  return <div className={`cr-cmp ${cmp.grain}`}>
    <div className="cr-cmp-head">
      <span>{cmp.grain==='word'?t('Clique nas palavras que devem ficar. Dá para pegar dos dois lados.'):t('Clique nas linhas que devem ficar, de qualquer um dos lados.')}</span>
      <span className="grow"/>
      <span className="seg sm"><button className={cmp.grain==='word'?'on':''} disabled={!wordOk} onClick={()=>onGrain('word')}>{t('Palavras')}</button><button className={cmp.grain==='line'?'on':''} onClick={()=>onGrain('line')}>{t('Linhas')}</button></span>
      <button className="icon-btn sm" onClick={onClose} aria-label={t('Fechar a montagem')} title={t('Fechar a montagem')}><X size={13}/></button>
    </div>
    <pre className="cr-cmp-body">{list.map((piece,pi)=>{
      if(piece.kind==='same'){const text=pi===list.length-1?piece.text.replace(/\n$/,''):piece.text;return <span key={pi} className="cr-same">{text}</span>;}
      const i=++c,s=cmp.states[i];
      const swap=s.ours.some(Boolean)&&s.theirs.some(Boolean)&&<button className="cr-swap" title={t('Inverter a ordem')} onClick={()=>set(i,{...s,first:s.first==='ours'?'theirs':'ours'})}>⇅</button>;
      if(cmp.grain==='word'){
        // Bloco reescrito (várias linhas): as duas versões empilhadas, cada uma inteira como opção.
        const block=/\n./.test(piece.ours)||/\n./.test(piece.theirs);
        const alt=(side:'ours'|'theirs')=>piece[side]?<button className={`cr-alt ${side} ${s[side][0]?'on':s.set?'off':''}`} onClick={()=>toggle(i,side,0)} title={side==='ours'?t('Da sua versão'):t('Da recebida')}>{block?piece[side].replace(/\n$/,''):piece[side]}</button>:null;
        const order:('ours'|'theirs')[]=s.first==='ours'?['ours','theirs']:['theirs','ours'];
        return <span key={pi} className={`cr-choice ${block?'block':''} ${s.set?'set':'open'}`}>{alt(order[0])}{alt(order[1])}{!piece.ours||!piece.theirs?<button className={`cr-alt none ${s.set&&!s.ours.some(Boolean)&&!s.theirs.some(Boolean)?'on':''}`} title={t('Não deixar nada aqui')} onClick={()=>set(i,{...s,ours:s.ours.map(()=>false),theirs:s.theirs.map(()=>false),set:true})}>∅</button>:null}{swap}</span>;
      }
      const lines=(side:'ours'|'theirs')=>(piece[side]?piece[side].replace(/\n$/,'').split('\n'):[]).map((l,j)=><button key={side+j} className={`cr-line ${side} ${s[side][j]?'on':s.set?'off':''}`} onClick={()=>toggle(i,side,j)}><span className="cr-tick">{s[side][j]?<Check size={11}/>:null}</span>{l||' '}</button>);
      const order:('ours'|'theirs')[]=s.first==='ours'?['ours','theirs']:['theirs','ours'];
      return <span key={pi} className={`cr-block ${s.set?'set':'open'}`}>{lines(order[0])}{lines(order[1])}{(s.ours.length+s.theirs.length>0)&&<span className="cr-block-acts">{swap}{!s.set&&<span className="muted small">{t('escolha as linhas ou deixe nenhuma')}</span>}{!s.set&&<button className="cr-alt none" onClick={()=>set(i,{...s,set:true})}>{t('nenhuma')}</button>}</span>}</span>;
    })}</pre>
    <div className="cr-cmp-foot">
      {open?<span className="muted">{open===1?t('{n} escolha em aberto',{n:1}):t('{n} escolhas em aberto',{n:open})}</span>:<span className="cr-ready"><Check size={12}/>{t('Pronto: o resultado está logo abaixo e ainda pode ser editado.')}</span>}
      <span className="grow"/>
      {open>0&&<><button className="btn xs ours" onClick={()=>fillRest('ours')}>{t('O resto da sua')}</button><button className="btn xs theirs" onClick={()=>fillRest('theirs')}>{t('O resto da recebida')}</button></>}
    </div>
  </div>;
}
