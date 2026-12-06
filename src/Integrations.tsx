import {useState} from 'react';
import {ChevronDown,ChevronRight,KeyRound,LogOut,X} from 'lucide-react';
import {api} from './api';
import {t,tx} from './i18n';

// Contas do GitLab (gitlab.com ou servidor próprio) e da Vercel. GitLab: o login do GitLab CLI (glab) ou um
// token pessoal; serve para clonar da lista, fetch/pull/push em https://<servidor> e o GitLab CI.
// Vercel: um token, só para acompanhar os deploys de cada commit no painel de CI.
export type GitLabStatus={connected:boolean;source:'glab'|'token'|null;host:string;user:{login:string;name:string|null;avatar:string|null}|null;glab:boolean;canStore:boolean;protocol:'ssh'|'https';error?:string};
export type VercelStatus={connected:boolean;source:'token'|null;user:{login:string;name:string|null}|null;canStore:boolean;error?:string};

export const GitLabMark=({size=15}:{size?:number})=><svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m23.6 9.593-.033-.086L20.3.98a.851.851 0 0 0-.336-.405.875.875 0 0 0-1 .054.875.875 0 0 0-.29.44L16.47 7.818H7.537L5.333 1.07a.857.857 0 0 0-.29-.441.875.875 0 0 0-1-.054.859.859 0 0 0-.336.405L.433 9.502l-.032.086a6.066 6.066 0 0 0 2.012 7.01l.01.009.03.021 4.977 3.727 2.462 1.863 1.5 1.132a1.009 1.009 0 0 0 1.22 0l1.499-1.132 2.461-1.863 5.006-3.75.013-.01a6.068 6.068 0 0 0 2.01-7.002z"/></svg>;
export const VercelMark=({size=15}:{size?:number})=><svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 1.608 12 20.784H0Z"/></svg>;
export const gitlabSourceLabel=(s:GitLabStatus['source'])=>s==='glab'?'GitLab CLI':'token';

function Problem({error,onClose}:{error:string;onClose:()=>void}){
  return <div className="inline-error" role="alert">{error}<button aria-label={t('Dispensar')} onClick={onClose}><X size={13}/></button></div>;
}

