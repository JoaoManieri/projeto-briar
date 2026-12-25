import {lazy,Suspense,useEffect,useState,type ReactNode} from 'react';
import {Check,ChevronDown,ChevronUp,CircleAlert,Cpu,FileCog,GitGraph,GripVertical,LoaderCircle,Lock,LogOut,PanelTop,Pencil,Plus,RotateCcw,Search,Settings,SlidersHorizontal,Sparkles,Trash2,UserRound,X} from 'lucide-react';
const LocalAISection=lazy(()=>import('./LocalAISettings').then(m=>({default:m.LocalAISection})));
import {api} from './api';
import {GitHubConnect,GitHubMark,sourceLabel,type GitHubStatus} from './GitHub';
import {AccountRow,GitLabConnect,GitLabMark,VercelConnect,VercelMark,gitlabSourceLabel,type GitLabStatus,type VercelStatus} from './Integrations';
import type {Prefs} from './prefs';
import {LANGS,dateFormat,detectLang,msg,t,tx} from './i18n';
import {CHANGELOG} from './changelog';
import type {Tab} from './TabBar';

type Entry={key:string;value:string;multi:boolean};
type Scope='global'|'local';
type Section='general'|'graph'|'tabs'|'identity'|'remote'|'git'|'ai'|'news';
type Identity={name:string;email:string};
type Suggest={name:string|null;emails:{email:string;noreply?:boolean;primary?:boolean}[]};

// Seções em grupos: o que é do GitBriar, o que é do Git e as conexões com serviços. Novidades fica à parte,
// embaixo. `find` são textos que já aparecem na seção (títulos das linhas), para a busca do menu achar a seção
// pelo nome de uma opção; são traduzidos com t() na hora da busca.
type SectionInfo={id:Section;label:string;icon:ReactNode;find:string[]};
const GROUPS:{label:string|null;sections:SectionInfo[]}[]=[
  {label:'GitBriar',sections:[
    {id:'general',label:msg('Geral'),icon:<SlidersHorizontal size={15}/>,find:[msg('Idioma'),msg('Buscar novidades no remoto'),msg('Receber versões beta'),'fetch']},
    {id:'tabs',label:msg('Barra de projetos'),icon:<PanelTop size={15}/>,find:[msg('Branch atual'),msg('Alterações não commitadas'),msg('Botão de fechar'),msg('Ordem e nomes'),msg('Nome da aba'),msg('Checkout de worktree'),'worktree']},
    {id:'graph',label:msg('Grafo'),icon:<GitGraph size={15}/>,find:[msg('Colunas'),msg('Autor dos commits'),msg('Data'),msg('Esmaecer commits fora da branch atual'),msg('Barra de CI/CD'),'SHA']},
  ]},
  {label:'Git',sections:[
    {id:'identity',label:msg('Nome e e-mail'),icon:<UserRound size={15}/>,find:[msg('Neste repositório'),'user.name','user.email']},
    {id:'git',label:msg('Opções do Git'),icon:<FileCog size={15}/>,find:['init.defaultBranch','core.autocrlf','pull.rebase','fetch.prune','rerere',msg('Fim de linha'),msg('Avançado')]},
  ]},
  {label:msg('Conexões'),sections:[
    {id:'remote',label:msg('Contas'),icon:<GitHubMark size={14}/>,find:['GitHub','GitLab','Vercel','token']},
    {id:'ai',label:msg('IA local'),icon:<Cpu size={15}/>,find:[msg('Modelos'),msg('Mensagens e agrupamento'),'llama.cpp','commit']},
  ]},
  {label:null,sections:[
    {id:'news',label:msg('Novidades'),icon:<Sparkles size={15}/>,find:[msg('Receber versões beta')]},
  ]},
];
const SECTIONS=GROUPS.flatMap(g=>g.sections);
// Seções antigas que outras telas ainda podem pedir.
const ALIASES:Record<string,Section>={language:'general'};
// Busca sem acento e sem diferença de maiúsculas.
const fold=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const COLUMNS:[keyof Prefs['columns']|null,string][]=[['refs',msg('Branch / Tag')],[null,msg('Grafo')],[null,msg('Mensagem')],['actions',msg('CI/CD')],['author',msg('Autor')],['date',msg('Data')],['sha','SHA']];
const value=(list:Entry[]|null,key:string)=>list?.find(e=>e.key===key.toLowerCase())?.value??'';
const isTrue=(v:string)=>/^(true|yes|on|1)$/i.test(v);
const SECRET=/token|password|passwd|secret|extraheader|authorization/i;
const isWindows=navigator.userAgent.includes('Windows');

