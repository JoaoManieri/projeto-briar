// Publicar no GitHub um repositório que ainda não tem remoto (aberto pelo botão Push).
// Conecta a conta se preciso, sugere nome e descrição (por regra ou pela IA local, quando houver modelo
// pronto) e, ao confirmar, o servidor cria o projeto, liga como origin e faz o primeiro push.
import {useEffect,useRef,useState} from 'react';
import {CloudUpload,Cpu,Globe,LoaderCircle,Lock,Sparkles,X} from 'lucide-react';
import {api} from './api';
import {t,tx} from './i18n';
import {GitHubConnect,GitHubMark,type GitHubStatus} from './GitHub';

type Owner={login:string;org:boolean;avatar:string|null};
type Info={connected:boolean;owners:Owner[];suggestion:{name:string;description:string};ai:boolean;protocol:'ssh'|'https'};
export type PublishInput={owner:string;name:string;description:string;private:boolean;protocol:'ssh'|'https'};

const NAME_RE=/^[A-Za-z0-9._-]{1,100}$/;
const cleanName=(s:string)=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/\s+/g,'-').replace(/[^A-Za-z0-9._-]/g,'');

export function PublishGitHub({root,branch,hasCommits,busy,onPublish,onCancel,onSettings}:{root:string;branch:string|null;hasCommits:boolean;busy:boolean;onPublish:(input:PublishInput)=>Promise<unknown>;onCancel:()=>void;onSettings:()=>void}){
  const call=(route:string,body?:unknown,signal?:AbortSignal)=>api(route,body,signal,root);
  const [gh,setGh]=useState<GitHubStatus|null>(null);
  const [info,setInfo]=useState<Info|null>(null);
  const [owner,setOwner]=useState('');
  const [name,setName]=useState('');
  const [description,setDescription]=useState('');
  const [priv,setPriv]=useState(true);
  const [protocol,setProtocol]=useState<'ssh'|'https'>('https');
  const [suggesting,setSuggesting]=useState(false);
  const [aiNote,setAiNote]=useState('');
  const [error,setError]=useState('');
  const suggestAbort=useRef<AbortController|null>(null);

  async function load(){
    setError('');
    try{
      const i:Info=await call('publish/github');setInfo(i);setProtocol(i.protocol);
      setOwner(o=>o||i.owners[0]?.login||'');
      setName(n=>n||i.suggestion.name);setDescription(d=>d||i.suggestion.description);
    }catch(e){setError((e as Error).message);}
  }
  useEffect(()=>{api('github').then((st:GitHubStatus)=>{setGh(st);if(st.connected)void load();}).catch(e=>setError((e as Error).message));},[]);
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
  const url=owner&&name?(protocol==='ssh'?`git@github.com:${owner}/${name}.git`:`https://github.com/${owner}/${name}.git`):'';
  const locked=busy||suggesting;
  async function submit(e:React.FormEvent){e.preventDefault();if(!nameOk||!owner||locked)return;await onPublish({owner,name,description:description.trim(),private:priv,protocol});}

  const head=<><h2 id="dialog-title"><CloudUpload size={17}/>{t('Publicar no GitHub')}</h2>
    <p className="modal-text">{t('Este repositório ainda não tem remoto: ele só existe neste computador. Crie o projeto no GitHub e o GitBriar já liga e envia a branch.')}</p></>;

  if(!gh)return <>{head}{error?<div className="inline-error" role="alert">{error}</div>:<p className="muted"><LoaderCircle size={13} className="spinning"/> {t('Consultando o GitHub…')}</p>}</>;
  if(!gh.connected)return <>{head}<GitHubConnect status={gh} onConnected={st=>{setGh(st);if(st.connected)void load();}} onForget={()=>void api('github/disconnect',{}).then(setGh).catch(()=>{})} intro={t('Conecte sua conta do GitHub para criar o repositório.')}/>
    <div className="modal-actions"><button className="btn ghost" onClick={onCancel}>{t('Cancelar')}</button></div></>;
  if(!info)return <>{head}{error?<div className="inline-error" role="alert">{error}</div>:<p className="muted"><LoaderCircle size={13} className="spinning"/> {t('Consultando o GitHub…')}</p>}</>;

  return <form className="publish" onSubmit={submit}>{head}
    <div className="publish-ai">
      {info.ai?(suggesting
        ?<><LoaderCircle size={13} className="spinning"/><span className="muted small">{t('A IA local está lendo o projeto…')}</span><button type="button" className="btn ghost xs" onClick={cancelSuggest}><X size={12}/>{t('Cancelar')}</button></>
        :<><button type="button" className="btn ghost sm" disabled={busy} onClick={suggest}><Sparkles size={13}/>{t('Preencher com a IA local')}</button><span className="muted small">{aiNote||t('Lê o README, o package.json e os arquivos para sugerir nome e descrição. Nada sai do computador.')}</span></>)
      :<span className="muted small"><Cpu size={12}/> {tx('Com um modelo de IA local, o GitBriar sugere nome e descrição. <a>Configurar a IA local</a>',undefined,{a:c=><button type="button" className="linkish" onClick={onSettings}>{c}</button>})}</span>}
    </div>
    <div className="publish-grid">
      <label className="field"><span>{t('Dono')}</span>{info.owners.length>1
        ?<select value={owner} disabled={locked} onChange={e=>setOwner(e.target.value)}>{info.owners.map(o=><option key={o.login} value={o.login}>{o.org?t('{name} (organização)',{name:o.login}):o.login}</option>)}</select>
        :<span className="publish-owner"><GitHubMark size={14}/><b>{owner}</b></span>}</label>
      <label className="field"><span>{t('Nome do repositório')}</span><input autoFocus value={name} disabled={locked} onChange={e=>setName(cleanName(e.target.value))} placeholder={t('meu-projeto')} spellCheck={false} autoComplete="off" maxLength={100}/></label>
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
    <div className="modal-actions"><button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>{t('Cancelar')}</button><button className="btn primary" type="submit" disabled={locked||!nameOk||!owner}>{busy?t('Publicando…'):<><GitHubMark size={14}/>{hasCommits?t('Criar e enviar'):t('Criar no GitHub')}</>}</button></div>
  </form>;
}
