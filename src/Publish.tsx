// Publicar no GitHub ou no GitLab um repositório que ainda não tem remoto (aberto pelo botão Push).
// Escolhe o serviço (começa pelo que já está conectado), conecta a conta se preciso, sugere nome e
// descrição (por regra ou pela IA local, quando houver modelo pronto) e, ao confirmar, o servidor cria o
// projeto, liga como origin e faz o primeiro push.
import {useEffect,useRef,useState} from 'react';
import {CloudUpload,Cpu,Globe,LoaderCircle,Lock,Sparkles,X} from 'lucide-react';
import {api} from './api';
import {t,tx} from './i18n';
import {GitHubConnect,GitHubMark,type GitHubStatus} from './GitHub';
import {GitLabConnect,GitLabMark,type GitLabStatus} from './Integrations';

type Service='github'|'gitlab';
type Owner={login:string;org:boolean;avatar:string|null};
type Info={connected:boolean;owners:Owner[];suggestion:{name:string;description:string};ai:boolean;protocol:'ssh'|'https';host?:string};
export type PublishInput={service:Service;owner:string;name:string;description:string;private:boolean;protocol:'ssh'|'https'};

const NAME_RE=/^[A-Za-z0-9._-]{1,100}$/;
const cleanName=(s:string)=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/\s+/g,'-').replace(/[^A-Za-z0-9._-]/g,'');