// Configurações gerais do Git com nome em português. '' = padrão do Git (a chave sai do arquivo).
type Curated={key:string;title:string;desc:string;kind:'text'|'bool'|'select';options?:[string,string][];placeholder?:string};
const CURATED:Curated[]=[
  {key:'init.defaultBranch',title:msg('Branch inicial de repositórios novos'),desc:msg('Nome da primeira branch quando um repositório é criado com git init.'),kind:'text',placeholder:msg('master (padrão do Git)')},
  {key:'core.autocrlf',title:msg('Fim de linha'),desc:msg('Conversão entre CRLF (Windows) e LF ao tirar arquivos do repositório e ao commitar.'),kind:'select',options:[['true',msg('Converter (comum no Windows)')],['input',msg('Só ao commitar (CRLF → LF)')],['false',msg('Nunca converter')]]},
  {key:'pull.rebase',title:msg('git pull com branches divergentes'),desc:msg('Vale para o git pull no terminal. No GitBriar, o Pull só avança a branch e, se ela divergiu, oferece o Pull com merge.'),kind:'select',options:[['false','Merge'],['true','Rebase']]},
  {key:'fetch.prune',title:msg('Limpar branches remotas apagadas'),desc:msg('No fetch do terminal, tira as origin/… que não existem mais no remoto. O fetch do GitBriar já faz isso.'),kind:'bool'},
  {key:'push.autoSetupRemote',title:msg('Criar a branch no remoto no primeiro push'),desc:msg('No terminal, git push de uma branch nova já cria a branch no remoto e passa a acompanhá-la, como o Push do GitBriar.'),kind:'bool'},
  {key:'rerere.enabled',title:msg('Lembrar resoluções de conflito'),desc:msg('Se o mesmo conflito aparecer de novo, o Git reaplica a resolução que você já fez (rerere).'),kind:'bool'},
  ...(isWindows?[{key:'core.longpaths',title:msg('Caminhos longos no Windows'),desc:msg('Permite arquivos com caminho de mais de 260 caracteres.'),kind:'bool'} as Curated]:[]),
];

function Switch({on,onChange,label,disabled}:{on:boolean;onChange:(v:boolean)=>void;label:string;disabled?:boolean}){
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`switch ${on?'on':''}`} onClick={()=>onChange(!on)}><span/></button>;
}
function Row({title,desc,children}:{title:ReactNode;desc?:ReactNode;children?:ReactNode}){
  return <div className="set-row"><div className="set-text"><b>{title}</b>{desc&&<span>{desc}</span>}</div>{children&&<div className="set-control">{children}</div>}</div>;
}
function Seg<T extends string|number>({value,options,onChange,label}:{value:T;options:[T,ReactNode][];onChange:(v:T)=>void;label:string}){
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v,text])=><button key={String(v)} type="button" role="radio" aria-checked={value===v} className={value===v?'on':''} onClick={()=>{if(value!==v)onChange(v);}}>{text}</button>)}</div>;
}

// Nome e e-mail com sugestões da conta do GitHub. Remonta (key) quando o valor gravado muda.
function IdentityForm({initial,suggest,onSave}:{initial:Identity;suggest:Suggest|null;onSave:(id:Identity)=>Promise<boolean>}){
  const [name,setName]=useState(initial.name),[email,setEmail]=useState(initial.email),[busy,setBusy]=useState(false);
  const changed=name.trim()!==initial.name||email.trim()!==initial.email;
  async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);try{await onSave({name:name.trim(),email:email.trim()});}finally{setBusy(false);}}
  return <form className="identity-form" onSubmit={submit}>
    <div className="clone-grid identity-grid">
      <label className="field"><span>{t('Nome')}</span><input value={name} onChange={e=>setName(e.target.value)} placeholder={t('Seu nome')} autoComplete="name" spellCheck={false}/></label>
      <label className="field"><span>{t('E-mail')}</span><input value={email} onChange={e=>setEmail(e.target.value)} placeholder={t('voce@exemplo.com')} autoComplete="email" spellCheck={false}/></label>
    </div>
    {!!suggest?.emails.length&&<div className="chips" aria-label={t('E-mails da sua conta do GitHub')}>{suggest.emails.map(e=><button type="button" key={e.email} className={`chip ${email.trim()===e.email?'on':''}`} onClick={()=>setEmail(e.email)} title={e.email}>{e.noreply?t('Privado (noreply do GitHub)'):e.email}{e.primary&&<span className="muted"> · {t('principal')}</span>}</button>)}</div>}
    <div className="connect-actions"><button className="btn primary sm" type="submit" disabled={busy||!changed||!name.trim()||!email.trim()}><Check size={13}/>{busy?t('Salvando…'):t('Salvar')}</button>{changed&&<button type="button" className="btn ghost sm" onClick={()=>{setName(initial.name);setEmail(initial.email);}}>{t('Desfazer')}</button>}</div>
  </form>;
}

// Campo de texto que grava ao sair dele ou com Enter; Esc volta ao valor gravado. Vazio = padrão do Git.
function TextSetting({saved,placeholder,label,onSave}:{saved:string;placeholder?:string;label:string;onSave:(v:string)=>Promise<boolean>}){
  const [text,setText]=useState(saved);
  useEffect(()=>setText(saved),[saved]);
  const commit=()=>{if(text.trim()!==saved)void onSave(text.trim()).then(ok=>{if(!ok)setText(saved);});};
  return <input className="set-input" aria-label={label} value={text} placeholder={placeholder} spellCheck={false} onChange={e=>setText(e.target.value)} onBlur={commit} onKeyDown={e=>{if(e.key==='Enter')(e.target as HTMLInputElement).blur();if(e.key==='Escape'){setText(saved);e.stopPropagation();}}}/>;
}

