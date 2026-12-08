// Abrir pull request (GitHub) ou merge request (GitLab) de uma branch de feature: mostra os commits que vão
// entrar, sugere título e descrição a partir deles, envia a branch ao remoto se preciso e cria o pedido
// pela conta conectada. Sem conta, envia a branch e abre a página de criação no navegador, já preenchida.
// Também é aberto quando o push foi recusado porque a branch de destino é protegida.
import {useEffect,useRef,useState} from 'react';
import {Check,ChevronRight,Copy,ExternalLink,GitPullRequestCreate,LoaderCircle,ShieldAlert,TriangleAlert} from 'lucide-react';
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
  protected:boolean|null;suggestion:{title:string;body:string};browserUrl:string|null;
};
type Result={message:string;url:string;number?:number;existing?:boolean;browser?:boolean};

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

  const lab=info?.forge.kind==='gitlab';
  const Mark=lab?GitLabMark:GitHubMark;
  const service=lab?'GitLab':'GitHub';
  const kindLabel=lab?t('merge request'):t('pull request');
  const sourceName=creating?name.trim():info?.source.remoteName||branch;
  const blocked=!info||!info.target||info.total===0||info.diverged||(creating&&!name.trim());
  const locked=busy;

  async function submit(browser:boolean){
    if(blocked||locked||!info)return;
    const r=await run({branch,target:info.target,from:request.from,title:title.trim(),body,draft,removeSource:lab&&removeSource,browser});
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
    <div className="pr-link"><code>{done.url}</code><button type="button" className="icon-btn" aria-label={t('Copiar link')} title={t('Copiar link')} onClick={()=>void navigator.clipboard?.writeText(done.url)}><Copy size={14}/></button></div>
    {request.reason==='push'&&!!request.ahead&&request.protectedBranch&&<p className="muted small">{request.ahead===1?t('A sua {branch} local continua com {n} commit que não vai por push. Depois que o pedido for aceito, volte {branch} para {remote}/{branch}.',{branch:request.protectedBranch,n:1,remote:request.remote||'origin'}):t('A sua {branch} local continua com {n} commits que não vão por push. Depois que o pedido for aceito, volte {branch} para {remote}/{branch}.',{branch:request.protectedBranch,n:request.ahead,remote:request.remote||'origin'})}</p>}
    <div className="modal-actions"><button type="button" className="btn ghost" onClick={onCancel}>{t('Fechar')}</button><button type="button" className="btn primary" data-autofocus onClick={()=>void openLink(done.url).catch(()=>{})}><ExternalLink size={14}/>{t('Abrir no {service}',{service})}</button></div>
  </div>;

  if(!info)return <>{head}{error?<><div className="inline-error" role="alert">{error}</div><div className="modal-actions"><button className="btn ghost" onClick={onCancel}>{t('Fechar')}</button></div></>:<p className="muted"><LoaderCircle size={13} className="spinning"/> {t('Conferindo a branch…')}</p>}</>;

  const commits=info.commits.filter(c=>!c.merge);
  const cmd=[
    (info.needsPush||creating)&&`${creating?`git branch ${quote(sourceName)} ${info.source.sha.slice(0,7)}\n`:''}git push ${info.source.local&&!info.needsPush?'':'-u '}${info.remote} ${quote(sourceName)}`,
    lab?`glab mr create --source-branch ${quote(sourceName)} --target-branch ${quote(info.target||'?')}${draft?' --draft':''}${removeSource?' --remove-source-branch':''}`:`gh pr create --head ${quote(sourceName)} --base ${quote(info.target||'?')}${draft?' --draft':''}`,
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
      <label className="check"><input type="checkbox" checked={draft} disabled={locked} onChange={e=>setDraft(e.target.checked)}/>{t('Rascunho')} <span className="muted small">{lab?t('— marca como Draft: ainda não pronto para o merge'):t('— draft: ainda não pronto para revisão')}</span></label>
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
