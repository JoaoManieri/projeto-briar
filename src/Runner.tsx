// Rodar comandos salvos (npm run dev…) na branch atual, numa outra (com checkout) ou numa worktree.
// O servidor (server/runner.mjs) guarda os comandos por repositório e cuida dos processos.
import {useCallback,useEffect,useRef,useState} from 'react';
import {CircleAlert,Copy,ExternalLink,LoaderCircle,Play,Plus,RotateCw,Settings2,Square,Terminal,Trash2,X} from 'lucide-react';
import {api} from './api';
import {t} from './i18n';

export type RunCommand={id:string;name:string;command:string;raw:boolean}; // raw: não troca {{NOME}} no comando
export type RunVar={name:string;value:string};
export type RunSettings={commands:Partial<RunCommand>[];vars:RunVar[];onCheckout:boolean};
export type Run={id:number;command:string;name:string;line:string;path:string;branch:string|null;state:'running'|'stopping'|'stopped'|'done'|'failed';code:number|null;startedAt:number;endedAt:number|null;urls:string[]};
export type RunView={commands:RunCommand[];vars:RunVar[];onCheckout:boolean;suggestions:string[];runs:Run[]};
export const runLive=(r:Run)=>r.state==='running'||r.state==='stopping';
export const commandName=(c:RunCommand)=>c.name||c.command;

export function useRunner(root:string,active:boolean){
  const [view,setView]=useState<RunView|null>(null);
  const seq=useRef(0);
  // Resposta velha não passa por cima da nova (a consulta periódica corre junto com iniciar e parar).
  const track=useCallback(async(request:()=>Promise<any>,pick:(r:any)=>RunView=r=>r)=>{const id=++seq.current;const r=await request();if(id===seq.current)setView(pick(r));return r;},[]);
  const load=useCallback(()=>track(()=>api('run',undefined,undefined,root)).catch(()=>{}),[root,track]);
  const live=!!view?.runs.some(runLive);
  useEffect(()=>{if(!active)return;void load();if(!live)return;const timer=setInterval(()=>void load(),1500);return()=>clearInterval(timer);},[active,live,load]);
  return {
    view,load,
    start:(command:string,path?:string):Promise<{id:number}>=>track(()=>api('run/start',{command,path},undefined,root),r=>r.view),
    stop:(id:number)=>track(()=>api('run/stop',{id},undefined,root)),
    remove:(id:number)=>track(()=>api('run/remove',{id},undefined,root)),
    save:(settings:RunSettings):Promise<RunView>=>track(()=>api('run/commands',settings,undefined,root)),
  };
}

const stateText=(r:Run)=>r.state==='running'?t('rodando'):r.state==='stopping'?t('parando…'):r.state==='stopped'?t('parado'):r.state==='done'?t('concluído'):r.code===null?t('falhou'):t('falhou (código {code})',{code:r.code});
const hostOf=(url:string)=>{try{const u=new URL(url);return u.host+(u.pathname==='/'?'':u.pathname);}catch{return url;}};
const folderOf=(p:string)=>p.split(/[\\/]/).filter(Boolean).pop()||p;

/** Painel com a saída dos comandos, abaixo do grafo. */
export function RunDock({root,runs,selected,onSelect,onStop,onRestart,onRemove,onClose,onCopy}:{root:string;runs:Run[];selected:number|null;onSelect:(id:number)=>void;onStop:(r:Run)=>void;onRestart:(r:Run)=>void;onRemove:(r:Run)=>void;onClose:()=>void;onCopy:(text:string)=>void}){
  const run=runs.find(r=>r.id===selected)||runs[runs.length-1];
  const [text,setText]=useState('');
  const box=useRef<HTMLPreElement>(null),stick=useRef(true);
  const id=run?.id,live=!!run&&runLive(run);
  const at=useRef({id:0,from:0});
  useEffect(()=>{
    if(id===undefined)return;
    if(at.current.id!==id){at.current={id,from:0};stick.current=true;setText('');}
    const ctrl=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
    const poll=async()=>{
      try{
        const r=await api(`run/output?id=${id}&from=${at.current.from}`,undefined,ctrl.signal,root);
        if(ctrl.signal.aborted)return;
        at.current.from=r.to;if(r.reset||r.text)setText(x=>((r.reset?'':x)+r.text).slice(-200000));
      }catch{if(ctrl.signal.aborted)return;}
      if(live)timer=setTimeout(poll,700);
    };
    void poll();
    return()=>{ctrl.abort();clearTimeout(timer);};
  },[id,live,root]);
  // Acompanha o fim da saída, a não ser que a pessoa tenha rolado para cima.
  useEffect(()=>{const el=box.current;if(el&&stick.current)el.scrollTop=el.scrollHeight;},[text]);
  if(!run)return null;
  return <section className="run-dock" aria-label={t('Saída dos comandos')}>
    <div className="run-dock-head">
      <div className="run-tabs" role="tablist">{runs.map(r=><button key={r.id} role="tab" aria-selected={r.id===run.id} className={`run-tab ${r.id===run.id?'on':''}`} onClick={()=>onSelect(r.id)} title={`${r.line}\n${r.path}`}>
        <span className={`run-dot ${r.state}`}/><b>{r.name}</b><span className="run-tab-branch">{r.branch||folderOf(r.path)}</span></button>)}</div>
      <span className="run-state" role="status">{stateText(run)}</span>
      {live&&run.urls.map(u=><a key={u} className="btn ghost xs" href={u} target="_blank" rel="noopener noreferrer" title={t('Abrir {url} no navegador',{url:u})}><ExternalLink size={11}/>{hostOf(u)}</a>)}
      {live&&<button className="btn ghost xs" disabled={run.state==='stopping'} onClick={()=>onStop(run)}><Square size={10}/>{t('Parar')}</button>}
      <button className="icon-btn sm" disabled={run.state==='stopping'} title={t('Rodar de novo nesta pasta')} aria-label={t('Rodar de novo nesta pasta')} onClick={()=>onRestart(run)}><RotateCw size={13}/></button>
      <button className="icon-btn sm" title={t('Copiar a saída')} aria-label={t('Copiar a saída')} onClick={()=>onCopy(text)}><Copy size={13}/></button>
      {!live&&<button className="icon-btn sm" title={t('Tirar da lista')} aria-label={t('Tirar da lista')} onClick={()=>onRemove(run)}><Trash2 size={13}/></button>}
      <button className="icon-btn sm" title={t('Esconder a saída (o comando continua rodando)')} aria-label={t('Esconder a saída (o comando continua rodando)')} onClick={onClose}><X size={14}/></button>
    </div>
    <pre className="run-output" ref={box} tabIndex={0} onScroll={e=>{const el=e.currentTarget;stick.current=el.scrollHeight-el.scrollTop-el.clientHeight<24;}}>{text}</pre>
  </section>;
}