// Todas as chaves de um arquivo de configuração: filtrar, editar, apagar e criar.
function ConfigEditor({entries,onSet,onUnset}:{entries:Entry[]|null;onSet:(key:string,value:string)=>Promise<boolean>;onUnset:(key:string)=>Promise<boolean>}){
  const [filter,setFilter]=useState('');
  const [editing,setEditing]=useState<Entry|null>(null);
  const [draft,setDraft]=useState('');
  const [confirm,setConfirm]=useState<string|null>(null);
  const [newKey,setNewKey]=useState(''),[newValue,setNewValue]=useState('');
  const [busy,setBusy]=useState(false);
  const q=filter.trim().toLowerCase();
  const shown=(entries||[]).filter(e=>!q||e.key.includes(q)||(!SECRET.test(e.key)&&e.value.toLowerCase().includes(q)));
  async function run(fn:()=>Promise<boolean>,after:()=>void){setBusy(true);try{if(await fn())after();}finally{setBusy(false);}}
  if(!entries)return <p className="set-note"><LoaderCircle size={12} className="spinning"/> {t('Lendo a configuração…')}</p>;
  return <div className="cfg">
    <label className="cfg-filter"><Search size={13}/><input value={filter} onChange={e=>setFilter(e.target.value)} placeholder={t('Filtrar chaves e valores')} spellCheck={false}/></label>
    <div className="cfg-list">
      {!shown.length&&<p className="cfg-empty">{entries.length?t('Nada com esse filtro.'):t('Nenhuma chave neste arquivo ainda.')}</p>}
      {shown.map((e,i)=>{const secret=SECRET.test(e.key),isEditing=editing?.key===e.key&&!e.multi;return <div key={e.key+'\0'+i} className={`cfg-row ${isEditing?'editing':''}`}>
        <code className="cfg-key" title={e.key}>{e.key}</code>
        {isEditing?<form className="cfg-edit" onSubmit={ev=>{ev.preventDefault();void run(()=>onSet(e.key,draft),()=>setEditing(null));}}>
          <input autoFocus value={draft} onChange={ev=>setDraft(ev.target.value)} spellCheck={false} aria-label={t('Valor de {key}',{key:e.key})} onKeyDown={ev=>{if(ev.key==='Escape'){setEditing(null);ev.stopPropagation();}}}/>
          <button className="btn primary xs" type="submit" disabled={busy||draft===e.value}>{t('Salvar')}</button><button className="btn ghost xs" type="button" onClick={()=>setEditing(null)}>{t('Cancelar')}</button>
        </form>
        :<code className="cfg-value" title={secret?t('Valor escondido: clique no lápis para ver e editar'):e.value}>{secret?'••••••••':e.value||<span className="muted">{t('(vazio)')}</span>}</code>}
        {!isEditing&&<span className="cfg-actions">
          <button className="icon-btn" disabled={e.multi||busy} title={e.multi?t('Chave com vários valores: apague e crie de novo'):t('Editar')} aria-label={t('Editar {key}',{key:e.key})} onClick={()=>{setEditing(e);setDraft(e.value);setConfirm(null);}}><Pencil size={13}/></button>
          {confirm===e.key?<button className="btn danger xs" disabled={busy} onClick={()=>void run(()=>onUnset(e.key),()=>setConfirm(null))}>{e.multi?t('Apagar todos'):t('Apagar')}</button>
          :<button className="icon-btn" disabled={busy} title={t('Apagar')} aria-label={t('Apagar {key}',{key:e.key})} onClick={()=>setConfirm(e.key)}><Trash2 size={13}/></button>}
        </span>}
      </div>;})}
    </div>
    <form className="cfg-add" onSubmit={e=>{e.preventDefault();void run(()=>onSet(newKey.trim(),newValue),()=>{setNewKey('');setNewValue('');});}}>
      <input value={newKey} onChange={e=>setNewKey(e.target.value)} placeholder={t('seção.nome (ex.: core.editor)')} aria-label={t('Nova chave')} spellCheck={false}/>
      <input value={newValue} onChange={e=>setNewValue(e.target.value)} placeholder={t('valor')} aria-label={t('Valor da nova chave')} spellCheck={false}/>
      <button className="btn ghost sm" type="submit" disabled={busy||!newKey.trim()}><Plus size={13}/>{t('Adicionar')}</button>
    </form>
  </div>;
}