// Conectar o GitLab. O servidor fica em "Outro servidor" (gitlab.com por padrão).
export function GitLabConnect({status,onConnected,onForget,intro}:{status:GitLabStatus;onConnected:(st:GitLabStatus)=>void;onForget?:()=>void;intro?:string}){
  const [host,setHost]=useState(status.host||'gitlab.com');
  const [custom,setCustom]=useState(!!status.host&&status.host!=='gitlab.com');
  const [token,setToken]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const server=(custom?host.trim():'gitlab.com').replace(/^https:\/\//i,'').replace(/\/+$/,'')||'gitlab.com';
  async function connect(how:'glab'|'token'){
    setBusy(true);setError('');
    try{const st:GitLabStatus=await api('gitlab/connect',how==='glab'?{source:'glab',host:server}:{source:'token',host:server,token:token.trim()});setToken('');onConnected(st);}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  const tokens=`https://${server}/-/user_settings/personal_access_tokens?name=GitBriar&scopes=api,read_repository,write_repository`;
  return <div className="gh-connect">
    {status.error&&<p className="note warn-note">{status.error}</p>}
    {intro&&<p className="modal-text">{intro}</p>}
    <button className="linkish small more-toggle" onClick={()=>setCustom(c=>!c)}>{custom?<ChevronDown size={12}/>:<ChevronRight size={12}/>}{t('Servidor: {host}',{host:server})}</button>
    {custom&&<label className="field"><span>{t('Endereço do servidor do GitLab')}</span><input value={host} onChange={e=>setHost(e.target.value)} placeholder="gitlab.suaempresa.com" spellCheck={false} autoComplete="off"/></label>}
    {status.glab&&server===status.host&&<button className="btn primary" disabled={busy} onClick={()=>connect('glab')}><GitLabMark size={14}/>{t('Usar o login do GitLab CLI')}</button>}
    <form onSubmit={e=>{e.preventDefault();void connect('token');}}>
      <label className="field"><span>{status.glab&&server===status.host?t('Ou um token de acesso pessoal'):t('Token de acesso pessoal')}</span><span className="input-row"><input type="password" value={token} onChange={e=>setToken(e.target.value)} placeholder="glpat-…" autoComplete="off" spellCheck={false}/><button className="btn ghost" type="submit" disabled={busy||!token.trim()}><KeyRound size={13}/>{t('Conectar')}</button></span></label>
      <p className="muted small">{tx('Crie em <a>{host}</a> com os escopos <code>api</code>, <code>read_repository</code> e <code>write_repository</code> (<code>read_api</code> no lugar de <code>api</code> basta se você não for publicar projetos novos pelo GitBriar).',{host:server+'/-/user_settings/personal_access_tokens'},{a:c=><a href={tokens} target="_blank" rel="noreferrer">{c}</a>})} {status.canStore?t('O token fica guardado cifrado neste computador.'):t('O token vale até fechar o GitBriar.')}{!status.glab&&<> {tx('Com o <a>GitLab CLI</a> logado (<code>glab auth login</code>), nem precisa de token.',undefined,{a:c=><a href="https://gitlab.com/gitlab-org/cli" target="_blank" rel="noreferrer">{c}</a>})}</>}</p>
    </form>
    {status.source&&!status.connected&&onForget&&<button className="linkish small" onClick={onForget}>{t('Esquecer a conexão salva')}</button>}
    {error&&<Problem error={error} onClose={()=>setError('')}/>}
  </div>;
}

export function VercelConnect({status,onConnected,onForget,intro}:{status:VercelStatus;onConnected:(st:VercelStatus)=>void;onForget?:()=>void;intro?:string}){
  const [token,setToken]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function connect(){
    setBusy(true);setError('');
    try{const st:VercelStatus=await api('vercel/connect',{token:token.trim()});setToken('');onConnected(st);}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="gh-connect">
    {status.error&&<p className="note warn-note">{status.error}</p>}
    {intro&&<p className="modal-text">{intro}</p>}
    <form onSubmit={e=>{e.preventDefault();void connect();}}>
      <label className="field"><span>{t('Token da Vercel')}</span><span className="input-row"><input type="password" value={token} onChange={e=>setToken(e.target.value)} placeholder={t('Cole o token aqui')} autoComplete="off" spellCheck={false}/><button className="btn ghost" type="submit" disabled={busy||!token.trim()}><KeyRound size={13}/>{t('Conectar')}</button></span></label>
      <p className="muted small">{tx('Crie em <a>vercel.com/account/settings/tokens</a>, com acesso à conta ou ao time dos projetos.',undefined,{a:c=><a href="https://vercel.com/account/settings/tokens" target="_blank" rel="noreferrer">{c}</a>})} {t('O GitBriar só lê os projetos e os deploys; nunca cria, promove nem cancela nada.')} {status.canStore?t('O token fica guardado cifrado neste computador.'):t('O token vale até fechar o GitBriar.')}</p>
    </form>
    {status.source&&!status.connected&&onForget&&<button className="linkish small" onClick={onForget}>{t('Esquecer a conexão salva')}</button>}
    {error&&<Problem error={error} onClose={()=>setError('')}/>}
  </div>;
}

// Linha da conta conectada, usada nas Configurações.
export function AccountRow({icon,avatar,title,detail,onDisconnect}:{icon:React.ReactNode;avatar?:string|null;title:string;detail:string;onDisconnect:()=>void}){
  return <div className="set-account">
    {avatar?<img src={avatar} alt="" width={36} height={36}/>:<span className="set-account-icon">{icon}</span>}
    <div className="set-text"><b>{title}</b><span>{detail}</span></div>
    <button className="btn ghost sm" onClick={onDisconnect}><LogOut size={13}/>{t('Desconectar')}</button>
  </div>;
}
