import {useEffect,useMemo,useRef,useState} from 'react';
import {CloudDownload,FolderOpen,Globe,Link,LoaderCircle,Lock,LogOut,RefreshCw,Search,X} from 'lucide-react';
import {locale,t} from './i18n';
import {api} from './api';
import {GitHubConnect,GitHubMark,sourceLabel,type GitHubStatus} from './GitHub';
import {GitLabConnect,GitLabMark,gitlabSourceLabel,type GitLabStatus} from './Integrations';
type GhRepo={fullName:string;owner:string;name:string;private:boolean;fork:boolean;archived:boolean;description:string;pushedAt:string|null;https:string;ssh:string};
type Job={id:string;url:string;dest:string;phase:string;percent:number|null;detail:string;done:boolean;error:string|null;root:string|null;running:boolean};

// Mesma regra do servidor: …/dono/projeto.git → projeto
const repoName=(url:string)=>{const clean=url.trim().replace(/[\\/]+$/,'').replace(/\.git$/i,'');return /[^\\/:]+$/.exec(clean)?.[0]||'';};
const join=(dir:string,name:string)=>{const sep=dir.includes('\\')&&!dir.includes('/')?'\\':'/';return dir.replace(/[\\/]+$/,'')+sep+name;};
function ago(date:string|null){
  if(!date)return '';const s=(Date.parse(date)-Date.now())/1000;
  for(const [unit,n] of [['year',31536000],['month',2592000],['week',604800],['day',86400],['hour',3600],['minute',60]] as [Intl.RelativeTimeFormatUnit,number][])if(Math.abs(s)>=n)return new Intl.RelativeTimeFormat(locale(),{numeric:'auto'}).format(Math.round(s/n),unit);
  return t('agora');
}

type Hosted='github'|'gitlab';
type Account=(GitHubStatus|GitLabStatus)&{host?:string};