// Uma aba na lista de ordem e nomes da Barra de projetos: arrastar pela alça (ou pelas setas) muda a ordem; o
// campo muda o nome mostrado na aba (Enter ou sair do campo grava; vazio volta ao nome da pasta).
function TabOrderRow({tab,first,last,dragged,onMove,onRename,onDragStart,onDragEnd,onDragOver}:{tab:Tab;first:boolean;last:boolean;dragged:boolean;onMove:(step:number)=>void;onRename:(label:string)=>void;onDragStart:()=>void;onDragEnd:()=>void;onDragOver:()=>void}){
  const [value,setValue]=useState(tab.label||tab.name);
  useEffect(()=>{setValue(tab.label||tab.name);},[tab.label,tab.name]);
  const save=()=>{const v=value.trim();if(v!==(tab.label||tab.name))onRename(v===tab.name?'':v);else if(!v)setValue(tab.label||tab.name);};
  return <div role="listitem" className={`set-row tab-order-row ${dragged?'dragging':''}`} draggable
    onDragStart={e=>{if((e.target as HTMLElement).closest('input')){e.preventDefault();return;}e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',tab.root);onDragStart();}}
    onDragEnd={onDragEnd} onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect='move';onDragOver();}} onDrop={e=>e.preventDefault()}>
    <GripVertical size={15} className="tab-order-grip" aria-hidden="true"/>
    <label className="tab-order-name"><input value={value} maxLength={60} spellCheck={false} placeholder={tab.name} aria-label={t('Nome da aba de {path}',{path:tab.root})}
      onChange={e=>setValue(e.target.value)} onBlur={save} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();save();}else if(e.key==='Escape'&&value!==(tab.label||tab.name)){e.preventDefault();e.stopPropagation();setValue(tab.label||tab.name);}}}/>
      <span title={tab.root}>{tab.root}</span></label>
    <div className="tab-order-actions">
      {tab.label&&<button type="button" className="icon-btn" title={t('Voltar ao nome da pasta ({name})',{name:tab.name})} aria-label={t('Voltar ao nome da pasta ({name})',{name:tab.name})} onClick={()=>onRename('')}><RotateCcw size={14}/></button>}
      <button type="button" className="icon-btn" disabled={first} title={t('Mover para a esquerda')} aria-label={t('Mover {name} para a esquerda',{name:tab.label||tab.name})} onClick={()=>onMove(-1)}><ChevronUp size={15}/></button>
      <button type="button" className="icon-btn" disabled={last} title={t('Mover para a direita')} aria-label={t('Mover {name} para a direita',{name:tab.label||tab.name})} onClick={()=>onMove(1)}><ChevronDown size={15}/></button>
    </div>
  </div>;
}

