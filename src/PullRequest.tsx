// Abrir pull request (GitHub) ou merge request (GitLab) de uma branch de feature: mostra os commits que vão
// entrar, sugere título e descrição a partir deles, envia a branch ao remoto se preciso e cria o pedido
// pela conta conectada. Sem conta, envia a branch e abre a página de criação no navegador, já preenchida.
// Também é aberto quando o push foi recusado porque a branch de destino é protegida.
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Check,ChevronRight,Copy,ExternalLink,GitPullRequestCreate,LoaderCircle,ShieldAlert,TriangleAlert,X} from 'lucide-react';
import {api} from './api';
import {t,tx} from './i18n';
import {openLink} from './links';
import {GitHubConnect,GitHubMark,type GitHubStatus} from './GitHub';
import {GitLabConnect,GitLabMark,type GitLabStatus} from './Integrations';

export type PrForge='github'|'gitlab'|null;
// source: branch local ou remota. from: commit para criar uma branch nova (quando nenhuma branch tem o trabalho).
// protectedBranch: o push para essa branch foi recusado (ou o merge vai para ela) porque ela é protegida.
export type PrRequest={source?:string;target?:string;from?:string;suggestedName?:string;protectedBranch?:string;remote?:string;ahead?:number;reason?:'push'|'merge'};
type Info={
  forge:{kind:'github'|'gitlab';repository:string;web:string;host:string};remote:string;connected:boolean;
  source:{name:string;remoteName:string;local:boolean;create:boolean;sha:string};
  targets:string[];defaultTarget:string|null;target:string|null;
  existing:{number:number;url:string;title:string;target:string;draft:boolean}|null;warning:string;
  commits:{sha:string;subject:string;author:string;merge:boolean}[];total:number;needsPush:boolean;diverged:boolean;
  protected:boolean|null;suggestion:{title:string;body:string;type:string|null};browserUrl:string|null;
};
type Result={message:string;url:string;number?:number;existing?:boolean;browser?:boolean;warnings?:string[]};
// Pessoas e labels do repositório. key é o que vai para a API: login no GitHub, id no GitLab.
type Person={key:string;login:string;name:string|null};
type LabelInfo={name:string;color:string|null;description:string;id?:number|null};
type Options={kind:'github'|'gitlab';me:{key:string;login:string}|null;users:Person[];labels:LabelInfo[];suggested:string[];selfReview:boolean};
type PickItem={key:string;label:string;sub?:string;color?:string|null};

// Escolha de vários itens com busca: os escolhidos viram etiquetas e a lista filtra enquanto digita.
function Picker({label,extra,items,value,onChange,disabled,placeholder}:{label:string;extra?:ReactNode;items:PickItem[];value:string[];onChange:(v:string[])=>void;disabled?:boolean;placeholder:string}){
  const [q,setQ]=useState('');
  const [open,setOpen]=useState(false);
  const [hi,setHi]=useState(0);
  const input=useRef<HTMLInputElement>(null);
  const ql=q.trim().toLocaleLowerCase();
  const list=items.filter(i=>!value.includes(i.key)&&(!ql||i.label.toLocaleLowerCase().includes(ql)||!!i.sub?.toLocaleLowerCase().includes(ql))).slice(0,8);
  const chosen=value.map(k=>items.find(i=>i.key===k)||{key:k,label:k});
  const add=(k:string)=>{onChange([...value,k]);setQ('');setHi(0);};
  function key(e:React.KeyboardEvent){
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setOpen(true);if(list.length)setHi(h=>(h+(e.key==='ArrowDown'?1:-1)+list.length)%list.length);}
    else if(e.key==='Enter'){if(open&&list[hi]){e.preventDefault();add(list[hi].key);}else if(q)e.preventDefault();}
    else if(e.key==='Backspace'&&!q&&value.length)onChange(value.slice(0,-1));
    else if(e.key==='Escape'&&open&&(list.length||q)){e.preventDefault();e.stopPropagation();setOpen(false);setQ('');}
  }
  return <div className="field pr-pick">
    <span>{label}{extra}</span>
    <div className={`pick-box ${disabled?'disabled':''}`} onMouseDown={e=>{if(e.target===e.currentTarget){e.preventDefault();input.current?.focus();}}}>
      {chosen.map(c=><span key={c.key} className="pick-chip" title={c.sub||c.label}>{c.color&&<i style={{background:c.color}}/>}<span>{c.label}</span><button type="button" disabled={disabled} aria-label={t('Remover {name}',{name:c.label})} onClick={()=>onChange(value.filter(k=>k!==c.key))}><X size={11}/></button></span>)}
      <input ref={input} value={q} disabled={disabled} placeholder={value.length?'':placeholder} role="combobox" aria-label={label} aria-expanded={open&&list.length>0} aria-autocomplete="list" spellCheck={false} autoComplete="off"
        onFocus={()=>setOpen(true)} onBlur={()=>setOpen(false)} onChange={e=>{setQ(e.target.value);setOpen(true);setHi(0);}} onKeyDown={key}/>
    </div>
    {open&&list.length>0&&<ul className="pick-list" role="listbox">{list.map((i,n)=><li key={i.key} role="option" aria-selected={n===hi} className={n===hi?'on':''} onMouseEnter={()=>setHi(n)} onMouseDown={e=>{e.preventDefault();add(i.key);}}>
      {i.color&&<i style={{background:i.color}}/>}<span>{i.label}</span>{i.sub&&<span className="muted small">{i.sub}</span>}
    </li>)}</ul>}
  </div>;
}