/** Botão da lateral: play do primeiro comando na branch atual, saída e configuração. */
export function RunNav({view,here,open,disabled,onPlay,onStop,onToggle,onConfigure}:{view:RunView|null;here?:Run;open:boolean;disabled:boolean;onPlay:()=>void;onStop:(r:Run)=>void;onToggle:()=>void;onConfigure:()=>void}){
  const main=view?.commands[0],live=view?.runs.filter(runLive).length||0;
  return <div className={`run-nav ${live?'live':''}`}>
    {here?<button className="run-nav-main" disabled={here.state==='stopping'} title={t('Parar {name}',{name:here.name})} onClick={()=>onStop(here)}>{here.state==='stopping'?<LoaderCircle size={16} className="spinning"/>:<Square size={14}/>}<span>{here.name}</span></button>
      :<button className="run-nav-main" disabled={disabled||!view} title={main?t('Rodar {command} na pasta desta aba',{command:main.command}):t('Salve um comando, como npm run dev, para rodar as branches com um clique')} onClick={main?onPlay:onConfigure}><Play size={16}/><span>{main?commandName(main):t('Rodar um comando…')}</span></button>}
    {!!view?.runs.length&&<button className={`icon-btn sm ${open?'on':''}`} aria-pressed={open} title={t('Saída dos comandos')} aria-label={t('Saída dos comandos')} onClick={onToggle}><Terminal size={14}/>{live>0&&<span className="run-dot running"/>}</button>}
    {!!main&&<button className="icon-btn sm" title={t('Configurar comandos…')} aria-label={t('Configurar comandos…')} onClick={onConfigure}><Settings2 size={14}/></button>}
  </div>;
}