export function Publish({root,branch,hasCommits,busy,onPublish,onCancel,onSettings}:{root:string;branch:string|null;hasCommits:boolean;busy:boolean;onPublish:(input:PublishInput)=>Promise<unknown>;onCancel:()=>void;onSettings:()=>void}){
  const call=(route:string,body?:unknown,signal?:AbortSignal)=>api(route,body,signal,root);
  const [service,setService]=useState<Service|null>(null);
  const [accounts,setAccounts]=useState<{github:GitHubStatus|null;gitlab:GitLabStatus|null}>({github:null,gitlab:null});
  const [info,setInfo]=useState<Info|null>(null);
  const gh=service?accounts[service]:null;
  const lab=service==='gitlab';
  const Mark=lab?GitLabMark:GitHubMark;
  const [owner,setOwner]=useState('');
  const [name,setName]=useState('');
  const [description,setDescription]=useState('');
  const [priv,setPriv]=useState(true);
  const [protocol,setProtocol]=useState<'ssh'|'https'>('https');
  const [suggesting,setSuggesting]=useState(false);
  const [aiNote,setAiNote]=useState('');
  const [error,setError]=useState('');
  const suggestAbort=useRef<AbortController|null>(null);

  async function load(which:Service){
    setError('');setInfo(null);
    try{
      const i:Info=await call('publish/'+which);setInfo(i);setProtocol(i.protocol);
      setOwner(i.owners[0]?.login||'');
      setName(n=>n||i.suggestion.name);setDescription(d=>d||i.suggestion.description);
    }catch(e){setError((e as Error).message);}
  }
  // Começa pelo serviço conectado (GitHub se os dois estiverem, ou nenhum).
  useEffect(()=>{
    Promise.all([api('github'),api('gitlab').catch(()=>null)]).then(([github,gitlab]:[GitHubStatus,GitLabStatus|null])=>{
      setAccounts({github,gitlab});
      const first:Service=!github.connected&&gitlab?.connected?'gitlab':'github';
      setService(first);if((first==='gitlab'?gitlab:github)?.connected)void load(first);
    }).catch(e=>setError((e as Error).message));
  },[]);
  function choose(which:Service){if(which===service||busy)return;setService(which);setInfo(null);setOwner('');setError('');if(accounts[which]?.connected)void load(which);}
  function connected(which:Service,st:GitHubStatus|GitLabStatus){setAccounts(a=>({...a,[which]:st}));if(st.connected)void load(which);}
  useEffect(()=>()=>suggestAbort.current?.abort(),[]);

  async function suggest(){
    suggestAbort.current?.abort();const c=new AbortController();suggestAbort.current=c;
    setSuggesting(true);setError('');setAiNote('');
    try{const r:{name:string;description:string;model:string}=await call('publish/suggest',{},c.signal);setName(r.name);setDescription(r.description);setAiNote(t('Sugerido por {model}. Revise antes de publicar.',{model:r.model}));}
    catch(e){if(!c.signal.aborted)setError((e as Error).message);}
    finally{if(suggestAbort.current===c){suggestAbort.current=null;setSuggesting(false);}}
  }
  function cancelSuggest(){suggestAbort.current?.abort();suggestAbort.current=null;setSuggesting(false);}

  const nameOk=NAME_RE.test(name)&&name!=='.'&&name!=='..'&&!/\.git$/i.test(name);
  const host=lab?info?.host||'gitlab.com':'github.com';
  const url=owner&&name?(protocol==='ssh'?`git@${host.replace(/:\d+$/,'')}:${owner}/${name}.git`:`https://${host}/${owner}/${name}.git`):'';
  const locked=busy||suggesting;
  async function submit(e:React.FormEvent){e.preventDefault();if(!nameOk||!owner||locked)return;await onPublish({service:service!,owner,name,description:description.trim(),private:priv,protocol});}

  const checking=lab?t('Consultando o GitLab…'):t('Consultando o GitHub…');
  const head=<><h2 id="dialog-title"><CloudUpload size={17}/>{lab?t('Publicar no GitLab'):t('Publicar no GitHub')}</h2>
    <p className="modal-text">{lab?t('Este repositório ainda não tem remoto: ele só existe neste computador. Crie o projeto no GitLab e o GitBriar já liga e envia a branch.'):t('Este repositório ainda não tem remoto: ele só existe neste computador. Crie o projeto no GitHub e o GitBriar já liga e envia a branch.')}</p>
    {service&&<div className="seg publish-service" role="tablist" aria-label={t('Onde publicar')}>
      <button type="button" role="tab" aria-selected={!lab} className={!lab?'on':''} disabled={busy} onClick={()=>choose('github')}><GitHubMark size={13}/>GitHub</button>
      <button type="button" role="tab" aria-selected={lab} className={lab?'on':''} disabled={busy} onClick={()=>choose('gitlab')}><GitLabMark size={13}/>GitLab</button>
    </div>}</>;
  const cancel=<div className="modal-actions"><button className="btn ghost" onClick={onCancel}>{t('Cancelar')}</button></div>;

  if(!service||!gh)return <>{head}{error?<div className="inline-error" role="alert">{error}</div>:<p className="muted"><LoaderCircle size={13} className="spinning"/> {checking}</p>}</>;
  if(!gh.connected)return <>{head}{lab
    ?<GitLabConnect key="gitlab" status={gh as GitLabStatus} onConnected={st=>connected('gitlab',st)} onForget={()=>void api('gitlab/disconnect',{}).then((st:GitLabStatus)=>connected('gitlab',st)).catch(()=>{})} intro={t('Conecte sua conta do GitLab para criar o projeto.')}/>
    :<GitHubConnect key="github" status={gh as GitHubStatus} onConnected={st=>connected('github',st)} onForget={()=>void api('github/disconnect',{}).then((st:GitHubStatus)=>connected('github',st)).catch(()=>{})} intro={t('Conecte sua conta do GitHub para criar o repositório.')}/>}
    {cancel}</>;
  if(!info)return <>{head}{error?<><div className="inline-error" role="alert">{error}</div>{cancel}</>:<p className="muted"><LoaderCircle size={13} className="spinning"/> {checking}</p>}</>;

  return <form className="publish" onSubmit={submit}>{head}
    <div className="publish-ai">
      {info.ai?(suggesting
        ?<><LoaderCircle size={13} className="spinning"/><span className="muted small">{t('A IA local está lendo o projeto…')}</span><button type="button" className="btn ghost xs" onClick={cancelSuggest}><X size={12}/>{t('Cancelar')}</button></>
        :<><button type="button" className="btn ghost sm" disabled={busy} onClick={suggest}><Sparkles size={13}/>{t('Preencher com a IA local')}</button><span className="muted small">{aiNote||t('Lê o README, o package.json e os arquivos para sugerir nome e descrição. Nada sai do computador.')}</span></>)
      :<span className="muted small"><Cpu size={12}/> {tx('Com um modelo de IA local, o GitBriar sugere nome e descrição. <a>Configurar a IA local</a>',undefined,{a:c=><button type="button" className="linkish" onClick={onSettings}>{c}</button>})}</span>}
    </div>
    <div className="publish-grid">
      <label className="field"><span>{t('Dono')}</span>{info.owners.length>1
        ?<select value={owner} disabled={locked} onChange={e=>setOwner(e.target.value)}>{info.owners.map(o=><option key={o.login} value={o.login}>{o.org?(lab?t('{name} (grupo)',{name:o.login}):t('{name} (organização)',{name:o.login})):o.login}</option>)}</select>
        :<span className="publish-owner"><Mark size={14}/><b>{owner}</b></span>}</label>
      <label className="field"><span>{lab?t('Nome do projeto'):t('Nome do repositório')}</span><input autoFocus value={name} disabled={locked} onChange={e=>setName(cleanName(e.target.value))} placeholder={t('meu-projeto')} spellCheck={false} autoComplete="off" maxLength={100}/></label>
    </div>
    <label className="field"><span>{t('Descrição (opcional)')}</span><input value={description} disabled={locked} onChange={e=>setDescription(e.target.value.replace(/[\r\n]+/g,' '))} placeholder={t('O que o projeto faz, numa frase')} maxLength={350}/></label>
    <div className="field"><span>{t('Visibilidade')}</span>
      <label className="radio"><input type="radio" disabled={locked} checked={priv} onChange={()=>setPriv(true)}/><Lock size={13}/><span>{t('Privado')} <span className="muted">· {t('só você e quem você convidar')}</span></span></label>
      <label className="radio"><input type="radio" disabled={locked} checked={!priv} onChange={()=>setPriv(false)}/><Globe size={13}/><span>{t('Público')} <span className="muted">· {t('qualquer pessoa pode ver')}</span></span></label>
    </div>
    <div className="clone-protocol"><span>{t('Enviar por')}</span><label className="radio"><input type="radio" disabled={locked} checked={protocol==='https'} onChange={()=>setProtocol('https')}/>HTTPS</label><label className="radio"><input type="radio" disabled={locked} checked={protocol==='ssh'} onChange={()=>setProtocol('ssh')}/>SSH</label></div>
    {url&&<pre className="cmd">{`git remote add origin ${url}`}{hasCommits&&branch?`\ngit push -u origin ${branch}`:''}</pre>}
    {!hasCommits&&<p className="note">{t('Ainda não há commits: o repositório é criado e ligado como origin, e o push fica para depois do primeiro commit.')}</p>}
    {name&&!nameOk&&<p className="muted small">{t('Use letras, números, ".", "_" ou "-" no nome.')}</p>}
    {error&&<div className="inline-error" role="alert">{error}<button type="button" aria-label={t('Dispensar')} onClick={()=>setError('')}><X size={13}/></button></div>}
    <div className="modal-actions"><button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>{t('Cancelar')}</button><button className="btn primary" type="submit" disabled={locked||!nameOk||!owner}>{busy?t('Publicando…'):<><Mark size={14}/>{hasCommits?t('Criar e enviar'):lab?t('Criar no GitLab'):t('Criar no GitHub')}</>}</button></div>
  </form>;
}