const quote=(s:string)=>/^[\w./@:-]+$/.test(s)?s:JSON.stringify(s);

export function PullRequest({root,request,busy,run,onCancel}:{root:string;request:PrRequest;busy:boolean;run:(body:unknown)=>Promise<{output:Result}|null>;onCancel:()=>void}){
  const [info,setInfo]=useState<Info|null>(null);
  const [error,setError]=useState('');
  const [target,setTarget]=useState(request.target||'');
  const [name,setName]=useState(request.suggestedName||'');
  const [title,setTitle]=useState('');
  const [body,setBody]=useState('');
  const [draft,setDraft]=useState(false);
  const [removeSource,setRemoveSource]=useState(false);
  const [reviewers,setReviewers]=useState<string[]>([]);
  const [assignees,setAssignees]=useState<string[]>([]);
  const [labels,setLabels]=useState<string[]>([]);
  const [subscribe,setSubscribe]=useState(true);
  const [opts,setOpts]=useState<Options|null>(null);
  const [optsState,setOptsState]=useState<'idle'|'loading'|'error'>('idle');
  const [optsError,setOptsError]=useState('');
  const labelsTouched=useRef(false);
  const [done,setDone]=useState<Result|null>(null);
  const [account,setAccount]=useState<GitHubStatus|GitLabStatus|null>(null);
  const edited=useRef({title:false,body:false});
  const creating=!!request.from;
  const branch=creating?name.trim():request.source||'';

  async function load(nextTarget=target,signal?:AbortSignal){
    setError('');
    const q=new URLSearchParams({...(branch?{branch}:{}),...(nextTarget?{target:nextTarget}:{}),...(request.from?{from:request.from}:{})});
    try{
      const i:Info=await api('pull-request?'+q,undefined,signal,root);
      setInfo(i);setTarget(i.target||'');
      if(!edited.current.title)setTitle(i.suggestion.title);
      if(!edited.current.body)setBody(i.suggestion.body);
      if(!i.connected)setAccount(await api(i.forge.kind).catch(()=>null));
    }catch(e){if(!signal?.aborted){setInfo(null);setError((e as Error).message);}}
  }
  // Recarrega ao trocar o destino. O nome da branch nova só é conferido ao sair do campo.
  useEffect(()=>{if(info&&info.target===target)return;const c=new AbortController();void load(target,c.signal);return()=>c.abort();},[target]); // eslint-disable-line react-hooks/exhaustive-deps

  // Revisores, responsáveis e labels: só com conta conectada (vêm da API). A label do tipo do pedido
  // (feature, fix…) já vem marcada até a pessoa mexer nas labels.
  const optsKey=info?.connected&&!info.existing?`${info.remote}|${info.suggestion.type||''}`:'';
  useEffect(()=>{
    if(!optsKey||!info)return;
    const c=new AbortController();setOptsState('loading');setOptsError('');
    const q=new URLSearchParams({remote:info.remote,...(info.suggestion.type?{type:info.suggestion.type}:{})});
    api('pull-request/options?'+q,undefined,c.signal,root).then((o:Options)=>{setOpts(o);setOptsState('idle');if(!labelsTouched.current)setLabels(o.suggested);})
      .catch(e=>{if(!c.signal.aborted){setOpts(null);setOptsState('error');setOptsError((e as Error).message);}});
    return()=>c.abort();
  },[optsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const lab=info?.forge.kind==='gitlab';
  const Mark=lab?GitLabMark:GitHubMark;
  const service=lab?'GitLab':'GitHub';
  const kindLabel=lab?t('merge request'):t('pull request');
  const sourceName=creating?name.trim():info?.source.remoteName||branch;
  const blocked=!info||!info.target||info.total===0||info.diverged||(creating&&!name.trim());
  const locked=busy;

  async function submit(browser:boolean){
    if(blocked||locked||!info)return;
    const extra=opts?{reviewers,assignees,labels,...(lab?{labelIds:labels.map(n=>opts.labels.find(l=>l.name===n)?.id).filter((n):n is number=>typeof n==='number')}:{}),subscribe}:{};
    const r=await run({branch,target:info.target,from:request.from,title:title.trim(),body,draft,removeSource:lab&&removeSource,browser,...extra});
    if(!r)return;
    setDone(r.output);
    if(r.output.browser||browser)void openLink(r.output.url).catch(()=>{});
  }

  const protectedNote=request.protectedBranch&&<div className="pr-protected" role="note"><ShieldAlert size={15}/><div>
    <b>{request.reason==='merge'?t('{branch} é protegida em {remote}.',{branch:request.protectedBranch,remote:request.remote||'origin'}):t('O push para {branch} foi recusado: a branch é protegida em {remote}.',{branch:request.protectedBranch,remote:request.remote||'origin'})}</b>
    <span>{lab?t('As alterações precisam entrar por merge request, com revisão. O GitBriar envia a branch da feature e abre o pedido para {branch}.',{branch:request.protectedBranch}):t('As alterações precisam entrar por pull request, com revisão. O GitBriar envia a branch da feature e abre o pedido para {branch}.',{branch:request.protectedBranch})}</span>
  </div></div>;
  const head=<><h2 id="dialog-title"><GitPullRequestCreate size={17}/>{info?(lab?t('Abrir merge request'):t('Abrir pull request')):t('Abrir pull request ou merge request')}</h2>{protectedNote}</>;

  if(done)return <div className="pr-done">{head}
    <p className="ok-line"><Check size={15}/>{done.message}</p>
    {done.warnings?.map(w=><p key={w} className="note"><TriangleAlert size={13}/>{w}</p>)}
    <div className="pr-link"><code>{done.url}</code><button type="button" className="icon-btn" aria-label={t('Copiar link')} title={t('Copiar link')} onClick={()=>void navigator.clipboard?.writeText(done.url)}><Copy size={14}/></button></div>
    {request.reason==='push'&&!!request.ahead&&request.protectedBranch&&<p className="muted small">{request.ahead===1?t('A sua {branch} local continua com {n} commit que não vai por push. Depois que o pedido for aceito, volte {branch} para {remote}/{branch}.',{branch:request.protectedBranch,n:1,remote:request.remote||'origin'}):t('A sua {branch} local continua com {n} commits que não vão por push. Depois que o pedido for aceito, volte {branch} para {remote}/{branch}.',{branch:request.protectedBranch,n:request.ahead,remote:request.remote||'origin'})}</p>}
    <div className="modal-actions"><button type="button" className="btn ghost" onClick={onCancel}>{t('Fechar')}</button><button type="button" className="btn primary" data-autofocus onClick={()=>void openLink(done.url).catch(()=>{})}><ExternalLink size={14}/>{t('Abrir no {service}',{service})}</button></div>
  </div>;

  if(!info)return <>{head}{error?<><div className="inline-error" role="alert">{error}</div><div className="modal-actions"><button className="btn ghost" onClick={onCancel}>{t('Fechar')}</button></div></>:<p className="muted"><LoaderCircle size={13} className="spinning"/> {t('Conferindo a branch…')}</p>}</>;

  const commits=info.commits.filter(c=>!c.merge);
  const loginOf=(k:string)=>opts?.users.find(u=>u.key===k)?.login||k;
  const flag=(name:string,list:string[])=>list.length?` --${name} ${quote(list.join(','))}`:'';
  const extraFlags=opts?flag('reviewer',reviewers.map(loginOf))+flag('assignee',assignees.map(loginOf))+flag('label',labels):'';
  const people=(o:Options,self:boolean):PickItem[]=>o.users.filter(u=>self||u.key!==o.me?.key).map(u=>({key:u.key,label:u.login,sub:u.name||undefined}));
  const me=opts?.me;
  const draftBox=<label className="check"><input type="checkbox" checked={draft} disabled={locked} onChange={e=>setDraft(e.target.checked)}/>{t('Rascunho')} <span className="muted small">{lab?t('— marca como Draft: ainda não pronto para o merge'):t('— draft: ainda não pronto para revisão')}</span></label>;
  const meButton=(list:string[],set:(v:string[])=>void)=>me&&!list.includes(me.key)&&<button type="button" className="linkish pick-me" disabled={locked} onClick={()=>set([...list,me.key])}>{t('atribuir a mim')}</button>;
  const cmd=[
    (info.needsPush||creating)&&`${creating?`git branch ${quote(sourceName)} ${info.source.sha.slice(0,7)}\n`:''}git push ${info.source.local&&!info.needsPush?'':'-u '}${info.remote} ${quote(sourceName)}`,
    (lab?`glab mr create --source-branch ${quote(sourceName)} --target-branch ${quote(info.target||'?')}${draft?' --draft':''}${removeSource?' --remove-source-branch':''}`:`gh pr create --head ${quote(sourceName)} --base ${quote(info.target||'?')}${draft?' --draft':''}`)+extraFlags,
  ].filter(Boolean).join('\n');

  return <form className="publish pr-form" onSubmit={e=>{e.preventDefault();void submit(!info.connected);}}>{head}
    <div className="pr-repo muted small"><Mark size={13}/>{info.forge.repository} <span>· {info.remote}</span></div>
    <div className="merge-flow pr-flow">
      {creating
        ?<label className="field pr-name"><span>{t('Branch nova com o trabalho')}</span><input value={name} disabled={locked} onChange={e=>setName(e.target.value.replace(/\s/g,'-'))} onBlur={()=>void load()} spellCheck={false} autoComplete="off" maxLength={200}/></label>
        :<span className="ref-pill"><span className="pill-text">{sourceName}</span></span>}
      <ChevronRight size={14}/>
      <label className="pr-target"><select value={target} disabled={locked||!info.targets.length} onChange={e=>setTarget(e.target.value)} aria-label={t('Destino')}>
        {!info.targets.length&&<option value="">{t('nenhuma branch no remoto')}</option>}
        {info.targets.map(b=><option key={b} value={b}>{b}{b===info.defaultTarget?` (${t('padrão')})`:''}</option>)}
      </select></label>
    </div>
    {creating&&<p className="note">{t('Nenhuma branch tem só esses commits. O GitBriar cria a branch acima, a partir do commit atual, sem trocar de branch.')}</p>}
    {info.existing&&<div className="pr-existing"><Check size={14}/><span>{lab?t('Já existe o merge request !{number} aberto: {title}',{number:info.existing.number,title:info.existing.title}):t('Já existe o pull request #{number} aberto: {title}',{number:info.existing.number,title:info.existing.title})}</span><button type="button" className="btn ghost sm" onClick={()=>void openLink(info.existing!.url).catch(()=>{})}><ExternalLink size={13}/>{t('Abrir')}</button></div>}
    {info.diverged&&<div className="inline-error">{t('{branch} e {remote}/{name} divergiram. Faça pull (ou merge) antes de abrir o pull request.',{branch:info.source.name,remote:info.remote,name:info.source.remoteName})}</div>}
    {info.target&&info.total===0&&<p className="note"><TriangleAlert size={13}/>{t('{target} já tem tudo o que está em {source}: não há o que pôr no pull request.',{source:sourceName,target:info.target})}</p>}
    {info.total>0&&<details className="pr-commits"><summary>{info.total===1?t('{n} commit entra no pedido',{n:1}):t('{n} commits entram no pedido',{n:info.total})}{info.needsPush&&<span className="muted"> · {t('a branch será enviada antes')}</span>}{!request.protectedBranch&&info.protected&&<span className="muted"> · {t('{branch} é protegida',{branch:info.target||''})}</span>}</summary>
      <ul>{commits.slice(-40).reverse().map(c=><li key={c.sha}><code>{c.sha.slice(0,7)}</code><span>{c.subject}</span></li>)}{commits.length>40&&<li className="muted">{t('e mais {n}…',{n:commits.length-40})}</li>}</ul>
    </details>}
    {!info.existing&&<>
      <label className="field"><span>{t('Título')}</span><input data-autofocus value={title} disabled={locked} maxLength={250} onChange={e=>{edited.current.title=true;setTitle(e.target.value);}}/></label>
      <label className="field"><span>{t('Descrição')}</span><textarea className="pr-body" value={body} disabled={locked} rows={8} onChange={e=>{edited.current.body=true;setBody(e.target.value);}} placeholder={t('O que a feature faz, como testar…')}/></label>
      {info.connected&&(opts?<>
        <div className="pr-people">
          <Picker label={t('Revisores')} items={people(opts,opts.selfReview)} value={reviewers} onChange={setReviewers} disabled={locked} placeholder={t('Buscar pessoa…')} extra={opts.selfReview&&meButton(reviewers,setReviewers)}/>
          <Picker label={t('Responsáveis')} items={people(opts,true)} value={assignees} onChange={setAssignees} disabled={locked} placeholder={t('Buscar pessoa…')} extra={meButton(assignees,setAssignees)}/>
        </div>
        <Picker label={t('Labels')} items={opts.labels.map(l=>({key:l.name,label:l.name,sub:l.description||undefined,color:l.color}))} value={labels} onChange={v=>{labelsTouched.current=true;setLabels(v);}} disabled={locked}
          placeholder={opts.labels.length?t('feature, fix, bug…'):t('O repositório não tem labels')}
          extra={!labelsTouched.current&&labels.length>0&&<span className="muted small"> · {t('sugerida pelo tipo dos commits e pelo nome da branch')}</span>}/>
        {draftBox}
        <label className="check"><input type="checkbox" checked={subscribe} disabled={locked} onChange={e=>setSubscribe(e.target.checked)}/>{t('Receber notificações')} <span className="muted small">{lab?t('— comentários, revisões e mudanças neste merge request'):t('— comentários, revisões e mudanças neste pull request')}</span></label>
      </>:optsState==='loading'?<p className="muted small"><LoaderCircle size={12} className="spinning"/> {t('Carregando revisores e labels…')}</p>
        :optsState==='error'&&<p className="muted small">{t('Sem revisores e labels: {reason}',{reason:optsError})}</p>)}
      {!opts&&draftBox}
      {lab&&<label className="check"><input type="checkbox" checked={removeSource} disabled={locked} onChange={e=>setRemoveSource(e.target.checked)}/>{t('Apagar a branch de origem quando o merge for feito')}</label>}
      {!info.connected&&<div className="pr-connect">{account?(lab
        ?<GitLabConnect status={account as GitLabStatus} onConnected={()=>void load()} intro={t('Conecte o GitLab para abrir o merge request daqui. Sem conectar, o GitBriar envia a branch e abre a página do GitLab já preenchida.')}/>
        :<GitHubConnect status={account as GitHubStatus} onConnected={()=>void load()} intro={t('Conecte o GitHub para abrir o pull request daqui. Sem conectar, o GitBriar envia a branch e abre a página do GitHub já preenchida.')}/>)
        :<p className="muted small">{t('Sem conta conectada: o GitBriar envia a branch e abre a página de criação no navegador.')}</p>}</div>}
      {info.warning&&<p className="muted small">{info.warning}</p>}
      <pre className="cmd">{cmd}</pre>
    </>}
    {error&&<div className="inline-error" role="alert">{error}</div>}
    <div className="modal-actions">
      <button type="button" className="btn ghost" onClick={onCancel} disabled={locked}>{t('Cancelar')}</button>
      {info.existing?<button type="button" className="btn primary" onClick={()=>void openLink(info.existing!.url).catch(()=>{})}><ExternalLink size={14}/>{t('Abrir no {service}',{service})}</button>:<>
        {info.connected&&<button type="button" className="btn ghost" disabled={locked||blocked} onClick={()=>void submit(true)} title={t('Envia a branch e abre a página de criação no navegador')}><ExternalLink size={14}/>{t('No navegador')}</button>}
        <button className="btn primary" type="submit" disabled={locked||blocked||!title.trim()}>{busy?t('Abrindo…'):info.connected?<><Mark size={14}/>{lab?t('Criar merge request'):t('Criar pull request')}</>:<><ExternalLink size={14}/>{t('Enviar e abrir no {service}',{service})}</>}</button>
      </>}
    </div>
    <p className="muted small pr-foot">{tx('Usa a autenticação Git já configurada para o push (nunca force push). O {kind} fica em <b>{repo}</b>.',{kind:kindLabel,repo:info.forge.repository})}</p>
  </form>;
}