type Row={key:number;id?:string;name:string;command:string;raw:boolean};
type VarRow=RunVar&{key:number};
// O mesmo formato de server/runner.mjs: {{NOME}}, com nome simples.
const usedVars=(command:string)=>[...new Set([...command.matchAll(/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g)].map(m=>m[1]))];
const SYNTAX='{{'+'PORT}}';
/** Diálogo com os comandos do repositório. runAfter: o play que abriu o diálogo, feito ao salvar. */
export function RunCommands({view,runAfter,onSave,onCancel}:{view:RunView;runAfter:boolean;onSave:(settings:RunSettings)=>Promise<void>;onCancel:()=>void}){
  const next=useRef(0),row=(c?:Partial<RunCommand>):Row=>({key:next.current++,id:c?.id,name:c?.name||'',command:c?.command||'',raw:!!c?.raw});
  const [rows,setRows]=useState<Row[]>(()=>view.commands.length?view.commands.map(row):[row()]);
  const [vars,setVars]=useState<VarRow[]>(()=>view.vars.map(v=>({...v,key:next.current++})));
  const changeVar=(key:number,patch:Partial<RunVar>)=>setVars(list=>list.map(v=>v.key===key?{...v,...patch}:v));
  const missing=(r:Row)=>r.raw?[]:usedVars(r.command).filter(n=>!vars.some(v=>v.name.trim()===n));
  const [onCheckout,setOnCheckout]=useState(view.onCheckout);
  const [saving,setSaving]=useState(false);
  const change=(key:number,patch:Partial<Row>)=>setRows(list=>list.map(r=>r.key===key?{...r,...patch}:r));
  const filled=rows.filter(r=>r.command.trim()),free=view.suggestions.filter(c=>!rows.some(r=>r.command.trim()===c));
  const suggest=(command:string)=>setRows(list=>{const i=list.findIndex(r=>!r.command.trim());return i<0?[...list,row({command})]:list.map((r,n)=>n===i?{...r,command}:r);});
  async function submit(e:React.FormEvent){e.preventDefault();if(saving)return;setSaving(true);try{await onSave({commands:filled.map(({id,name,command,raw})=>({id,name,command,raw})),vars:vars.map(({name,value})=>({name,value})),onCheckout});}finally{setSaving(false);}}
  return <form onSubmit={submit}><h2 id="dialog-title"><Play size={17}/>{t('Comandos do repositório')}</h2>
    <p className="modal-text">{t('O primeiro é o do botão de play; os outros ficam no botão direito das branches e worktrees. Numa worktree, o comando roda na pasta dela, sem checkout.')}</p>
    <div className="run-rows">{rows.map((r,i)=><div key={r.key}><div className="run-row">
      <input className="run-row-cmd" data-autofocus={i===0||undefined} aria-label={t('Comando')} placeholder="npm run dev" maxLength={1000} value={r.command} onChange={e=>change(r.key,{command:e.target.value})} spellCheck={false} autoComplete="off"/>
      <input aria-label={t('Nome (opcional)')} placeholder={t('Nome (opcional)')} maxLength={40} value={r.name} onChange={e=>change(r.key,{name:e.target.value})} autoComplete="off"/>
      <button type="button" className="icon-btn" title={t('Remover')} aria-label={t('Remover')} onClick={()=>setRows(list=>list.length>1?list.filter(x=>x.key!==r.key):[row()])}><Trash2 size={14}/></button></div>
      {(r.raw||r.command.includes('{{'))&&<label className="check run-row-vars"><input type="checkbox" checked={!r.raw} onChange={e=>change(r.key,{raw:!e.target.checked})}/>{t('Trocar {syntax} pelas variáveis abaixo (desmarque se as chaves são do próprio comando)',{syntax:'{{ }}'})}</label>}
      {missing(r).map(name=><p key={name} className="note run-row-vars"><CircleAlert size={13}/><span>{t('A variável {name} ainda não existe.',{name})}</span><button type="button" className="btn ghost xs" onClick={()=>setVars(list=>[...list,{key:next.current++,name,value:''}])}><Plus size={11}/>{t('Criar')}</button></p>)}
    </div>)}</div>
    <div className="run-suggest">{rows.length<12&&<button type="button" className="btn ghost xs" onClick={()=>setRows(list=>[...list,row()])}><Plus size={11}/>{t('Outro comando')}</button>}
      {rows.length<12&&free.map(c=><button key={c} type="button" className="btn ghost xs mono" title={t('Usar este comando, encontrado no projeto')} onClick={()=>suggest(c)}>{c}</button>)}</div>
    <h3 className="run-vars-title">{t('Variáveis')}</h3>
    <p className="muted small">{t('Use {syntax} no comando para pôr o valor ali. O programa também as recebe como variáveis de ambiente.',{syntax:SYNTAX})}</p>
    {vars.length>0&&<div className="run-rows">{vars.map(v=><div key={v.key} className="run-row">
      <input className="run-row-var" aria-label={t('Nome da variável')} placeholder="PORT" maxLength={64} value={v.name} onChange={e=>changeVar(v.key,{name:e.target.value.replace(/\W/g,'_')})} spellCheck={false} autoComplete="off"/>
      <input className="run-row-cmd" aria-label={t('Valor')} placeholder="3000" maxLength={4000} value={v.value} onChange={e=>changeVar(v.key,{value:e.target.value})} spellCheck={false} autoComplete="off"/>
      <button type="button" className="icon-btn" title={t('Remover')} aria-label={t('Remover')} onClick={()=>setVars(list=>list.filter(x=>x.key!==v.key))}><Trash2 size={14}/></button>
    </div>)}</div>}
    <div className="run-suggest">{vars.length<30&&<button type="button" className="btn ghost xs" onClick={()=>setVars(list=>[...list,{key:next.current++,name:'',value:''}])}><Plus size={11}/>{t('Adicionar variável')}</button>}</div>
    <label className="check"><input type="checkbox" checked={onCheckout} onChange={e=>setOnCheckout(e.target.checked)}/>{t('Rodar o primeiro comando a cada checkout')}</label>
    <p className="muted small">{t('Comandos e variáveis ficam só neste computador, em texto simples. Worktree nova costuma vir sem as dependências: se precisar, use algo como npm install && npm run dev.')}</p>
    <div className="modal-actions"><button type="button" className="btn ghost" disabled={saving} onClick={onCancel}>{t('Cancelar')}</button><button className="btn primary" type="submit" disabled={saving||(runAfter&&!filled.length)}>{runAfter&&<Play size={13}/>}{saving?t('Salvando…'):runAfter?t('Salvar e rodar'):t('Salvar')}</button></div>
  </form>;
}