// Tela de configurações: aberta pela engrenagem da barra superior (ou Ctrl+,) e fechada com Esc.
// As preferências da interface valem na hora para todas as abas; as do Git são gravadas pelo próprio Git.
// version: a do app instalado (undefined no modo navegador), para marcar a versão em uso nas Novidades.
// onSection: avisa a seção aberta (o botão de Novidades da barra superior fica marcado quando é 'news').
// betaAvailable: AppImage ou .deb, os pacotes que recebem as versões beta (o atualizador avisa).
export function SettingsScreen({prefs,onPrefs,repo,tabs=[],onMoveTab,onRenameTab,version,betaAvailable,initial,onClose,onSection}:{prefs:Prefs;onPrefs:(patch:Partial<Prefs>)=>void|Promise<void>;repo:{root:string;name:string}|null;tabs?:Tab[];onMoveTab?:(root:string,step:number)=>void;onRenameTab?:(root:string,label:string)=>void;version?:string;betaAvailable?:boolean;initial?:string;onClose:()=>void;onSection?:(section:string)=>void}){
  const [section,setSection]=useState<Section>(()=>{const wanted=initial&&(ALIASES[initial]??initial);return SECTIONS.find(x=>x.id===wanted)?.id??'general';});
  const [query,setQuery]=useState('');
  useEffect(()=>{onSection?.(section);},[section,onSection]);
  const [global,setGlobal]=useState<Entry[]|null>(null);
  const [local,setLocal]=useState<Entry[]|null>(null);
  const [gh,setGh]=useState<GitHubStatus|null>(null);
  const [gl,setGl]=useState<GitLabStatus|null>(null);
  const [vc,setVc]=useState<VercelStatus|null>(null);
  const [suggest,setSuggest]=useState<Suggest|null>(null);
  const [localMode,setLocalMode]=useState<'global'|'custom'|null>(null);
  const [advanced,setAdvanced]=useState<Scope>('global');
  const [error,setError]=useState('');
  const [toast,setToast]=useState('');
  const [draggedTab,setDraggedTab]=useState<string|null>(null);
  const root=repo?.root;

  useEffect(()=>{
    api('git-config?scope=global').then(r=>setGlobal(r.entries)).catch(e=>setError((e as Error).message));
    api('github').then(setGh).catch(()=>{});
    api('gitlab').then(setGl).catch(()=>{});
    api('vercel').then(setVc).catch(()=>{});
  },[]);
  useEffect(()=>{setLocal(null);setLocalMode(null);if(root)api('git-config?scope=local',undefined,undefined,root).then(r=>setLocal(r.entries)).catch(()=>{});},[root]);
  useEffect(()=>{if(!gh?.connected){setSuggest(null);return;}api('github/identity').then(setSuggest).catch(()=>{});},[gh?.connected]);
  useEffect(()=>{if(toast){const timer=setTimeout(()=>setToast(''),2500);return()=>clearTimeout(timer);}},[toast]);

  // Grava pelo servidor e troca a lista do escopo pela que ele devolve. false = deu erro (aparece embaixo).
  async function config(op:'set'|'unset'|'identity',scope:Scope,body:object,done=t('Salvo.')){
    setError('');
    try{const r=await api('git-config/'+op,{scope,...body},undefined,scope==='local'?root:undefined);(scope==='local'?setLocal:setGlobal)(r.entries);setToast(done);return true;}
    catch(e){setError((e as Error).message);return false;}
  }
  const setKey=(scope:Scope,key:string,v:string)=>v===''?config('unset',scope,{key}):config('set',scope,{key,value:v});
  async function disconnect(){setError('');try{setGh(await api('github/disconnect',{}));}catch(e){setError((e as Error).message);}}
  async function disconnectGitLab(){setError('');try{setGl(await api('gitlab/disconnect',{}));}catch(e){setError((e as Error).message);}}
  async function disconnectVercel(){setError('');try{setVc(await api('vercel/disconnect',{}));}catch(e){setError((e as Error).message);}}

  const g={name:value(global,'user.name'),email:value(global,'user.email')};
  const l={name:value(local,'user.name'),email:value(local,'user.email')};
  const custom=!!(l.name||l.email),mode=localMode??(custom?'custom':'global');
  const avatar=gh?.user?.avatar?gh.user.avatar+(gh.user.avatar.includes('?')?'&':'?')+'s=64':null;

  const graph=<>
    <h2>{t('Grafo')}</h2>
    <p className="set-lead">{t('Como o histórico aparece, em todas as abas.')}</p>
    <h3>{t('Colunas')}</h3>
    <div className="col-chips" role="group" aria-label={t('Colunas do grafo')}>{COLUMNS.map(([k,label])=>k
      ?<button key={label} type="button" aria-pressed={prefs.columns[k]} className={`col-chip ${prefs.columns[k]?'on':''}`} onClick={()=>onPrefs({columns:{...prefs.columns,[k]:!prefs.columns[k]}})}>{prefs.columns[k]?<Check size={12}/>:<span className="col-chip-box"/>}{t(label)}</button>
      :<span key={label} className="col-chip fixed" title={t('Sempre visível')}><Lock size={11}/>{t(label)}</span>)}</div>
    <p className="set-note">{t('A coluna CI/CD aparece quando há execuções do GitHub Actions ou do GitLab CI, deploys da Vercel ou uma espera ativa nos commits do grafo.')}</p>
    <p className="set-note">{t('Grafo e Mensagem ficam sempre. Com a janela estreita, a coluna SHA sai para a mensagem caber; o hash continua no painel do commit.')}</p>
    <div className="set-group">
      <Row title={t('Autor dos commits')} desc={prefs.avatars==='photo'
        ?t('A foto da conta do GitHub ligada ao e-mail do commit ou, sem ela, a do Gravatar. Para isso o GitBriar consulta esses serviços pela internet; ao Gravatar vai só um código gerado a partir do e-mail. Quem não tem foto fica com as iniciais.')
        :t('As iniciais do nome, sem consultar nada fora do computador.')}>
        <Seg label={t('Autor dos commits')} value={prefs.avatars} options={[['initials',t('Iniciais')],['photo',t('Foto')]]} onChange={v=>onPrefs({avatars:v})}/>
      </Row>
      <Row title={t('Data')} desc={t('Na coluna Data; passe o mouse para ver a data completa.')}>
        <Seg label={t('Formato da data')} value={prefs.dates} options={[['absolute',t('11 nov., 15:02')],['relative',t('há 3 h')]]} onChange={v=>onPrefs({dates:v})}/>
      </Row>
      <Row title={t('Esmaecer commits fora da branch atual')} desc={t('Os commits que a branch atual não contém ficam mais apagados, e os ícones deles, um pouco menos.')}>
        <Switch label={t('Esmaecer commits fora da branch atual')} on={prefs.dimOffBranch} onChange={v=>onPrefs({dimOffBranch:v})}/>
      </Row>
      <Row title={t('Barra de CI/CD')} desc={t('Barra flutuante sobre o grafo com o progresso do workflow, da pipeline ou do deploy da branch atual. Aparece só no grafo e nos repositórios com execuções.')}>
        <Switch label={t('Barra de CI/CD')} on={prefs.actionsBar} onChange={v=>onPrefs({actionsBar:v})}/>
      </Row>
    </div>
  </>;

  const bar=prefs.tabBar,setBar=(patch:Partial<Prefs['tabBar']>)=>onPrefs({tabBar:{...bar,...patch}});
  const onlyName=!bar.branch&&!bar.changes&&!bar.status;
  const tabBar=<>
    <h2>{t('Barra de projetos')}</h2>
    <p className="set-lead">{t('As abas dos repositórios abertos, no alto da janela.')}</p>
    <h3>{t('O que cada aba mostra')}</h3>
    <div className="set-group">
      <Row title={t('Exibição')} desc={onlyName?t('Cada aba mostra só o nome do projeto.'):t('O nome do projeto e os detalhes ligados abaixo.')}>
        <Seg label={t('Exibição')} value={onlyName?'name':'details'} options={[['name',t('Só o nome')],['details',t('Nome e detalhes')]]} onChange={v=>setBar(v==='name'?{branch:false,changes:false,status:false}:{branch:true,changes:true,status:true})}/>
      </Row>
      <Row title={t('Branch atual')} desc={t('O nome da branch ao lado do nome do projeto.')}>
        <Switch label={t('Branch atual')} on={bar.branch} onChange={v=>setBar({branch:v})}/>
      </Row>
      <Row title={t('Alterações não commitadas')} desc={t('Um ponto amarelo quando há arquivos alterados que ainda não foram commitados.')}>
        <Switch label={t('Alterações não commitadas')} on={bar.changes} onChange={v=>setBar({changes:v})}/>
      </Row>
      <Row title={t('Operação em andamento e conflito')} desc={t('Um ícone girando durante pull, push e outras operações, e um alerta quando há conflito de merge.')}>
        <Switch label={t('Operação em andamento e conflito')} on={bar.status} onChange={v=>setBar({status:v})}/>
      </Row>
      <Row title={t('Botão de fechar')} desc={t('O X de cada aba. O botão do meio do mouse fecha a aba de qualquer jeito.')}>
        <Seg label={t('Botão de fechar')} value={bar.close} options={[['hover',t('Ao passar o mouse')],['always',t('Sempre')]]} onChange={v=>setBar({close:v})}/>
      </Row>
    </div>
    <h3>Worktrees</h3>
    <div className="set-group">
      <Row title={t('Checkout de worktree')} desc={prefs.worktreeCheckout==='same'
        ?t('A aba atual passa a mostrar a worktree, com uma moldura laranja enquanto estiver nela.')
        :t('A worktree abre em outra aba, e a atual continua onde está.')}>
        <Seg label={t('Checkout de worktree')} value={prefs.worktreeCheckout} options={[['tab',t('Nova aba')],['same',t('Mesma aba')]]} onChange={v=>onPrefs({worktreeCheckout:v})}/>
      </Row>
    </div>
    <h3>{t('Ordem e nomes')}</h3>
    <p className="set-note block">{tx('Arraste as abas para os lados na própria barra, ou mude a ordem aqui. O nome vale só no GitBriar: a pasta continua com o nome dela. <kbd>Ctrl+Shift+PageUp</kbd> e <kbd>Ctrl+Shift+PageDown</kbd> movem a aba aberta.')}</p>
    {tabs.length?<div className="set-group tab-order" role="list" aria-label={t('Ordem das abas')}>
      {tabs.map((tab,i)=><TabOrderRow key={tab.root} tab={tab} first={i===0} last={i===tabs.length-1} dragged={draggedTab===tab.root}
        onMove={step=>onMoveTab?.(tab.root,step)} onRename={label=>onRenameTab?.(tab.root,label)}
        onDragStart={()=>setDraggedTab(tab.root)} onDragEnd={()=>setDraggedTab(null)}
        onDragOver={()=>{if(!draggedTab||draggedTab===tab.root)return;const order=tabs.map(x=>x.root),from=order.indexOf(draggedTab);onMoveTab?.(draggedTab,i-from);}}/>)}
    </div>:<p className="set-note">{t('Nenhum repositório aberto.')}</p>}
  </>;

  const identity=<>
    <h2>{t('Nome e e-mail')}</h2>
    <p className="set-lead">{t('Vão em cada commit que você fizer. O GitHub usa o e-mail para ligar o commit à sua conta.')}</p>
    <h3>{t('Em todos os repositórios')}</h3>
    <div className="set-group pad">
      {!global?<p className="set-note"><LoaderCircle size={12} className="spinning"/> {t('Lendo a configuração…')}</p>
      :<IdentityForm key={g.name+'\n'+g.email} initial={g} suggest={suggest} onSave={id=>config('identity','global',id,t('Nome e e-mail salvos.'))}/>}
    </div>
    {repo&&<>
      <h3>{t('Neste repositório')} <span className="set-h3-sub">· {repo.name}</span></h3>
      <div className="set-group pad">
        <Seg label={t('Nome e e-mail neste repositório')} value={mode} options={[['global',t('Os mesmos de todos')],['custom',t('Outros só aqui')]]}
          onChange={async v=>{if(v==='global'&&custom){if(await config('identity','local',{clear:true},t('O repositório voltou a usar o nome e o e-mail de todos.')))setLocalMode(null);}else setLocalMode(v);}}/>
        {mode==='global'
          ?<p className="set-note">{tx('Os commits de {repo} saem como <b>{name}</b> <{email}>.',{repo:repo.name,name:g.name||t('(sem nome)'),email:g.email||t('sem e-mail')})}</p>
          :<><p className="set-note">{t('Útil para separar o e-mail do trabalho do pessoal. Fica gravado só em {repo} (.git/config).',{repo:repo.name})}</p>
            <IdentityForm key={l.name+'\n'+l.email} initial={custom?l:g} suggest={suggest} onSave={async id=>{const ok=await config('identity','local',id,t('Nome e e-mail de {repo} salvos.',{repo:repo.name}));if(ok)setLocalMode(null);return ok;}}/></>}
      </div>
    </>}
  </>;

  const remote=<>
    <h2>{t('Contas')}</h2>
    <p className="set-lead">{prefs.avatars==='photo'?t('Contas usadas para clonar, fazer fetch, pull e push por HTTPS, acompanhar o CI/CD e achar as fotos dos autores (GitHub).'):t('Contas usadas para clonar, fazer fetch, pull e push por HTTPS e acompanhar o CI/CD.')}</p>
    <h3>{t('Conta do GitHub')}</h3>
    <div className="set-group pad">
      {!gh?<p className="set-note"><LoaderCircle size={12} className="spinning"/> {t('Verificando…')}</p>
      :gh.connected&&gh.user?<div className="set-account">
          {avatar?<img src={avatar} alt="" width={36} height={36}/>:<span className="set-account-icon"><GitHubMark size={18}/></span>}
          <div className="set-text"><b>{gh.user.name||gh.user.login}</b><span>@{gh.user.login} · {t('conectado via {source}',{source:sourceLabel(gh.source)})}</span></div>
          <button className="btn ghost sm" onClick={disconnect}><LogOut size={13}/>{t('Desconectar')}</button>
        </div>
      :<GitHubConnect status={gh} onConnected={setGh} onForget={disconnect} intro={t('Conecte para escolher entre os seus repositórios ao clonar, inclusive os privados, e fazer fetch, pull e push sem configurar mais nada.')}/>}
    </div>
    <h3>{t('Conta do GitLab')}</h3>
    <div className="set-group pad">
      {!gl?<p className="set-note"><LoaderCircle size={12} className="spinning"/> {t('Verificando…')}</p>
      :gl.connected&&gl.user?<AccountRow icon={<GitLabMark size={18}/>} avatar={gl.user.avatar} title={gl.user.name||gl.user.login} detail={`@${gl.user.login} · ${gl.host} · ${t('conectado via {source}',{source:gitlabSourceLabel(gl.source)})}`} onDisconnect={disconnectGitLab}/>
      :<GitLabConnect status={gl} onConnected={setGl} onForget={disconnectGitLab} intro={t('Para clonar da lista de projetos, fazer fetch, pull e push em https:// sem configurar mais nada e acompanhar o GitLab CI de cada commit.')}/>}
    </div>
    <h3>Vercel</h3>
    <div className="set-group pad">
      {!vc?<p className="set-note"><LoaderCircle size={12} className="spinning"/> {t('Verificando…')}</p>
      :vc.connected&&vc.user?<AccountRow icon={<VercelMark size={16}/>} title={vc.user.name||vc.user.login} detail={`@${vc.user.login} · ${t('deploys no painel de CI/CD')}`} onDisconnect={disconnectVercel}/>
      :<VercelConnect status={vc} onConnected={setVc} onForget={disconnectVercel} intro={t('Para acompanhar no grafo os deploys de cada commit, como o Actions: preview ou produção, aviso quando termina e as linhas de erro do build. Vale para os projetos da Vercel ligados ao repositório no GitHub ou no GitLab.')}/>}
    </div>
  </>;

  const git=<>
    <h2>{t('Opções do Git')}</h2>
    <p className="set-lead">{t('Configurações do Git para todos os repositórios deste computador (arquivo global, ~/.gitconfig). Valem no GitBriar e no terminal.')}</p>
    <div className="set-group">
      {CURATED.map(c=>{const v=value(global,c.key);return <Row key={c.key} title={t(c.title)} desc={<>{t(c.desc)} <code className="set-key">{c.key}</code></>}>
        {!global?<LoaderCircle size={13} className="spinning muted"/>
        :c.kind==='bool'?<Switch label={t(c.title)} on={isTrue(v)} onChange={on=>void setKey('global',c.key,on?'true':'')}/>
        :c.kind==='select'?<select className="set-input" aria-label={t(c.title)} value={c.options!.some(([o])=>o===v.toLowerCase())?v.toLowerCase():v} onChange={e=>void setKey('global',c.key,e.target.value)}>
            <option value="">{t('Padrão do Git')}</option>
            {c.options!.map(([o,label])=><option key={o} value={o}>{t(label)}</option>)}
            {v&&!c.options!.some(([o])=>o===v.toLowerCase())&&<option value={v}>{v}</option>}
          </select>
        :<TextSetting label={t(c.title)} saved={v} placeholder={c.placeholder&&t(c.placeholder)} onSave={text=>setKey('global',c.key,text)}/>}
      </Row>;})}
    </div>
    <h3>{t('Avançado')}</h3>
    <p className="set-note">{t('Todas as chaves do arquivo, para o que não está acima. As mudanças valem na hora: mexa só no que você conhece.')}</p>
    {repo&&<Seg label={t('Arquivo de configuração')} value={advanced} options={[['global','Global (~/.gitconfig)'],['local',`${repo.name} (.git/config)`]]} onChange={setAdvanced}/>}
    <ConfigEditor key={advanced==='local'&&repo?root:'global'} entries={advanced==='local'&&repo?local:global} onSet={(k,v)=>config('set',advanced==='local'&&repo?'local':'global',{key:k,value:v})} onUnset={k=>config('unset',advanced==='local'&&repo?'local':'global',{key:k},t('Chave apagada.'))}/>
  </>;

  const system=LANGS.find(x=>x.id===detectLang())!;
  const general=<>
    <h2>{t('Geral')}</h2>
    <p className="set-lead">{t('Idioma, busca no remoto e atualizações do GitBriar.')}{version&&<> {t('Você está usando o GitBriar {version}.',{version})}</>}</p>
    <h3>{t('Idioma')}</h3>
    <p className="set-note">{t('Idioma das telas e das mensagens do GitBriar. O que vem direto do Git, como a saída dos comandos, aparece como o Git escreve.')}</p>
    <div className="lang-list" role="radiogroup" aria-label={t('Idioma')}>
      {([['auto',t('Automático'),t('Segue o idioma do sistema (agora: {name}).',{name:system.name})],...LANGS.map(x=>[x.id,x.name,null])] as [Prefs['lang'],string,string|null][]).map(([id,name,note])=>
        <button key={id} type="button" role="radio" aria-checked={prefs.lang===id} className={`lang-option ${prefs.lang===id?'on':''}`} onClick={()=>{if(prefs.lang!==id)onPrefs({lang:id});}}>
          <span className="lang-radio">{prefs.lang===id&&<Check size={12}/>}</span><span className="set-text"><b>{name}</b>{note&&<span>{note}</span>}</span>
        </button>)}
    </div>
    <h3>{t('Sincronização')}</h3>
    <div className="set-group">
      <Row title={t('Buscar novidades no remoto')} desc={t('Fetch em segundo plano na aba aberta, para mostrar o que chegou no remoto. Desligado, só busca quando você clica em Fetch ou Pull.')}>
        <Seg label={t('Intervalo da busca automática')} value={prefs.autoFetch} options={[[0,t('Desligado')],[3,'3 min'],[10,'10 min'],[30,'30 min']]} onChange={v=>onPrefs({autoFetch:v})}/>
      </Row>
    </div>
    {betaAvailable&&<><h3>{t('Atualizações')}</h3>
    <div className="set-group">
      <Row title={t('Receber versões beta')} desc={t('Builds de teste da branch beta, com correções e melhorias antes da versão estável. Só para Linux (AppImage e .deb). Quando sai uma estável mais nova, ela chega normalmente.')}>
        <Switch label={t('Receber versões beta')} on={prefs.betaUpdates} onChange={v=>void Promise.resolve(onPrefs({betaUpdates:v})).then(()=>{if(v)void window.briar?.update?.check();})}/>
      </Row>
    </div></>}
  </>;

  // Data da versão (AAAA-MM-DD) como dia local, sem passar por UTC, que voltaria um dia no Brasil.
  const day=(iso:string)=>{const [y,m,d]=iso.split('-').map(Number);return dateFormat({day:'numeric',month:'long',year:'numeric'}).format(new Date(y,m-1,d));};
  const news=<>
    <h2>{t('Novidades')}</h2>
    <p className="set-lead">{t('O que mudou em cada versão do GitBriar, da mais nova para a mais antiga.')}{version&&<> {t('Você está usando o GitBriar {version}.',{version})}</>}</p>
    {betaAvailable&&<p className="set-note">{t('Versões beta:')} <button type="button" className="linkish" onClick={()=>setSection('general')}>{prefs.betaUpdates?t('recebendo (mudar em Geral)'):t('desligadas (mudar em Geral)')}</button></p>}
    <div className="changelog">{CHANGELOG.map(r=><section key={r.version} className={`cl-release ${r.version===version?'current':''}`} aria-labelledby={`cl-${r.version}`}>
      <div className="cl-head"><h3 id={`cl-${r.version}`}>{r.version}</h3>{r.version===version&&<span className="cl-badge">{t('esta versão')}</span>}<time dateTime={r.date}>{day(r.date)}</time></div>
      <ul>{r.items.map(item=><li key={item}>{tx(item)}</li>)}</ul>
    </section>)}</div>
  </>;

  const q=fold(query.trim());
  const found=q?SECTIONS.filter(x=>[x.label,...x.find].some(text=>fold(t(text)).includes(q)||fold(text).includes(q))):SECTIONS;
  // Uma seção só na busca: ela já abre.
  const only=q&&found.length===1?found[0].id:null;
  useEffect(()=>{if(only)setSection(only);},[only]);

  return <div className="settings-wrap">
    <section className="settings-card" aria-labelledby="settings-title">
      <nav className="settings-nav" aria-label={t('Seções das configurações')}>
        <h1 id="settings-title"><Settings size={18}/>{t('Configurações')}</h1>
        <div className="settings-search"><Search size={13}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={t('Buscar nas configurações')} aria-label={t('Buscar nas configurações')} spellCheck={false}
          onKeyDown={e=>{if(e.key==='Enter'&&found[0]){setSection(found[0].id);}else if(e.key==='Escape'&&query){e.preventDefault();e.stopPropagation();setQuery('');}}}/>
          {query&&<button type="button" aria-label={t('Limpar busca')} onClick={()=>setQuery('')}><X size={12}/></button>}</div>
        {GROUPS.map((g,i)=>{const list=g.sections.filter(x=>found.includes(x));if(!list.length)return null;return <div key={i} className={`settings-group ${g.label?'':'bottom'}`} role="group" aria-label={g.label?t(g.label):undefined}>
          {g.label&&<div className="settings-group-label">{t(g.label)}</div>}
          {list.map(x=><button key={x.id} className={section===x.id?'on':''} aria-current={section===x.id?'page':undefined} onClick={()=>setSection(x.id)}>{x.icon}{t(x.label)}</button>)}
        </div>;})}
        {!found.length&&<p className="settings-empty">{t('Nada encontrado.')}</p>}
      </nav>
      <div className="settings-main">
        <button className="icon-btn settings-close" aria-label={t('Fechar configurações')} title={t('Fechar (Esc)')} onClick={onClose}><X size={16}/></button>
        {section==='general'?general:section==='graph'?graph:section==='tabs'?tabBar:section==='identity'?identity:section==='remote'?remote:section==='git'?git:section==='ai'?<Suspense fallback={<p className="set-note"><LoaderCircle size={12} className="spinning"/> {t('Carregando…')}</p>}><LocalAISection repo={repo}/></Suspense>:news}
      </div>
    </section>
    {error&&<div className="error-toast" role="alert"><CircleAlert size={15}/><span>{error}</span><button aria-label={t('Dispensar erro')} onClick={()=>setError('')}><X size={14}/></button></div>}
    {toast&&<div className="toast" role="status"><Check size={15}/>{toast}</div>}
  </div>;
}