// Clonar: colando a URL ou escolhendo na lista de repositórios da conta do GitHub ou do GitLab. O clone
// roda no servidor local; aqui só acompanhamos o andamento. No fim, ele abre numa aba nova (onCloned).
export function ClonePanel({defaultDir,onCloned,onRunning,initialSource='url'}:{defaultDir:string;onCloned:(root:string)=>void;onRunning:(running:boolean)=>void;initialSource?:'url'|Hosted}){
  const [source,setSource]=useState<'url'|Hosted>(initialSource);
  const [url,setUrl]=useState('');
  const [parent,setParent]=useState(defaultDir);
  const [name,setName]=useState('');
  const [nameEdited,setNameEdited]=useState(false);
  const [accounts,setAccounts]=useState<Record<Hosted,Account|null>>({github:null,gitlab:null});
  const [ghBusy,setGhBusy]=useState(false);
  const [lists,setLists]=useState<Record<Hosted,GhRepo[]|null>>({github:null,gitlab:null});
  const hosted:Hosted|null=source==='url'?null:source;
  const gh=hosted?accounts[hosted]:null,repos=hosted?lists[hosted]:null;
  const [filter,setFilter]=useState('');
  const [picked,setPicked]=useState<GhRepo|null>(null);
  const [protocol,setProtocol]=useState<'ssh'|'https'>('https');
  const [job,setJob]=useState<Job|null>(null);
  const [error,setError]=useState('');
  const finished=useRef('');
  const running=!!job?.running;

  const cloneUrl=hosted?(picked?(protocol==='ssh'?picked.ssh:picked.https):''):url.trim();
  const dest=parent.trim()&&name.trim()?join(parent.trim(),name.trim()):'';
  useEffect(()=>{if(!parent&&defaultDir)setParent(defaultDir);},[defaultDir]);
  useEffect(()=>{if(!nameEdited)setName(hosted?picked?.name||'':repoName(url));},[url,picked,source,nameEdited]);
  useEffect(()=>{onRunning(running);},[running]);

  const setRepos=(which:Hosted,list:GhRepo[]|null)=>setLists(l=>({...l,[which]:list}));
  const setGh=(which:Hosted,st:Account)=>setAccounts(a=>({...a,[which]:st}));
  async function loadRepos(which:Hosted,refresh=false){try{setRepos(which,(await api(which+'/repos'+(refresh?'?refresh=1':''))).repos);}catch(e){setError((e as Error).message);}}
  async function loadGh(which:Hosted){setGhBusy(true);setError('');try{const st:Account=await api(which);setGh(which,st);setProtocol(st.protocol);if(st.connected)await loadRepos(which);}catch(e){setError((e as Error).message);}finally{setGhBusy(false);}}
  useEffect(()=>{setPicked(null);setFilter('');if(hosted&&!accounts[hosted]&&!ghBusy)void loadGh(hosted);else if(hosted&&accounts[hosted])setProtocol(accounts[hosted]!.protocol);},[source]);
  function connected(which:Hosted,st:Account){setGh(which,st);setProtocol(st.protocol);setRepos(which,null);if(st.connected)void loadRepos(which);}
  async function disconnect(){if(!hosted)return;try{setGh(hosted,await api(hosted+'/disconnect',{}));setRepos(hosted,null);setPicked(null);}catch(e){setError((e as Error).message);}}

  // Andamento do clone: consulta o servidor enquanto ele roda.
  useEffect(()=>{
    if(!job?.running)return;
    const timer=setInterval(async()=>{
      try{const j:Job=await api('clone?id='+encodeURIComponent(job.id));setJob(j);
        if(j.done&&j.root&&finished.current!==j.id){finished.current=j.id;onCloned(j.root);}
        else if(j.error)setError(j.error);}
      catch(e){setError((e as Error).message);setJob(null);}
    },400);
    return()=>clearInterval(timer);
  },[job?.id,job?.running]);
  async function start(e?:React.FormEvent){
    e?.preventDefault();if(!cloneUrl||running)return;setError('');
    try{setJob(await api('clone/start',{url:cloneUrl,parent:parent.trim(),name:name.trim(),protocol:hosted?protocol:undefined}));}
    catch(err){setError((err as Error).message);}
  }
  async function cancel(){if(job)try{setJob(await api('clone/cancel',{id:job.id}));}catch{}}
  async function pickParent(){const dir=await window.briar?.pickFolder({title:t('Onde salvar o clone'),defaultPath:parent||defaultDir});if(dir)setParent(dir);}

  const shown=useMemo(()=>{const q=filter.trim().toLocaleLowerCase();return (repos||[]).filter(r=>!q||`${r.fullName} ${r.description}`.toLocaleLowerCase().includes(q));},[repos,filter]);
  const avatar=gh?.user?.avatar?gh.user.avatar+(gh.user.avatar.includes('?')?'&':'?')+'s=48':null;

  return <div className="clone">
    <div className="seg" role="tablist" aria-label={t('De onde clonar')}>
      <button role="tab" aria-selected={source==='url'} className={source==='url'?'on':''} disabled={running} onClick={()=>setSource('url')}><Link size={13}/>URL</button>
      <button role="tab" aria-selected={source==='github'} className={source==='github'?'on':''} disabled={running} onClick={()=>setSource('github')}><GitHubMark size={13}/>GitHub</button>
      <button role="tab" aria-selected={source==='gitlab'} className={source==='gitlab'?'on':''} disabled={running} onClick={()=>setSource('gitlab')}><GitLabMark size={13}/>GitLab</button>
    </div>

    {source==='url'&&<label className="field"><span>{t('URL do repositório')}</span><input autoFocus value={url} disabled={running} onChange={e=>setUrl(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')void start();}} placeholder={t('https://github.com/dono/projeto.git  ou  git@github.com:dono/projeto.git')} spellCheck={false} autoComplete="off"/></label>}

    {hosted&&(!gh?<p className="muted gh-empty">{ghBusy?<><LoaderCircle size={13} className="spinning"/> {hosted==='gitlab'?t('Consultando o GitLab…'):t('Consultando o GitHub…')}</>:null}</p>
      :!gh.connected?(hosted==='gitlab'
        ?<GitLabConnect key="gitlab" status={gh as GitLabStatus} onConnected={st=>connected('gitlab',st)} onForget={disconnect} intro={t('Conecte sua conta do GitLab para escolher entre os seus projetos, inclusive os privados e os dos seus grupos.')}/>
        :<GitHubConnect key="github" status={gh as GitHubStatus} onConnected={st=>connected('github',st)} onForget={disconnect} intro={t('Conecte sua conta para escolher entre os seus repositórios, inclusive os privados e os das suas organizações.')}/>)
      :<>
        <div className="gh-account">{avatar?<img src={avatar} alt="" width={22} height={22}/>:hosted==='gitlab'?<GitLabMark size={18}/>:<GitHubMark size={18}/>}<span><b>{gh.user?.login}</b> <span className="muted">· {hosted==='gitlab'?`${gh.host} · ${t('via {source}',{source:gitlabSourceLabel((gh as GitLabStatus).source)})}`:t('via {source}',{source:sourceLabel((gh as GitHubStatus).source)})}</span></span><span className="grow"/>
          <button className="icon-btn" title={t('Recarregar a lista')} aria-label={t('Recarregar a lista')} disabled={running} onClick={()=>{setRepos(hosted,null);void loadRepos(hosted,true);}}><RefreshCw size={13}/></button>
          <button className="btn ghost xs" disabled={running} onClick={disconnect}><LogOut size={12}/>{t('Desconectar')}</button></div>
        <label className="side-filter gh-filter"><Search size={12}/><input autoFocus placeholder={t('Filtrar repositórios')} value={filter} onChange={e=>setFilter(e.target.value)}/>{repos&&<span className="muted small">{shown.length}</span>}</label>
        <div className="gh-repos" role="listbox" aria-label={hosted==='gitlab'?t('Projetos do GitLab'):t('Repositórios do GitHub')}>
          {!repos?<p className="muted small gh-empty"><LoaderCircle size={13} className="spinning"/> {t('Carregando repositórios…')}</p>
          :!shown.length?<p className="muted small gh-empty">{filter?t('Nenhum repositório com esse nome.'):t('Nenhum repositório.')}</p>
          :shown.map(r=><button key={r.fullName} role="option" aria-selected={picked?.fullName===r.fullName} className={`gh-repo ${picked?.fullName===r.fullName?'on':''}`} disabled={running} title={r.description||r.fullName}
            onClick={()=>{setPicked(r);setNameEdited(false);}}>
            {r.private?<Lock size={13} className="gh-vis"/>:<Globe size={13} className="gh-vis"/>}
            <span className="gh-repo-text"><span className="gh-repo-name"><span className="muted">{r.owner}/</span><b>{r.name}</b>{r.fork&&<span className="gh-badge">fork</span>}{r.archived&&<span className="gh-badge">{t('arquivado')}</span>}</span>{r.description&&<span className="gh-repo-desc">{r.description}</span>}</span>
            <span className="gh-repo-date">{ago(r.pushedAt)}</span>
          </button>)}
        </div>
      </>)}

    {(!hosted||gh?.connected)&&<form className="clone-dest" onSubmit={start}>
      <div className="clone-grid">
        <label className="field"><span>{t('Salvar em')}</span><span className="input-row"><input value={parent} disabled={running} onChange={e=>setParent(e.target.value)} placeholder={defaultDir} spellCheck={false} autoComplete="off"/>{window.briar?.desktop&&<button type="button" className="btn ghost" disabled={running} onClick={pickParent}><FolderOpen size={14}/>{t('Escolher…')}</button>}</span></label>
        <label className="field"><span>{t('Nome da pasta')}</span><input value={name} disabled={running} onChange={e=>{setName(e.target.value);setNameEdited(true);}} placeholder={t('projeto')} spellCheck={false} autoComplete="off"/></label>
      </div>
      {hosted&&<div className="clone-protocol"><span>{t('Clonar por')}</span><label className="radio"><input type="radio" disabled={running} checked={protocol==='ssh'} onChange={()=>setProtocol('ssh')}/>SSH</label><label className="radio"><input type="radio" disabled={running} checked={protocol==='https'} onChange={()=>setProtocol('https')}/>HTTPS</label></div>}
      {cloneUrl&&dest&&<pre className="cmd">git clone {cloneUrl} {dest}</pre>}
      {running&&job?<div className="clone-progress" role="status">
        <div className={`clone-bar ${job.percent==null?'indeterminate':''}`}><span style={{width:`${job.percent??30}%`}}/></div>
        <div className="clone-status"><LoaderCircle size={13} className="spinning"/><span>{job.phase}{job.percent!=null&&` ${job.percent}%`}</span>{job.detail&&<span className="muted">· {job.detail}</span>}<span className="grow"/><button type="button" className="btn ghost xs" onClick={cancel}><X size={12}/>{t('Cancelar')}</button></div>
      </div>
      :<div className="connect-actions"><button className="btn primary" type="submit" disabled={!cloneUrl||!parent.trim()||!name.trim()}><CloudDownload size={15}/>{t('Clonar e abrir')}</button>{hosted&&!picked&&gh?.connected&&<span className="muted small clone-hint">{t('Escolha um repositório na lista.')}</span>}</div>}
    </form>}

    {error&&<div className="inline-error" role="alert">{error}<button aria-label={t('Dispensar')} onClick={()=>setError('')}><X size={13}/></button></div>}
  </div>;
}
