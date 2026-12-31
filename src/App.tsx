import {lazy,Suspense,useCallback,useEffect,useId,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {
  Archive,ArchiveRestore,CloudDownload,FastForward,ArrowDown,ArrowDownToLine,Download,LoaderCircle,RotateCw,ArrowLeft,ArrowRight,ArrowUp,ArrowUpToLine,Check,ChevronDown,ChevronRight,ChevronsUpDown,CircleAlert,CircleHelp,Cloud,Copy,ExternalLink,
  FileCode2,Folder,FolderGit2,GitBranch,GitBranchPlus,GitCommitHorizontal,GitMerge,GitPullRequestCreate,ShieldAlert,Laptop,LockKeyhole,Maximize2,Minus,Pencil,Plus,
  FlaskConical,Gift,Play,Radar,RefreshCw,Search,Send,Settings,Settings2,Sparkles,Sprout,Tag,Terminal,Trash2,TriangleAlert,Undo2,X,
  Cherry,RotateCcw,SkipForward,Square,PencilLine,GitPullRequest,GitPullRequestArrow,LocateFixed,MessageSquareText,Link2,Unlink,FolderOpen
} from 'lucide-react';
import {ancestors,laneGeometry,layoutGraph,palette,type History,type Commit} from './history';
import {api} from './api';
import {hasGraphActions} from './actions-state';
import {ClonePanel} from './Clone';
import {SetupWizard,type SetupState} from './Setup';
import {SettingsScreen} from './Settings';
import {CHANGELOG,unseenReleases} from './changelog';
import {PREFS_DEFAULT,type Prefs} from './prefs';
import {useAvatars} from './avatars';
import {dateFormat,detectLang,getLang,locale,msg,relativeFormat,setLang,t,tx,type Lang} from './i18n';
import {Brand} from './Brand';
import {ContextMenu,isMenuKey,menuAt,type Menu,type MenuItem,type MenuTrigger} from './ContextMenu';
import {RadarIndicator,RadarToast,radarName,radarRef,useConflictRadar} from './ConflictRadar';
import {useSmartCommit,type ExecResult} from './smart-commit';
import {ActionsIndicator,ActionsToast,ciTitle,useGitHubActions} from './GitHubActions';
import {DiffCode} from './DiffCode';
import {ConflictResolver} from './ConflictResolver';
import {Publish,type PublishInput} from './Publish';
import {PullRequest,type PrForge,type PrRequest} from './PullRequest';
import {openLink} from './links';
import {RunCommands,RunDock,RunNav,commandName,runLive,useRunner,type RunCommand} from './Runner';
import {DEMO,DEMO_BUILD,enterDemo,exitDemo} from './demo/flag';
import {TabBar,moveTo,tabTitle,type Tab,type TabMeta} from './TabBar';

const GitHubActionsProgress=lazy(()=>import('./GitHubActionsProgress'));
const GitHubActionsPanel=lazy(()=>import('./GitHubActionsPanel'));
const ConflictRadarPanel=lazy(()=>import('./ConflictRadarPanel'));
const SmartCommitPanel=lazy(()=>import('./SmartCommitPanel'));
const SmartCommitResult=lazy(()=>import('./SmartCommitPanel').then(m=>({default:m.SmartCommitResult})));

type FileState={path:string;oldPath?:string;index:string;worktree:string;staged:boolean;unstaged:boolean;untracked:boolean;conflicted:boolean;additions?:number;deletions?:number;binary?:boolean};
type BranchRef={name:string;sha:string;remote:boolean;upstream?:string|null;ahead?:number;behind?:number};
// Pasta de trabalho do mesmo repositório (git worktree). branch null: HEAD destacado; prunable: a pasta sumiu;
// current: é a pasta aberta nesta aba; main: a worktree principal.
type Worktree={path:string;head:string|null;branch:string|null;detached:boolean;locked:boolean;prunable:boolean;main:boolean;current:boolean};
type WorktreePreview=Worktree&{files:number;suggested:string|null};
// PR (GitHub) ou MR (GitLab) aberto. ref: "remoto/branch de origem".
type OpenRequest={ref:string;remote:string;kind:'github'|'gitlab';source:string;number:number;url:string;title:string;target:string;draft:boolean};
type Stash={sha:string;index:number;base:string|null;untracked:boolean;date:string;branch:string|null;message:string;auto?:boolean};
// Operação parada no meio (em geral por conflito). source é o lado que chega; ours, o rótulo da sua versão
// (no rebase, a base onde os commits estão sendo reaplicados).
type OpKind='merge'|'cherry-pick'|'revert'|'rebase';
type Operation={kind?:OpKind;message:string;source?:string|null;ours?:string|null;branch?:string|null;step?:number;total?:number};
// Como voltar uma branch para onde estava (desfazer reset, cherry-pick, revert ou rebase).
type Move={branch:string;from:string;to:string;mode:'soft'|'mixed'|'hard';stash?:string|null};
type Status={root:string;lastTag:string|null;branch:string|null;head:string|null;files:FileState[];merging:Operation|null;branches:BranchRef[];tags:{name:string;sha:string}[];upstream:string|null;ahead:number;behind:number;remote:string|null;remotes:string[];lastFetch:string|null;autoFetchError:string|null;stashes:Stash[];waitingStash?:string|null;worktrees?:Worktree[];indexFingerprint:string;conflicted:boolean;audit:{command:string;output:string;date:string;success:boolean}[]};
type State={status:Status|null;history:(History&{truncated?:boolean})|null;initialError:string};
type ResetPreview={branch:string|null;to:string;sha?:string;toSha?:string;ahead:number;behind:number;commits:{sha:string;subject:string}[];current?:boolean;dirty?:boolean;merging?:boolean};
type Dialog='operations'|'help'|'branch'|'merge'|'push'|'publish'|'pull'|'discard'|'tag'|'delete-branch'|'delete-tag'|'stash'|'stash-branch'|'rebase'|'reset'|'rename'|'force-push'|'pull-request'|'reset-remote'|'worktree-convert'|'run-commands'|null;
type RebasePreview={branch:string;onto:string;replay:number;incoming:number;published:number;conflicts:string[]};
// Nome da operação como aparece na tela (igual nos três idiomas).
const OP_NAME:Record<OpKind,string>={merge:'Merge','cherry-pick':'Cherry-pick',revert:'Revert',rebase:'Rebase'};
// Próxima versão a partir da última tag: v1.0.4 → v1.0.5 (soma 1 no último número), sem repetir uma existente.
function nextTag(last:string|null,existing:string[]){
  const bump=(t:string)=>{const m=/(\d+)(?!.*\d)/.exec(t);if(!m)return t+'.1';return t.slice(0,m.index)+String(Number(m[1])+1).padStart(m[1].length,'0')+t.slice(m.index+m[1].length);};
  let next=last?bump(last):'v1.0.0';for(let i=0;i<500&&existing.includes(next);i++)next=bump(next);return next;
}
type Workspace={tabs:Tab[];active:string|null;recent:{root:string;name:string;label?:string;open:boolean}[];cloneDir:string;initialError:string};
type Choice={path:string;staged:boolean;sha?:string;conflicted?:boolean;stash?:boolean};
// worktree: a branch está aberta em outra worktree, ou (sem local/remote) é o HEAD destacado de uma worktree.
type Label={key:string;text:string;local?:string;remote?:string;tag?:boolean;worktree?:Worktree;current:boolean;sha:string};
type Preview={branch:string;current:string|null;into:string;needsCheckout:boolean;intoRemote:boolean;incoming:number;fastForward:boolean;inPlace?:boolean;hasConflicts?:boolean;conflicts:string[]};
type Update={current:string;kind:string;auto:boolean;betaAvailable?:boolean;status:'disabled'|'idle'|'checking'|'none'|'available'|'downloading'|'ready'|'installing'|'error';version?:string;percent?:number;error?:string;detail?:string;checkedAt?:number};
// Erro do atualizador para mostrar: o texto vem do Electron em português (t() traduz pelo dicionário
// comum; o que vem de fora, como erros de rede, fica como veio) e detail ("HTTP 403") não se traduz.
const updateError=(u:{error?:string;detail?:string})=>t(u.error||'')+(u.detail?` (${u.detail})`:'');
declare global{interface Window{briar?:{desktop:boolean;pickFolder:(options?:{title?:string;defaultPath?:string})=>Promise<string|null>;pickFile?:(options:{kind:'gguf'|'runtime';title?:string})=>Promise<string|null>;openExternal?:(url:string)=>Promise<void>;update?:{state:()=>Promise<Update>;check:()=>Promise<Update>;install:()=>Promise<void>;onChange:(cb:(u:Update)=>void)=>()=>void}}}}
const DRAG='text/x-briar-branch';

const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
const fmt=(d:string,full=false)=>dateFormat({day:'2-digit',month:'short',...(full?{year:'numeric',hour:'2-digit',minute:'2-digit'}:{}),timeZone:tz}).format(new Date(d));
const color=(n:number)=>palette[n%palette.length];
const short=(s:string)=>s.slice(0,7);
const initials=(s:string)=>s.split(/\s+/).filter(Boolean).map(w=>w[0]).slice(0,2).join('').toUpperCase()||'?';
const subject=(m:string)=>m.split('\n')[0];
const splitPath=(p:string)=>{const i=p.lastIndexOf('/');return i<0?['',p]:[p.slice(0,i+1),p.slice(i+1)];};
const WIP='WIP';
// Data curta das linhas do grafo: "11 nov., 15:02" no ano corrente, "11 nov. 2024" nos anteriores
// (em inglês "Nov 11, 3:02 PM" e "Nov 11, 2024"; em espanhol "11 nov, 15:02" e "11 nov 2024").
function fmtRow(d:string){
  const date=new Date(d),thisYear=date.getFullYear()===new Date().getFullYear();
  if(getLang()!=='pt')return dateFormat(thisYear?{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',timeZone:tz}:{day:'numeric',month:'short',year:'numeric',timeZone:tz}).format(date);
  const p=Object.fromEntries(dateFormat({day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:tz}).formatToParts(date).map(x=>[x.type,x.value]));
  return thisYear?`${p.day} ${p.month}, ${p.hour}:${p.minute}`:`${p.day} ${p.month} ${p.year}`;
}
// Data relativa (opção nas configurações): "agora", "há 5 min.", "há 3 h", "ontem", "há 2 sem." (no idioma da interface).
const REL:[number,number,Intl.RelativeTimeFormatUnit][]=[[3600,60,'minute'],[86400,3600,'hour'],[604800,86400,'day'],[2629800,604800,'week'],[31557600,2629800,'month'],[Infinity,31557600,'year']];
function fmtRel(d:string){const s=Math.max(0,(Date.now()-Date.parse(d))/1000);if(s<60)return t('agora');const [,size,unit]=REL.find(([max])=>s<max)!;return relativeFormat().format(-Math.floor(s/size),unit);}
// Caminho com a pasta pessoal abreviada: /home/ana/Projetos/x → ~/Projetos/x.
const tilde=(p:string)=>p.replace(/^(\/home\/[^/]+|\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[/\\]|$)/,'~');
function worktreePath(root:string,file:string){
  const windows=/^[A-Za-z]:[\\/]|^\\\\/.test(root);
  const separator=windows?'\\':'/';
  const folder=root.endsWith(separator)?root:root+separator;
  return folder+(windows?file.replaceAll('/','\\'):file);
}
async function copyText(text:string,done:string,notify:(text:string)=>void){
  try{await navigator.clipboard.writeText(text);notify(done);}
  catch{notify(t('Não foi possível copiar.'));}
}
async function explorePath(root:string,action:'root'|'parent'|'reveal',notify:(text:string)=>void,report:(text:string)=>void,path?:string){
  try{
    const result=await api('explorer',{action,path},undefined,root);
    if(result.fallback)notify(t('A pasta disponível foi aberta no explorador.'));
  }catch(e){report((e as Error).message);}
}
const NODE_BG='#0E1013',OFF_GRAPH='#8E8E93';
// Colunas do grafo com largura ajustável (arrastar a divisa do cabeçalho; duplo clique restaura).
// Branch/Tag, Autor, Data e SHA ficam salvas neste computador; a do grafo vale até fechar a aba.
type ColKey='refs'|'g'|'ci'|'au'|'dt'|'sha';
const COL_DEFAULT={refs:180,ci:76,au:150,dt:104,sha:76};
const COL_LIMIT:Record<ColKey,[number,number,1|-1]>={refs:[56,360,1],g:[36,600,1],ci:[52,180,-1],au:[72,340,-1],dt:[64,220,-1],sha:[52,160,-1]};
const COLS_KEY='briar.columns';
function loadCols():Partial<Record<ColKey,number>>{try{const raw=JSON.parse(localStorage.getItem(COLS_KEY)||'{}');const out:Partial<Record<ColKey,number>>={};for(const k of ['refs','ci','au','dt','sha'] as ColKey[]){const v=raw?.[k];const [mn,mx]=COL_LIMIT[k];if(typeof v==='number'&&v>=mn&&v<=mx)out[k]=Math.round(v);}return out;}catch{return {};}}
// Aresta do grafo em linhas retas com cantos arredondados: sai na horizontal até a raia (via),
// desce por ela e, se o pai estiver em outra raia, vira na linha do pai até ele.
function edgePath(x1:number,y1:number,xv:number,x2:number,y2:number,r:number){
  let d=`M${x1} ${y1}`,y=y1;
  if(xv!==x1){const sg=Math.sign(xv-x1),rr=Math.min(r,Math.abs(xv-x1));d+=`H${xv-sg*rr}Q${xv} ${y1} ${xv} ${y1+rr}`;y=y1+rr;}
  if(xv!==x2){const sg=Math.sign(x2-xv),rr=Math.max(0,Math.min(r,Math.abs(x2-xv),y2-y));d+=`V${y2-rr}Q${xv} ${y2} ${xv+sg*rr} ${y2}H${x2}`;}
  else d+=`V${y2}`;
  return d;
}
// Arquivos agrupados por pasta, cada grupo num cartão.
function fileGroups<T extends {path:string}>(list:T[],row:(f:T)=>ReactNode){
  const groups=new Map<string,T[]>();
  for(const f of list){const dir=splitPath(f.path)[0];const g=groups.get(dir);if(g)g.push(f);else groups.set(dir,[f]);}
  return [...groups].map(([dir,items])=><div key={dir} className="dir-group"><div className="dir-head" title={dir||undefined}><Folder size={13}/><span>{dir||t('raiz do repositório')}</span></div><div className="dir-card">{items.map(row)}</div></div>);
}
const numstat=(f:{additions?:number;deletions?:number;binary?:boolean})=>f.binary?<span className="numstat muted">bin</span>:f.additions===undefined?null:<span className="numstat"><b className="plus">+{f.additions}</b><b className="minus">−{f.deletions}</b></span>;

function statusLetter(f:FileState,staged:boolean){
  // title: texto marcado com msg(); traduza com t() ao mostrar.
  if(f.conflicted)return {letter:'!',cls:'st-conflict',title:msg('Em conflito')};
  const c=staged?f.index:f.untracked?'?':f.worktree;
  const map:Record<string,[string,string]>={'?':['st-add',msg('Novo')],A:['st-add',msg('Adicionado')],M:['st-mod',msg('Modificado')],D:['st-del',msg('Removido')],R:['st-ren',msg('Renomeado')],C:['st-ren',msg('Copiado')],T:['st-mod',msg('Tipo alterado')]};
  const [cls,title]=map[c]||['st-mod',c];
  return {letter:c==='?'?'+':c,cls,title};
}

// Rascunho do commit de uma aba que trocou de worktree: volta quando a aba voltar para aquela pasta.
const drafts=new Map<string,{message:string;description:string}>();
type RepoProps={root:string;active:boolean;prefs:Prefs;slot:HTMLElement|null;versionLabel:ReactNode;onHome:()=>void;onActivate:()=>void;onClose:()=>void;onMeta:(root:string,meta:{busy:boolean;changes:number;branch:string|null;conflict:boolean})=>void;onSettings:(section:string)=>void;onOpen:(path:string)=>void;onWorktree:(from:string,path:string)=>void};
function Repo({root,active,prefs,slot,versionLabel,onHome,onActivate,onClose,onMeta,onSettings,onOpen,onWorktree}:RepoProps){
  const call=(route:string,body?:unknown,signal?:AbortSignal)=>api(route,body,signal,root);
  const activeRef=useRef(active);activeRef.current=active;
  const [state,setState]=useState<State|null>(null);
  const [loadError,setLoadError]=useState('');
  const [discardPaths,setDiscardPaths]=useState<string[]>([]);
  const [undo,setUndo]=useState<{stash:string;text:string;kind:'discard'|'drop'|'reset';message?:string;reset?:{branch:string;from:string;to:string}}|{kind:'move';text:string;move:Move}|null>(null);
  const [rebaseOnto,setRebaseOnto]=useState('');
  const [rebasePreview,setRebasePreview]=useState<RebasePreview|null>(null);
  const [rebaseError,setRebaseError]=useState('');
  const [resetTarget,setResetTarget]=useState<{sha:string;label:string}|null>(null);
  const [renameFrom,setRenameFrom]=useState('');
  const [pushForce,setPushForce]=useState(false);
  const [forceBranch,setForceBranch]=useState('');
  const [resetInfo,setResetInfo]=useState<ResetPreview|null>(null);
  const [stashSel,setStashSel]=useState<string|null>(null);
  const [stashFiles,setStashFiles]=useState<{path:string;additions:number;deletions:number;binary?:boolean;untracked?:boolean}[]|null>(null);
  const [stashMsg,setStashMsg]=useState('');
  const [stashUntracked,setStashUntracked]=useState(true);
  const [stashStaged,setStashStaged]=useState(false);
  const [stashTarget,setStashTarget]=useState<Stash|null>(null);
  const [menu,setMenu]=useState<Menu|null>(null);
  const [tagTarget,setTagTarget]=useState<{sha:string;label:string}|null>(null);
  const [tagName,setTagName]=useState('');
  const [tagMessage,setTagMessage]=useState('');
  const [tagPush,setTagPush]=useState(true);
  const [delBranch,setDelBranch]=useState<{branch:string;scope:'local'|'remote'|'both';local?:string;remote?:string}|null>(null);
  const [delForce,setDelForce]=useState(false);
  const [wtConv,setWtConv]=useState<WorktreePreview|null>(null);
  const [wtBranch,setWtBranch]=useState('');
  const [wtRemove,setWtRemove]=useState(true);
  const [delTag,setDelTag]=useState<{name:string;local:boolean;remote:boolean}|null>(null);
  const [selected,setSelected]=useState('');
  const [highlight,setHighlight]=useState('all');
  const [query,setQuery]=useState('');
  const [author,setAuthor]=useState('all');
  const [dialog,setDialog]=useState<Dialog>(null);
  // Pull request / merge request: o pedido do diálogo, o serviço do remoto (para os rótulos), a recusa de
  // push por branch protegida e a proteção do destino do merge.
  const [prRequest,setPrRequest]=useState<PrRequest|null>(null);
  const [openRequests,setOpenRequests]=useState<Map<string,OpenRequest>>(()=>new Map());
  const [requestsTick,setRequestsTick]=useState(0);
  const requestsRefresh=useRef(false);
  const [forge,setForge]=useState<PrForge>(null);
  const [pushBlocked,setPushBlocked]=useState<{branch:string;remote:string;target:string;source:string|null;head:string;ahead:number}|null>(null);
  const [mergeProtected,setMergeProtected]=useState<{remote:string;target:string}|null>(null);
  const [busy,setBusy]=useState('');
  const [autoFetching,setAutoFetching]=useState(false);
  const [error,setError]=useState('');
  const [toast,setToast]=useState('');
  const [zoom,setZoom]=useState(1);
  const [tab,setTab]=useState<'files'|'info'>('files');
  const [message,setMessage]=useState(()=>drafts.get(root)?.message||'');
  const [description,setDescription]=useState(()=>drafts.get(root)?.description||'');
  useEffect(()=>{drafts.delete(root);},[root]);
  const [choice,setChoice]=useState<Choice|null>(null);
  const [diff,setDiff]=useState('');
  const [commitFiles,setCommitFiles]=useState<{files:{path:string;additions:number;deletions:number;binary?:boolean}[];merge:boolean}|null>(null);
  const [target,setTarget]=useState('');
  const [preview,setPreview]=useState<Preview|null>(null);
  // Merge sempre cria commit de merge; fast-forward é uma escolha à parte, só oferecida quando é possível.
  const [mergeMode,setMergeMode]=useState<'merge'|'ff'>('merge');
  const [previewError,setPreviewError]=useState('');
  const [branchName,setBranchName]=useState('');
  const [branchFrom,setBranchFrom]=useState<'head'|'selected'>('head');
  const [branchCheckout,setBranchCheckout]=useState(true);
  const [pullMode,setPullMode]=useState<'ff'|'merge'>('ff');
  const [collapsed,setCollapsed]=useState<Record<string,boolean>>({});
  const [sideFilter,setSideFilter]=useState('');
  const [updated,setUpdated]=useState('');
  const [into,setInto]=useState('');
  const [drag,setDrag]=useState<string|null>(null);
  const [dropOn,setDropOn]=useState<string|null>(null);
  const [dragRow,setDragRow]=useState<string|null>(null);
  const [cw,setCw]=useState<Partial<Record<ColKey,number>>>(loadCols);
  const [colDrag,setColDrag]=useState<ColKey|null>(null);
  // Largura do painel central, para as colunas do grafo caberem sem rolagem horizontal.
  const [avail,setAvail]=useState(0);
  const centerObs=useRef<ResizeObserver|null>(null);
  const centerRef=useCallback((el:HTMLElement|null)=>{centerObs.current?.disconnect();centerObs.current=null;if(!el)return;const ro=new ResizeObserver(([e])=>setAvail(Math.round(e.contentRect.width)));ro.observe(el);centerObs.current=ro;},[]);
  useEffect(()=>{try{const {g:_g,...keep}=cw;localStorage.setItem(COLS_KEY,JSON.stringify(keep));}catch{}},[cw]);
  const autoOpened=useRef(false);
  const search=useRef<HTMLInputElement>(null),scroll=useRef<HTMLDivElement>(null),modal=useRef<HTMLDivElement>(null),busyRef=useRef(false),seq=useRef(0),autoRef=useRef(false),statusRef=useRef<Status|null>(null);

  const h=state?.history,s=state?.status;
  const [actionsOpen,setActionsOpen]=useState(false),[actionsSha,setActionsSha]=useState<string|null>(null),[actionsRun,setActionsRun]=useState<string|null>(null);
  const [actionsNotices,setActionsNotices]=useState<Parameters<typeof ActionsToast>[0]['notice'][]>([]);
  const actionsNotice=actionsNotices[0]||null;
  const dismissActionsNotice=()=>setActionsNotices(notices=>notices.slice(1));
  const actions=useGitHubActions(root,active&&actionsOpen,s?.branch,notice=>setActionsNotices(notices=>[...notices,notice].slice(-20)),active,s?.head??null);
  useEffect(()=>{if(actions.view?.settings.notifications===false)setActionsNotices([]);},[actions.view?.settings.notifications]);
  function openActions(sha:string|null=null,run:string|null=null){setActionsSha(sha);setActionsRun(run);setActionsOpen(true);setRadarOpen(false);setSmartOpen(false);}
  const radar=useConflictRadar(root,active,s?.branches,s?.branch);
  const [radarOpen,setRadarOpen]=useState(false),[radarSelection,setRadarSelection]=useState<string|null>(null);
  function openRadar(id:string|null=null){setActionsOpen(false);setSmartOpen(false);setRadarSelection(id);setRadarOpen(true);}
  // Comandos salvos (npm run dev…): runAfter é o play que abriu o diálogo de comandos (nome da branch, ou a pasta
  // da worktree), feito ao salvar; playNext, o comando a rodar quando o checkout em andamento terminar.
  const runner=useRunner(root,active);
  const [runOpen,setRunOpen]=useState(false),[runSelected,setRunSelected]=useState<number|null>(null);
  const [runAfter,setRunAfter]=useState<{branch?:string;path?:string}|null>(null);
  const playNext=useRef<string|null>(null);
  // Smart Commit: a análise fica guardada por aba; o painel ocupa o lugar do grafo, como o radar.
  const smart=useSmartCommit(root);
  const [smartOpen,setSmartOpen]=useState(false);
  // Commits criados sem falha: o modal fecha sozinho e fica um aviso no canto; clicar nele abre o resultado.
  const [smartDone,setSmartDone]=useState<ExecResult|null>(null);
  const [smartDoneOpen,setSmartDoneOpen]=useState(false);
  const [smartDoneHover,setSmartDoneHover]=useState(false);
  useEffect(()=>{if(!smartDone||smartDoneOpen||smartDoneHover)return;const timer=setTimeout(()=>setSmartDone(null),15000);return()=>clearTimeout(timer);},[smartDone,smartDoneOpen,smartDoneHover]);
  useEffect(()=>{if(!smartDoneOpen)return;const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();setSmartDoneOpen(false);}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[smartDoneOpen]);
  function smartFinished(r:ExecResult){setSmartOpen(false);smart.discard();setSmartDoneHover(false);setSmartDoneOpen(false);setSmartDone(r);}
  // Botão ao lado da mensagem: um commit sugerido preenche resumo e descrição; vários abrem o plano num modal.
  // Com algo no próximo commit, analisa só isso; sem nada, analisa tudo e marca os arquivos do commit sugerido.
  async function smartSuggest(){
    if(smart.progress){smart.cancel();return;}
    const scope=staged.length?'staged':'all';
    const r=await smart.analyze({scope});
    if(!r)return;
    const groups=r.plan?.groups||[];
    if(r.empty||!groups.length){setToast(t('Nada para sugerir nestas alterações.'));return;}
    if(groups.length>1){setSmartOpen(true);return;}
    const g=groups[0];
    setMessage(g.subject);setDescription(g.body||'');
    smart.discard();
    if(scope==='staged'){setToast(t('Mensagem sugerida pelo Smart Commit.'));return;}
    const inGroup=new Set(g.units.map(id=>r.units.find(u=>u.id===id)?.path).filter(Boolean));
    const paths=wipFiles.filter(f=>inGroup.has(f.path)).map(f=>f.path);
    if(paths.length)await action('stage',{paths},t('Mensagem sugerida e arquivos no próximo commit.'));
    else setToast(t('Mensagem sugerida pelo Smart Commit.'));
  }
  useEffect(()=>{if(smart.error&&!smartOpen){setError(smart.error);smart.setError('');}},[smart.error,smartOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasWip=!!s&&(s.files.length>0||!!s.merging);
  const graphCommits=useMemo<Commit[]>(()=>{
    const list=h?.commits||[];
    if(!hasWip||!s?.head||!list.some(c=>c.sha===s.head))return list;
    return [{sha:WIP,parents:[s.head],message:'// WIP',author:'',date:'9999-12-31T00:00:00Z'},...list];
  },[h,hasWip,s?.head]);
  const layout=useMemo(()=>layoutGraph(graphCommits,hasWip?WIP:s?.head),[graphCommits,hasWip,s?.head]);
  const rows=layout.rows;
  const realCommits=useMemo(()=>rows.filter(c=>c.sha!==WIP),[rows]);
  const current=selected===WIP&&hasWip?null:rows.find(c=>c.sha===selected&&c.sha!==WIP)||null;
  const showWip=hasWip&&(selected===WIP||!current);
  // "Analisar automaticamente" (IA local): com o WIP à vista, prepara a sugestão do Smart Commit em segundo plano.
  const wipSig=s?`${s.head}|${s.files.map(f=>`${f.path}:${f.staged?1:0}${f.unstaged?1:0}:${f.additions??''}:${f.deletions??''}`).join('|')}`:'';
  useEffect(()=>{
    if(!active||!showWip||!s?.files.length||s.merging||smartOpen||smart.progress)return;
    const timer=setTimeout(()=>{api('local-ai/settings').then((o:{autoSuggest:boolean})=>{if(o.autoSuggest)void smart.analyze();}).catch(()=>{});},1500);
    return()=>clearTimeout(timer);
  },[wipSig,active,showWip]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownCommit=showWip?null:current||realCommits.find(c=>c.sha===s?.head)||realCommits[0]||null;
  const authors=useMemo(()=>[...new Set(realCommits.map(c=>c.author))],[realCommits]);
  // Foto do autor (opção "Foto" nas configurações); sem foto, as iniciais.
  const emailKey=useMemo(()=>[...new Set(realCommits.map(c=>c.email||''))].sort().join('\n'),[realCommits]);
  const photos=useAvatars(prefs.avatars==='photo',()=>call('avatars'),emailKey);
  const avatarOf=(c:Commit)=>c.email?photos.get(c.email):undefined;
  const photoOf=(c:Commit)=>avatarOf(c)?.img;
  const clipId='avatar-'+useId().replace(/[^\w-]/g,'');
  const allBranches=s?.branches||[];
  const localBranches=allBranches.filter(b=>!b.remote);
  const remoteBranches=allBranches.filter(b=>b.remote);
  const remoteOf=(name:string)=>[...(s?.remotes||[])].sort((a,b)=>b.length-a.length).find(r=>name.startsWith(r+'/'))||name.split('/')[0];
  // Worktrees: as outras pastas de trabalho deste repositório. A desta aba não ganha marca (é o próprio HEAD).
  const worktrees=s?.worktrees||[];
  const otherWorktrees=worktrees.filter(w=>!w.current);
  // Checkout na mesma aba: enquanto a aba está numa worktree ligada, a moldura laranja e a faixa avisam.
  const inWorktree=prefs.worktreeCheckout==='same'?worktrees.find(w=>w.current&&!w.main):undefined;
  const mainWorktree=otherWorktrees.find(w=>w.main&&!w.prunable);
  const goneWorktrees=otherWorktrees.filter(w=>w.prunable&&!w.locked);
  const worktreeOf=(branch?:string|null)=>branch?otherWorktrees.find(w=>w.branch===branch):undefined;
  const worktreeName=(w:Worktree)=>w.path.split(/[\\/]/).filter(Boolean).pop()||w.path;
  const worktreeTitle=(w:Worktree)=>[`Worktree${w.main?' '+t('(principal)'):''}: ${w.path}`,w.branch?t('na branch {branch}',{branch:w.branch}):w.head?t('HEAD destacado em {sha}',{sha:w.head.slice(0,7)}):null,w.prunable&&t('A pasta não existe mais.'),w.locked&&t('Trancada (git worktree lock).')].filter(Boolean).join('\n');

  // Commits alcançáveis a partir do HEAD (ou do WIP): os outros aparecem esmaecidos no grafo.
  const reach=useMemo(()=>{const start=hasWip?WIP:s?.head;return start?ancestors(start,rows):new Set<string>();},[rows,hasWip,s?.head]);
  const highlightIds=useMemo(()=>highlight==='all'?null:ancestors(allBranches.find(b=>b.name===highlight)?.sha||'',realCommits),[highlight,allBranches,realCommits]);
  const matches=useMemo(()=>new Set(rows.filter(c=>c.sha===WIP||((!highlightIds||highlightIds.has(c.sha))&&(author==='all'||c.author===author)&&`${c.message} ${c.sha} ${c.author}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))).map(c=>c.sha)),[rows,highlightIds,author,query]);
  const filtering=highlight!=='all'||query!==''||author!=='all';

  const labels=useMemo(()=>{
    const map=new Map<string,Label[]>();
    const push=(l:Label)=>{if(!layout.cols.has(l.sha))return;const list=map.get(l.sha)||[];list.push(l);map.set(l.sha,list);};
    const used=new Set<string>();
    for(const b of localBranches){
      const twin=remoteBranches.find(r=>r.sha===b.sha&&r.name.slice(remoteOf(r.name).length+1)===b.name);
      if(twin)used.add(twin.name);
      push({key:'l:'+b.name,text:b.name,local:b.name,remote:twin?.name,worktree:worktreeOf(b.name),current:b.name===s?.branch,sha:b.sha});
    }
    // HEAD destacado de outra worktree: rótulo próprio, com o nome da pasta.
    for(const w of otherWorktrees)if(!w.branch&&w.head)push({key:'w:'+w.path,text:worktreeName(w),worktree:w,current:false,sha:w.head});
    for(const r of remoteBranches)if(!used.has(r.name))push({key:'r:'+r.name,text:r.name,remote:r.name,current:false,sha:r.sha});
    for(const t of s?.tags||[])push({key:'t:'+t.name,text:t.name,tag:true,current:false,sha:t.sha});
    for(const list of map.values())list.sort((a,b)=>Number(b.current)-Number(a.current)||Number(!!a.tag)-Number(!!b.tag)||Number(!a.local)-Number(!b.local));
    return map;
  },[s,layout]);

  // Grafo: o zoom muda a altura das linhas e o espaço entre as raias. As raias guardam sempre o
  // mesmo espaço; as que não cabem na coluna se recolhem numa faixa fina na borda direita.
  // Com muitas raias, a largura padrão mostra umas 11 abertas e recolhe o resto.
  const rowH=Math.round(38*zoom),laneBase=24*zoom,x0Base=20*zoom;
  const ar=Math.max(7,Math.min(13,10*zoom)),cr=Math.min(9*zoom,rowH/2);
  const graphAuto=Math.round(Math.max(48,2*x0Base+Math.min(10,Math.max(0,layout.width-1))*laneBase));
  const col:Record<ColKey,number>={...COL_DEFAULT,...cw,g:cw.g??graphAuto};
  // Colunas opcionais escolhidas nas configurações (Grafo e Mensagem ficam sempre).
  // Painel estreito: a coluna SHA sai, o autor encolhe, as raias do grafo recolhem e, por fim,
  // a coluna de branch/tag estreita (só as que o usuário não ajustou), para a mensagem caber.
  // O hash continua no painel do commit.
  const MSG_MIN=180,room=avail?avail-27:Infinity;
  const show={refs:prefs.columns.refs,ci:prefs.columns.actions&&actions.view?.hasWorkflows===true&&hasGraphActions(actions.view.runs,actions.view.repository,graphCommits.map(commit=>commit.sha),actions.view.watches),au:prefs.columns.author,dt:prefs.columns.date,sha:prefs.columns.sha};
  const eff={...col};
  const spare=()=>room-((show.refs?eff.refs:0)+eff.g+(show.ci?eff.ci:0)+(show.au?eff.au:0)+(show.dt?eff.dt:0)+(show.sha?eff.sha:0))-MSG_MIN;
  if(spare()<0&&cw.sha===undefined)show.sha=false;
  if(spare()<0&&show.ci&&cw.ci===undefined)eff.ci=52;
  if(spare()<0&&show.au&&cw.au===undefined)eff.au=120;
  if(spare()<0&&cw.g===undefined)eff.g=Math.max(Math.min(graphAuto,Math.round(2*x0Base+4*laneBase)),eff.g+spare());
  if(spare()<0&&show.refs&&cw.refs===undefined)eff.refs=Math.max(130,eff.refs+spare());
  const graphW=eff.g,refW=show.refs?eff.refs:0;
  const geo=laneGeometry(layout.width,graphW,{left:x0Base,lane:laneBase,packed:5*zoom,gap:ar+6,edge:6*zoom});
  const gx=(c:number)=>geo.xs[c]??x0Base,gy=(row:number)=>row*rowH+rowH/2,packed=(c:number)=>c>=geo.open;
  // Nó e traço das raias recolhidas: ponto pequeno e linha fina, que cabem no espaço estreito.
  const dotR=Math.max(1.5,Math.min(2.75*zoom,geo.step/2+.5)),thin=Math.max(1,Math.min(1.6,geo.step*.45));
  const gridCols=[show.refs&&`${refW}px`,`${graphW}px`,`minmax(${MSG_MIN-60}px,1fr)`,show.ci&&`${eff.ci}px`,show.au&&`${eff.au}px`,show.dt&&`${eff.dt}px`,show.sha&&`${eff.sha}px`].filter(Boolean).join(' ');
  function startResize(e:React.MouseEvent,k:ColKey){
    e.preventDefault();e.stopPropagation();
    const [mn,mx,dir]=COL_LIMIT[k],startX=e.clientX,startW=eff[k];
    const move=(ev:MouseEvent)=>{const w=Math.round(Math.min(mx,Math.max(mn,startW+dir*(ev.clientX-startX))));setCw(c=>({...c,[k]:w}));};
    const up=()=>{window.removeEventListener('mousemove',move);window.removeEventListener('mouseup',up);document.body.classList.remove('col-resizing');setColDrag(null);};
    document.body.classList.add('col-resizing');setColDrag(k);
    window.addEventListener('mousemove',move);window.addEventListener('mouseup',up);
  }
  const grip=(k:ColKey,side:'left'|'right')=><span className={`col-grip ${side} ${colDrag===k?'on':''}`} title={t('Arraste para redimensionar · duplo clique restaura')} onMouseDown={e=>startResize(e,k)} onDoubleClick={()=>setCw(({[k]:_,...rest})=>rest)}/>;
  const staged=s?.files.filter(f=>f.staged&&!f.conflicted)||[];
  const unstaged=s?.files.filter(f=>f.unstaged&&!f.conflicted)||[];
  const conflicts=s?.files.filter(f=>f.conflicted)||[];

  async function refresh(showError=true){const id=++seq.current;try{const next=await call('state');if(id===seq.current){setState(next);setLoadError('');setUpdated(new Date().toISOString());}}catch(e){if(!state)setLoadError((e as Error).message);else if(showError)setError((e as Error).message);}}
  statusRef.current=s||null;
  // Fetch automático e silencioso da aba visível, no intervalo das configurações (padrão 3 min; 0 desliga):
  // com a janela aberta, a cada intervalo; ao abrir/trocar de aba e quando a janela volta ao foco, se o
  // último fetch tem mais de um terço do intervalo (1 min no padrão). O servidor segura o ritmo e, se
  // falhar (sem rede/credencial), espera 5 min antes de tentar de novo.
  async function autoFetch(minAge:number){
    const st=statusRef.current;
    if(autoRef.current||busyRef.current||!activeRef.current||document.hidden||(st&&!st.remotes.length))return;
    if(st?.lastFetch&&Date.now()-Date.parse(st.lastFetch)<minAge)return;
    autoRef.current=true;const spin=setTimeout(()=>setAutoFetching(true),300);
    try{const r=await call('auto-fetch',{minAge});const o=r?.output||{};if((o.fetched||o.error)&&!busyRef.current)await refresh(false);}
    catch{}finally{clearTimeout(spin);autoRef.current=false;setAutoFetching(false);}
  }
  // Só a aba visível consulta o Git a cada 15 s; as outras se atualizam ao voltar a ficar visíveis.
  useEffect(()=>{if(!active)void refresh(false);},[]);
  useEffect(()=>{if(!active)return;const every=prefs.autoFetch*60000,soon=Math.max(60000,every/3);
    void refresh(false).then(()=>{if(every)void autoFetch(soon);});
    const focus=()=>{if(document.hidden||busyRef.current)return;void refresh(false);if(every)void autoFetch(soon);};
    const tick=()=>{if(document.hidden||busyRef.current)return;void refresh(false);if(every)void autoFetch(every);};
    window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);const interval=setInterval(tick,15000);
    return()=>{window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus);clearInterval(interval);};},[active,prefs.autoFetch]);
  useEffect(()=>{onMeta(root,{busy:!!busy,changes:state?.status?.files.length||0,branch:state?.status?.branch||null,conflict:!!state?.status?.merging});},[busy,state]);
  useEffect(()=>{if(undo){const t=setTimeout(()=>setUndo(null),15000);return()=>clearTimeout(t);}},[undo]);
  useEffect(()=>{if(toast){const t=setTimeout(()=>setToast(''),5000);return()=>clearTimeout(t);}},[toast]);
  useEffect(()=>{if(!shownCommit)return;setCommitFiles(null);const c=new AbortController();call('commit-files',{sha:shownCommit.sha},c.signal).then(setCommitFiles).catch(e=>{if(e.name!=='AbortError')setCommitFiles(null);});return()=>c.abort();},[shownCommit?.sha,s?.root]);
  const stashShown=stashSel?s?.stashes.find(x=>x.sha===stashSel)||null:null;
  useEffect(()=>{if(!stashShown){setStashFiles(null);return;}setStashFiles(null);const c=new AbortController();call('stash-files',{sha:stashShown.sha},c.signal).then(r=>setStashFiles(r.files)).catch(e=>{if(e.name!=='AbortError')setStashFiles([]);});return()=>c.abort();},[stashShown?.sha]);
  useEffect(()=>{if(!choice||choice.conflicted){setDiff('');return;}setDiff(t('Carregando diferenças…'));const c=new AbortController();call('diff',{path:choice.path,staged:choice.staged,sha:choice.sha,stash:choice.stash},c.signal).then(r=>setDiff(r.diff)).catch(e=>{if(e.name!=='AbortError')setDiff(e.message);});return()=>c.abort();},[choice,s?.indexFingerprint]);
  useEffect(()=>{if(choice&&!choice.sha&&s&&!s.files.some(f=>f.path===choice.path))setChoice(null);},[s?.files]);
  // Operação parada: a mensagem já vem preenchida (no cherry-pick, revert e rebase, com a descrição do commit original).
  useEffect(()=>{if(s?.merging&&!message){setMessage(subject(s.merging.message));if(s.merging.kind&&s.merging.kind!=='merge'&&!description)setDescription(s.merging.message.split('\n').slice(1).join('\n').trim());}},[s?.merging?.message]);
  useEffect(()=>{if(dialog!=='rebase'||!rebaseOnto){setRebasePreview(null);setRebaseError('');return;}setRebasePreview(null);setRebaseError('');const c=new AbortController();call('rebase-preview',{onto:rebaseOnto},c.signal).then(setRebasePreview).catch(e=>{if(e.name!=='AbortError')setRebaseError(e.message);});return()=>c.abort();},[dialog,rebaseOnto,s?.head,s?.branches.find(b=>b.name===rebaseOnto)?.sha]);
  useEffect(()=>{setMergeMode('merge');},[dialog,target,into]);
  useEffect(()=>{if(dialog!=='merge'||!target){setPreview(null);setPreviewError('');return;}setPreview(null);setPreviewError('');const c=new AbortController();call('merge-preview',{branch:target,into:into||undefined},c.signal).then(setPreview).catch(e=>{if(e.name!=='AbortError')setPreviewError(e.message);});return()=>c.abort();},[dialog,target,into,s?.head,s?.branches.find(b=>b.name===target)?.sha,s?.branches.find(b=>b.name===into)?.sha]);
  // Merge com conflito: abre o primeiro arquivo em conflito ao entrar (inclusive ao reabrir o app).
  useEffect(()=>{const list=s?.files.filter(f=>f.conflicted)||[];if(!s?.merging){autoOpened.current=false;return;}if(list.length&&!autoOpened.current){autoOpened.current=true;setSelected(WIP);setChoice({path:list[0].path,staged:false,conflicted:true});}},[s?.merging,s?.files]);

  function select(id:string,ensure=false){setSelected(id);setStashSel(null);setChoice(null);if(ensure)requestAnimationFrame(()=>scroll.current?.querySelector(`[data-sha="${id}"]`)?.scrollIntoView({block:'nearest',behavior:'smooth'}));}
  function reset(){setHighlight('all');setQuery('');setAuthor('all');}
  function jump(delta:number){const list=rows.filter(c=>matches.has(c.sha));const cur=showWip?WIP:shownCommit?.sha;const i=list.findIndex(c=>c.sha===cur);const next=list[Math.max(0,Math.min(list.length-1,i+delta))];if(next)select(next.sha,true);}
  useEffect(()=>{function key(e:KeyboardEvent){if(menu||!activeRef.current||dialog||radarOpen||smartOpen||(e.target as HTMLElement).closest('input,textarea,select'))return;if(e.key==='/'){e.preventDefault();search.current?.focus();}if(e.key==='Escape'&&choice)setChoice(null);if(e.key==='ArrowDown'){e.preventDefault();jump(1);}if(e.key==='ArrowUp'){e.preventDefault();jump(-1);}}window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);});
  useEffect(()=>{if(!dialog)return;const prev=document.activeElement as HTMLElement;const controls=()=>[...(modal.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input,textarea,select')||[])];(modal.current?.querySelector<HTMLElement>('[data-autofocus]')||controls()[1]||controls()[0])?.focus();const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busyRef.current)setDialog(null);if(e.key==='Tab'){const list=controls(),first=list[0],last=list[list.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};window.addEventListener('keydown',key);return()=>{window.removeEventListener('keydown',key);prev?.focus?.();};},[dialog]);

  async function action(name:string,body:unknown={},success=t('Operação concluída.')):Promise<any>{
    if(busyRef.current)return null;busyRef.current=true;setBusy(name);setError('');
    try{const r=await call(name,body);await refresh();setToast(r?.output?.message||success);return r;}
    catch(e){setError((e as Error).message);const d=(e as Error&{details?:{code?:string}}).details;if(name==='push'&&d?.code==='protected-branch')setPushBlocked(d as NonNullable<typeof pushBlocked>);await refresh(false);return null;}
    finally{busyRef.current=false;setBusy('');}
  }
  // WIP automático (checkout e merge com alterações): o que foi guardado e o que voltou, para somar ao aviso.
  // branch: a branch cujo WIP guardado pode ter voltado (a de destino do checkout ou do merge).
  function wipNote(out:any,branch:string){
    const notes:string[]=[];
    if(out?.stashed)notes.push(t('O WIP de {branch} ficou guardado no stash e volta quando você fizer checkout dela.',{branch:out.stashed.branch||'HEAD'}));
    if(out?.waiting)notes.push(t('O WIP ficou guardado no stash e volta quando o merge for concluído ou abortado.'));
    const back=out?.restored;
    if(back&&!back.kept)notes.push(t('O WIP guardado de {branch} voltou.',{branch}));
    else if(back?.conflicts?.length)notes.push(t('O WIP guardado de {branch} voltou com conflito: ele continua no stash.',{branch}));
    else if(back)notes.push(t('O WIP guardado de {branch} não voltou sozinho: ele continua no stash.',{branch}));
    return notes.join(' ');
  }
  const withNote=(text:string,note:string)=>note?`${text} ${note}`:text;
  async function switchTo(name:string,ok:string){
    const r=await action('switch',{branch:name,autoStash:true},ok);if(!r)return null;
    afterMerge(r,withNote(r.output?.message||ok,wipNote(r.output,r.output?.branch||name)));return r;
  }
  async function abortOp(){const r=await action('merge-abort',{},t('Merge abortado. Branch restaurada.'));if(r)afterMerge(r,withNote(r.output?.message||t('Merge abortado. Branch restaurada.'),wipNote(r.output,s?.branch||'HEAD')));}
  function afterMerge(r:any,ok:string){
    const list:string[]=r?.output?.conflicts||[];
    if(list.length){setRadarOpen(false);setSmartOpen(false);setToast('');setStashSel(null);setError(list.length===1?t('Conflitos em {n} arquivo. Resolva no painel à direita.',{n:list.length}):t('Conflitos em {n} arquivos. Resolva no painel à direita.',{n:list.length}));setSelected(WIP);setChoice({path:list[0],staged:false,conflicted:true});}
    else setToast(ok);
  }
  async function commit(){if(!s)return;const text=message.trim()+(description.trim()?'\n\n'+description.trim():'');const kind=s.merging?.kind||'merge';
    const done=!s.merging?t('Commit criado.'):kind==='cherry-pick'?t('Cherry-pick concluído.'):kind==='revert'?t('Revert concluído.'):kind==='rebase'?t('Rebase concluído.'):t('Merge concluído.');
    const r=await action('commit',{message:text,expectedHead:s.head,expectedIndex:s.indexFingerprint},done);
    if(r){setMessage('');setDescription('');setChoice(null);setSelected('');const note=wipNote(r.output,s.branch||'HEAD');if(r.output?.conflicts?.length||note)afterMerge(r,withNote(done,note));}}
  const copy=(text:string,done=t('Hash copiado.'))=>copyText(text,done,setToast);
  function openMerge(name='',dest=''){const d=dest&&dest!==s?.branch?dest:'';setInto(d);setTarget(name||allBranches.find(b=>b.name!==(d||s?.branch))?.name||'');setDialog('merge');}
  // Checkout direto, sem diálogo: o servidor troca para a local quando ela já existe. Exceção: remota
  // (origin/x) cuja local x tem commits que não estão lá. Aí pergunta se é para voltar x para a origem.
  // play: comando a rodar depois do checkout (o botão de play de uma branch).
  async function openSwitch(name:string,play?:string){if(!name||name===s?.branch||busyRef.current)return;playNext.current=play||null;
    // Branch aberta em outra worktree (ou a remota dela): o Git não deixa abri-la aqui também, então o checkout é ir até lá.
    const held=worktreeOf(allBranches.find(b=>b.name===name)?.remote?name.slice(remoteOf(name).length+1):name);if(held){void checkoutWorktree(held);return;}
    if(allBranches.find(b=>b.name===name)?.remote){const p:ResetPreview|null=await call('reset-preview',{to:name}).catch(()=>null);if(p?.branch&&p.ahead>0){openResetRemote(p);return;}}
    const r=await switchTo(name,t('Agora em {branch}.',{branch:name}));if(r){setSelected('');reset();afterCheckout(r);}}
  function openResetRemote(p:ResetPreview){setResetInfo(p);setDialog('reset-remote');}
  async function openResetFor(remote:string){playNext.current=null;const p:ResetPreview|null=await call('reset-preview',{to:remote}).catch(e=>{setError((e as Error).message);return null;});if(p?.branch)openResetRemote(p);}
  async function runResetRemote(){if(!resetInfo?.branch)return;const p=resetInfo,moved=p.branch!==s?.branch;const r=await action('reset-to-remote',{branch:p.branch,to:p.to,expected:p.sha},t('{branch} voltou para {to}.',{branch:p.branch!,to:p.to}));if(r){setDialog(null);setSelected('');reset();if(r.output?.reset&&p.ahead>0){setToast('');setUndo({stash:'',text:r.output.message,kind:'reset',reset:r.output.reset});}afterCheckout(r,moved);}}
  async function checkoutOnly(){if(!resetInfo?.branch)return;const p=resetInfo;setDialog(null);const r=await switchTo(p.to,t('Agora em {branch}.',{branch:p.branch!}));if(r){setSelected('');reset();afterCheckout(r);}}
  function dropMerge(source:string,dest:string){if(source===dest)return;if(s?.merging){setError(t('Já existe um merge em andamento. Resolva os conflitos ou aborte antes.'));return;}openMerge(source,dest);}
  // Soltar uma branch sobre outra abre um menu com o que dá para fazer entre as duas, no lugar onde ela caiu:
  // fast-forward (só quando o destino está atrás, na mesma linha), merge, rebase da origem sobre o destino e PR/MR.
  function dropMenu(e:React.DragEvent,source:string,dest:string){
    if(!s||source===dest)return;
    const src=allBranches.find(b=>b.name===source),dst=allBranches.find(b=>b.name===dest);if(!src||!dst)return;
    const from=refTag(src.name,src.sha),to=refTag(dst.name,dst.sha),items:MenuItem[]=[];
    const stopped=s.merging?t('Conclua ou aborte o {kind} em andamento primeiro.',{kind:s.merging.kind||'merge'}):'';
    const srcUp=ancestors(src.sha,realCommits),dstUp=ancestors(dst.sha,realCommits);
    const contained=src.sha===dst.sha||dstUp.has(src.sha),has=contained?t('{into} já contém {branch}.',{into:dst.name,branch:src.name}):'';
    // Fast-forward: o destino (local) só anda para a frente até a origem, sem commit de merge e sem checkout.
    if(!dst.remote&&!contained&&srcUp.has(dst.sha))
      items.push({label:tx('Fast-forward de {branch} até {target}',{branch:to,target:from}),icon:<FastForward size={13}/>,hint:(()=>{const n=[...srcUp].filter(x=>!dstUp.has(x)).length;return n?`+${n}`:undefined;})(),disabled:!!busy||(dst.name===s.branch&&!!stopped),title:stopped||t('{into} avança até {branch}, sem commit de merge.',{into:dst.name,branch:src.name}),run:()=>action('fast-forward',{branch:dst.name,to:src.name},t('{into} avançou até {branch} (fast-forward).',{into:dst.name,branch:src.name}))});
    items.push({label:tx('Merge de {branch} em {into}',{branch:from,into:to}),icon:<GitMerge size={13}/>,disabled:!!busy||!!stopped||!!has,title:stopped||has||undefined,run:()=>openMerge(src.name,dst.name)});
    // Rebase: só de branch local. Se ela não é a atual, o GitBriar faz o checkout antes de abrir a confirmação.
    if(!src.remote){
      const why=blockedWhy(),nothing=srcUp.has(dst.sha)?t('{branch} já contém {onto}: não há nada para reaplicar.',{branch:src.name,onto:dst.name}):'',current=src.name===s.branch;
      items.push({label:tx('Rebase de {branch} sobre {onto}',{branch:from,onto:to}),icon:<GitPullRequestArrow size={13}/>,disabled:!!busy||!!why||!!nothing,
        title:nothing||why||(current?t('Reaplica os commits de {branch} em cima de {onto}, deixando o histórico em linha reta.',{branch:src.name,onto:dst.name}):t('Faz checkout de {branch} e reaplica os commits dela em cima de {onto}.',{branch:src.name,onto:dst.name})),
        run:async()=>{if(!current&&!await switchTo(src.name,t('Agora em {branch}.',{branch:src.name})))return;openRebase(dst.name);}});
    }
    // PR/MR da origem para o destino, com o diálogo de sempre (o destino precisa existir no remoto).
    if(s.remotes.length){
      const target=dst.remote?dst.name.slice(remoteOf(dst.name).length+1):dst.upstream?dst.upstream.slice(remoteOf(dst.upstream).length+1):dst.name;
      const online=remoteBranches.some(x=>x.name.slice(remoteOf(x.name).length+1)===target);
      const own=src.remote?src.name.slice(remoteOf(src.name).length+1):src.upstream?src.upstream.slice(remoteOf(src.upstream).length+1):src.name;
      // A remota sobre a local que a acompanha (ou o contrário) é a mesma branch no serviço: não há PR/MR a abrir.
      if(own!==target)items.push('sep',{label:prLabel(),icon:<GitPullRequestCreate size={13}/>,hint:`→ ${target}`,disabled:!!busy||!online,title:online?undefined:t('{branch} ainda não existe no remoto: faça push dela antes.',{branch:dst.name}),run:()=>openPullRequest({source:src.name,target})});
    }
    openMenu(e,t('Soltar {branch} em {into}',{branch:src.name,into:dst.name}),items);
  }
  const dnd=(name:string,canDrag=true)=>({draggable:canDrag,
    onDragStart:(e:React.DragEvent)=>{e.stopPropagation();e.dataTransfer.setData(DRAG,name);e.dataTransfer.effectAllowed='move';setTimeout(()=>setDrag(name),0);}, // mexer na tela dentro do dragstart pode cancelar o arrastar no Chromium
    onDragEnd:()=>{setDrag(null);setDropOn(null);setDragRow(null);},
    onDragOver:(e:React.DragEvent)=>{if(!e.dataTransfer.types.includes(DRAG)||drag===name)return;e.preventDefault();e.dataTransfer.dropEffect='move';if(dropOn!==name)setDropOn(name);},
    onDragLeave:(e:React.DragEvent)=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropOn(d=>d===name?null:d);},
    onDrop:(e:React.DragEvent)=>{e.preventDefault();e.stopPropagation();const src=e.dataTransfer.getData(DRAG)||drag;setDrag(null);setDropOn(null);setDragRow(null);if(src&&src!==name)dropMenu(e,src,name);}});
  useEffect(()=>{if(!drag)return;const end=()=>{setDrag(null);setDropOn(null);setDragRow(null);};document.addEventListener('dragend',end);document.addEventListener('drop',end);return()=>{document.removeEventListener('dragend',end);document.removeEventListener('drop',end);};},[drag]);
  function openBranch(fromSelected=false){setBranchName('');setBranchFrom(fromSelected?'selected':'head');setBranchCheckout(true);setDialog('branch');}
  function openPull(){setPullMode(s&&s.ahead>0&&s.behind>0?'merge':'ff');setDialog('pull');}
  async function runMerge(){const dest=preview?.into||into||s?.branch||'';const r=await action('merge',{branch:target,into:into||undefined,mode:mergeMode==='ff'&&preview?.fastForward?'ff':'merge',autoStash:true},t('{branch} integrada em {into}.',{branch:target,into:dest}));if(r){setDialog(null);afterMerge(r,withNote(r.output?.message||(r.output?.fastForward?t('{into} avançou até {branch} (fast-forward).',{branch:target,into:dest}):t('{branch} integrada em {into}.',{branch:target,into:dest}))+(preview?.intoRemote?' '+t('Faça Push para publicar.'):''),wipNote(r.output,dest)));if(r.output?.waiting&&r.output?.conflicts?.length)setToast(wipNote(r.output,dest));}}
  async function runPull(){const r=await action('pull',{mode:pullMode,autoStash:true},t('Branch atualizada.'));if(r){setDialog(null);const note=wipNote(r.output,s?.branch||'HEAD');afterMerge(r,withNote(t('Branch atualizada.'),note));if(r.output?.waiting&&r.output?.conflicts?.length)setToast(note);}}
  // Push forçado só quando a branch e o remoto divergiram (depois de um rebase ou reset de commits já publicados).
  const diverged=!!s?.upstream&&!!s.ahead&&!!s.behind;
  useEffect(()=>{if(dialog==='push')setPushForce(false);},[dialog]);
  async function runPush(){const force=pushForce&&diverged;if(await action('push',{force},force?t('Push forçado concluído.'):t('Push concluído.'))){actions.reload();setDialog(null);}}
  async function runForceBranch(){if(await action('push-branch',{branch:forceBranch,force:true},t('Push forçado concluído.'))){actions.reload();setDialog(null);}}
  // Publicou mas o push falhou (ou ligaram um remoto por fora): segue no diálogo de Push comum, com o erro.
  useEffect(()=>{if(dialog==='publish'&&s?.remotes.length)setDialog('push');},[dialog,s?.remotes.length]);
  // Sem remoto, o Push abre a publicação no GitHub ou no GitLab: cria o projeto, liga como origin e envia a branch.
  async function runPublish(input:PublishInput){if(await action('publish/'+input.service,input,input.service==='gitlab'?t('Publicado no GitLab.'):t('Publicado no GitHub.'))){actions.reload();setDialog(null);}}
  // Pull request (GitHub) ou merge request (GitLab) da branch, com tudo o que ela tem e o destino não.
  function openPullRequest(req:PrRequest){setError('');setPrRequest(req);setDialog('pull-request');}
  const prLabel=(gitlab=forge==='gitlab')=>gitlab?t('Abrir merge request…'):t('Abrir pull request…');
  async function runPullRequest(body:unknown){const r=await action('pull-request',body,t('Pedido aberto.'));if(r){requestsRefresh.current=true;setRequestsTick(x=>x+1);}return r;}
  // PRs/MRs abertos, para marcar as branches. Pede de novo ao mudar as branches remotas, ao voltar para a
  // janela e a cada 3 minutos com a aba aberta (o servidor guarda a resposta por 60 s).
  const remoteNames=remoteBranches.map(b=>b.name).join(' ');
  useEffect(()=>{
    if(!s?.remotes.length){setOpenRequests(new Map());return;}
    const c=new AbortController(),fresh=requestsRefresh.current;requestsRefresh.current=false;
    call('pull-request/open'+(fresh?'?refresh=1':''),undefined,c.signal).then((r:{requests:OpenRequest[]})=>setOpenRequests(new Map(r.requests.map(x=>[x.ref,x])))).catch(()=>{});
    return()=>c.abort();
  },[root,s?.remotes.join(' '),remoteNames,requestsTick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{if(!active)return;const tick=()=>setRequestsTick(x=>x+1);const id=window.setInterval(tick,180000);window.addEventListener('focus',tick);return()=>{window.clearInterval(id);window.removeEventListener('focus',tick);};},[active]);
  // PR/MR de uma branch: a remota pelo nome; a local pelo upstream ou, sem upstream, pelo mesmo nome num remoto.
  const requestFor=(b:{name:string;remote:boolean;upstream?:string|null}|undefined):OpenRequest|undefined=>!b?undefined:b.remote?openRequests.get(b.name):b.upstream?openRequests.get(b.upstream):s?.remotes.map(r=>openRequests.get(`${r}/${b.name}`)).find(Boolean);
  const requestTitle=(r:OpenRequest)=>[`${r.kind==='gitlab'?'Merge request !':'Pull request #'}${r.number}${r.draft?` · ${t('Rascunho')}`:''}: ${r.title}`,`${r.source} → ${r.target}`,t('Clique para abrir no {service}',{service:r.kind==='gitlab'?'GitLab':'GitHub'})].join('\n');
  const openRequest=(r:OpenRequest)=>void openLink(r.url).catch(()=>{});
  // Push recusado por branch protegida: PR da feature que entrou no merge, ou de uma branch nova a partir do HEAD.
  function pullRequestFromPush(){if(!pushBlocked)return;const b=pushBlocked;openPullRequest({...(b.source?{source:b.source}:{from:b.head,suggestedName:`${b.target}-pr-${b.head.slice(0,7)}`}),target:b.target,protectedBranch:b.target,remote:b.remote,ahead:b.ahead,reason:'push'});}
  useEffect(()=>{if(dialog!=='push')setPushBlocked(null);},[dialog]);
  useEffect(()=>{if(!s?.remotes.length){setForge(null);return;}const c=new AbortController();call('pull-request/forge',undefined,c.signal).then((r:{kind:PrForge})=>setForge(r.kind)).catch(()=>{if(!c.signal.aborted)setForge(null);});return()=>c.abort();},[root,s?.branch,s?.remotes.join(' ')]); // eslint-disable-line react-hooks/exhaustive-deps
  // Merge num destino que é (ou acompanha) uma branch protegida no GitHub/GitLab: avisa antes e oferece o PR/MR.
  useEffect(()=>{setMergeProtected(null);const dest=into||s?.branch;if(dialog!=='merge'||!dest)return;const c=new AbortController();call('pull-request/protected?branch='+encodeURIComponent(dest),undefined,c.signal).then((r:{protected:boolean|null;remote:string;target:string})=>{if(r.protected)setMergeProtected({remote:r.remote,target:r.target});}).catch(()=>{});return()=>c.abort();},[dialog,into,s?.branch]); // eslint-disable-line react-hooks/exhaustive-deps
  async function runBranch(e:React.FormEvent){e.preventDefault();const from=branchFrom==='selected'&&shownCommit?shownCommit.sha:undefined;if(await action('branch',{name:branchName,from,checkout:branchCheckout},t('Branch {name} criada.',{name:branchName.trim()}))){setDialog(null);setSelected('');}}
  async function resolve(path:string,side:'ours'|'theirs'|'mark'|'content',content?:string){const ok=await action('resolve',{path,side,content},side==='mark'||side==='content'?t('{path} resolvido.',{path}):side==='ours'?t('Mantida a sua versão.'):t('Mantida a versão recebida.'));if(ok){const next=conflicts.find(f=>f.path!==path);setChoice(next?{path:next.path,staged:false,conflicted:true}:{path,staged:true});}}

  // ---- Menu do botão direito: branches, tags e commits ----
  const mainRemote=()=>s?(s.remote&&s.remote!=='.'?s.remote:s.remotes.includes('origin')?'origin':s.remotes[0]||''):'';
  function openMenu(e:MenuTrigger,title:string,items:MenuItem[]){setMenu(menuAt(e,title,items));}
  function fileMenu(e:MenuTrigger,file:Choice){
    const path=file.path;
    openMenu(e,path,[
      {label:t('Abrir diff'),icon:<FileCode2 size={13}/>,run:()=>setChoice(file)},
      {label:t('Mostrar arquivo no explorador'),icon:<Search size={13}/>,run:()=>explorePath(root,'reveal',setToast,setError,path)},
      {label:t('Abrir pasta do arquivo'),icon:<Folder size={13}/>,run:()=>explorePath(root,'parent',setToast,setError,path)},
      'sep',
      {label:t('Copiar caminho relativo'),icon:<Copy size={13}/>,run:()=>copy(path,t('Caminho copiado.'))},
      {label:t('Copiar caminho absoluto'),icon:<Copy size={13}/>,run:()=>copy(worktreePath(root,path),t('Caminho copiado.'))},
      {label:t('Copiar nome'),icon:<Copy size={13}/>,run:()=>copy(splitPath(path)[1],t('Nome copiado.'))},
    ]);
  }
  const fileMenuHandlers=(file:Choice)=>({
    onContextMenu:(event:React.MouseEvent)=>fileMenu(event,file),
    onKeyDown:(event:React.KeyboardEvent)=>{if(isMenuKey(event))fileMenu(event,file);},
  });
  function openTag(sha:string,label:string){if(!s)return;setTagTarget({sha,label});setTagName(nextTag(s.lastTag,s.tags.map(t=>t.name)));setTagMessage('');setTagPush(s.remotes.length>0);setDialog('tag');}
  function openDeleteBranch(branch:string,scope:'local'|'remote'|'both',local?:string,remote?:string){setDelBranch({branch,scope,local,remote});setDelForce(false);setDialog('delete-branch');}
  function openDeleteTag(name:string,local:boolean,remote:boolean){setDelTag({name,local,remote});setDialog('delete-tag');}
  const canFF=(b?:BranchRef)=>!!b&&!b.remote&&!!b.upstream&&!!b.behind&&!b.ahead;
  async function fastForward(b:BranchRef){if(!b.upstream)return;await action('fast-forward',{branch:b.name,to:b.upstream},t('{branch} atualizada até {upstream}.',{branch:b.name,upstream:b.upstream}));}
  // Nome de branch (ou commit) destacado dentro do texto de um item do menu, na cor da raia dele no grafo.
  const refTag=(name:string,sha?:string)=><b className="ctx-ref" style={{'--lane':sha?laneColor(sha):'var(--accent)'} as CSSProperties}>{name}</b>;
  const laneColor=(sha:string)=>{const l=layout.cols.get(sha);return l===undefined?OFF_GRAPH:color(l);};
  // Motivo para desabilitar cherry-pick, revert, rebase e reset: operação parada ou HEAD destacado.
  // WIP com alterações não bloqueia: ele vai para um stash automático e volta no fim.
  function blockedWhy(){
    if(!s)return '';
    if(s.merging)return t('Conclua ou aborte o {kind} em andamento primeiro.',{kind:s.merging.kind||'merge'});
    if(!s.branch)return t('Faça checkout de uma branch antes: o HEAD está destacado.');
    return '';
  }
  // Ações sobre um commit, iguais no menu do commit e no da branch (que valem para o commit da ponta dela):
  // cherry-pick para a branch atual (se ainda não está nela), reset da atual até ele e revert (se está nela).
  function commitTools(sha:string,label:string,merge:boolean):MenuItem[]{
    if(!s?.branch||sha===s.head)return [];
    const cur=refTag(s.branch,s.head||undefined),inHead=reach.has(sha),dirty=blockedWhy(),move=dirty;
    const items:MenuItem[]=[];
    if(!inHead)items.push({label:tx('Cherry-pick para {branch}',{branch:cur}),icon:<Cherry size={13}/>,disabled:!!busy||!!dirty,title:dirty||(merge?t('Commit de merge: aplica as alterações em relação ao primeiro pai.'):t('Copia as alterações deste commit para um commit novo em {branch}.',{branch:s.branch})),run:()=>cherryPick(sha)});
    items.push({label:tx('Reset de {branch} para este commit',{branch:cur}),icon:<RotateCcw size={13}/>,disabled:!!busy||!!move,title:move||undefined,submenu:[
      {label:<><b>Soft</b> · {t('manter tudo no próximo commit')}</>,run:()=>resetTo(sha,'soft')},
      {label:<><b>Mixed</b> · {t('manter as alterações no WIP')}</>,run:()=>resetTo(sha,'mixed')},
      {label:<><b>Hard</b> · {t('descartar as alterações')}</>,danger:true,run:()=>openReset(sha,label)},
    ]});
    if(inHead)items.push({label:t('Reverter commit'),icon:<Undo2 size={13}/>,disabled:!!busy||!!dirty,title:dirty||t('Cria um commit novo que desfaz as alterações deste.'),run:()=>revertCommit(sha)});
    return items;
  }
  // ---- Worktrees: checkout, converter em branch (com a opção de apagar a pasta no fim) e abrir numa aba ----
  // Checkout de uma worktree: vai para a pasta dela, em outra aba ou nesta mesma (prefs.worktreeCheckout).
  // Com "Rodar a cada checkout", o comando já começa na pasta dela (se ainda não estiver rodando lá).
  async function checkoutWorktree(w:Worktree,run=true){
    if(busyRef.current||w.current)return;
    if(w.prunable){setError(t('A pasta da worktree {path} não existe mais. Limpe o registro dela (botão direito) para liberar a branch.',{path:w.path}));return;}
    if(prefs.worktreeCheckout==='same'&&(message||description))drafts.set(root,{message,description});
    if(run&&runner.view?.onCheckout&&mainCommand&&!runAt(w.path,mainCommand.id))await runIn(mainCommand.id,w.path);
    onWorktree(root,w.path);
  }
  // ---- Rodar comandos: na pasta desta aba, numa worktree (na pasta dela) ou em outra branch (com checkout antes) ----
  const mainCommand=runner.view?.commands[0];
  const herePath=worktrees.find(w=>w.current)?.path||root;
  const runAt=(path:string,command:string)=>runner.view?.runs.find(r=>runLive(r)&&r.path===path&&r.command===command);
  // O que está rodando com esta branch: na worktree dela ou nesta pasta (se ainda for a branch de quando começou).
  const runsOf=(branch:string)=>runner.view?.runs.filter(r=>runLive(r)&&r.branch===branch)||[];
  async function runIn(command:string,path?:string){
    try{const r=await runner.start(command,path);setRunSelected(r.id);setRunOpen(true);}catch(e){setError((e as Error).message);void runner.load();}
  }
  async function stopRun(id:number){try{await runner.stop(id);}catch(e){setError((e as Error).message);void runner.load();}}
  async function removeRun(id:number){try{await runner.remove(id);}catch(e){setError((e as Error).message);void runner.load();}}
  // Depois de um checkout: o comando do play que o pediu ou, com "Rodar a cada checkout", o principal.
  // Parou em conflito: não roda.
  function afterCheckout(r:any,moved=true){
    const cmd=playNext.current||(moved&&runner.view?.onCheckout?mainCommand?.id:null);playNext.current=null;
    if(cmd&&!r?.output?.conflicts?.length)void runIn(cmd);
  }
  function openRunCommands(after:{branch?:string;path?:string}|null=null){setRunAfter(after);setError('');setDialog('run-commands');}
  function playWorktree(w:Worktree,command=mainCommand?.id){
    if(!command){openRunCommands({path:w.path});return;}
    void runIn(command,w.path);
  }
  function playBranch(name:string,command=mainCommand?.id){
    if(busyRef.current||!runner.view)return;
    if(!command){openRunCommands({branch:name});return;}
    const held=heldBy(name);
    if(held){if(held.prunable)void checkoutWorktree(held);else void runIn(command,held.path);return;}
    if(name===s?.branch)void runIn(command);else void openSwitch(name,command);
  }
  // Worktree onde a branch (ou a local de uma remota) está aberta.
  const heldBy=(name:string)=>worktreeOf(allBranches.find(b=>b.name===name)?.remote?name.slice(remoteOf(name).length+1):name);
  async function saveRunCommands(commands:Partial<RunCommand>[],onCheckout:boolean){
    try{
      const v=await runner.save(commands,onCheckout),after=runAfter,first=v.commands[0]?.id;setDialog(null);setRunAfter(null);
      if(!after)setToast(t('Comandos salvos.'));
      else if(first){if(after.path)void runIn(first,after.path);else playBranch(after.branch||s?.branch||'',first);}
    }catch(e){setError((e as Error).message);}
  }
  // Itens do menu: um comando vira um item só; vários, um submenu.
  function runItems(path:string|null,play:(command?:string)=>void,checkout:boolean):MenuItem[]{
    const v=runner.view;if(!v)return [];
    const config:MenuItem={label:t('Configurar comandos…'),icon:<Settings2 size={13}/>,run:()=>openRunCommands()};
    const item=(c:RunCommand):MenuItem=>{
      const live=path?runAt(path,c.id):undefined,name=commandName(c);
      return live?{label:t('Parar {name}',{name}),icon:<Square size={13}/>,title:c.command,disabled:live.state==='stopping',run:()=>void stopRun(live.id)}
        :{label:checkout?t('Checkout e rodar {name}',{name}):t('Rodar {name}',{name}),icon:<Play size={13}/>,title:c.command,disabled:!!busy,run:()=>play(c.id)};
    };
    if(!v.commands.length)return [{label:t('Rodar um comando…'),icon:<Play size={13}/>,disabled:!!busy,run:()=>play()}];
    if(v.commands.length===1)return [item(v.commands[0])];
    return [{label:checkout?t('Checkout e rodar'):t('Rodar'),icon:<Play size={13}/>,submenu:[...v.commands.map(item),'sep',config]}];
  }
  async function openConvertWorktree(w:Worktree){
    const p:WorktreePreview|null=await call('worktree-preview',{path:w.path}).catch(e=>{setError((e as Error).message);return null;});
    if(!p)return;setWtConv(p);setWtBranch(p.suggested||'');setWtRemove(!p.locked);setDialog('worktree-convert');
  }
  async function runConvertWorktree(e:React.FormEvent){e.preventDefault();if(!wtConv)return;
    const r=await action('worktree-convert',{path:wtConv.path,name:wtConv.branch?undefined:wtBranch.trim(),remove:wtRemove},t('Worktree convertida em branch.'));
    if(r){setDialog(null);setWtConv(null);}}
  async function pruneWorktrees(w?:Worktree){await action('worktree-prune',w?{path:w.path}:{},t('Registro da worktree removido.'));}
  function worktreeItems(w:Worktree):MenuItem[]{
    const why=w.main?t('A worktree principal é o próprio repositório.'):w.current?t('É a worktree aberta nesta aba.'):undefined;
    return [
      ...(w.prunable?[]:[{label:t('Checkout da worktree'),icon:<Laptop size={13}/>,disabled:!!busy||w.current,title:prefs.worktreeCheckout==='same'?t('Abre a worktree nesta mesma aba.'):t('Abre a worktree em outra aba.'),run:()=>checkoutWorktree(w)}]),
      {label:t('Converter worktree em branch…'),icon:<GitBranch size={13}/>,disabled:!!busy||!!why||!w.head,title:why||(w.branch?t('{branch} fica livre para checkout aqui; a pasta da worktree pode ser apagada no fim.',{branch:w.branch}):t('Cria uma branch na ponta da worktree; a pasta pode ser apagada no fim.')),run:()=>openConvertWorktree(w)},
      w.prunable
        ?{label:t('Limpar registro da worktree'),icon:<Trash2 size={13}/>,disabled:!!busy||w.locked,title:w.locked?t('Trancada (git worktree lock).'):w.branch?t('A pasta não existe mais. Tira o registro e deixa {branch} livre para checkout aqui.',{branch:w.branch}):t('A pasta não existe mais.'),run:()=>pruneWorktrees(w)}
        :{label:t('Abrir worktree numa aba'),icon:<FolderOpen size={13}/>,title:w.path,run:()=>onOpen(w.path)},
    ];
  }
  function worktreeMenu(e:MenuTrigger,w:Worktree){
    openMenu(e,'Worktree · '+worktreeName(w),[
      ...(w.prunable?[]:runItems(w.path,c=>playWorktree(w,c),false)),
      ...worktreeItems(w),
      'sep',
      ...(w.head&&layout.cols.has(w.head)?[{label:t('Localizar no grafo'),icon:<LocateFixed size={13}/>,run:()=>{setRadarOpen(false);setSmartOpen(false);select(w.head!,true);}}]:[]),
      {label:t('Copiar caminho absoluto'),icon:<Copy size={13}/>,run:()=>copy(w.path,t('Caminho copiado.'))},
      ...(w.head?[{label:t('Copiar hash'),icon:<Copy size={13}/>,run:()=>copy(w.head!)}]:[]),
    ]);
  }
  function branchMenu(e:React.MouseEvent,name:string){
    if(!s)return;const b=allBranches.find(x=>x.name===name);if(!b)return;
    const localName=b.remote?b.name.slice(remoteOf(b.name).length+1):b.name;
    const local=localBranches.find(x=>x.name===localName)?.name;
    const remote=b.remote?b.name:[mainRemote(),...s.remotes].map(r=>`${r}/${b.name}`).find(n=>remoteBranches.some(x=>x.name===n));
    const isCurrent=!b.remote&&b.name===s.branch,localIsCurrent=!!local&&local===s.branch;
    const held=worktreeOf(local),heldWhy=held?t('Está aberta na worktree {path}.',{path:held.path}):undefined;
    const me=refTag(b.name,b.sha),cur=s.branch?refTag(s.branch,s.head||undefined):null;
    const sections:MenuItem[][]=[[],[],[],[],[]];
    // 1. Sincronizar com o remoto.
    const lb=localBranches.find(x=>x.name===local);
    if(isCurrent){
      sections[0].push({label:'Pull',icon:<ArrowDownToLine size={13}/>,hint:s.behind?`↓${s.behind}`:undefined,disabled:!!busy||!s.remotes.length||!!s.merging,run:openPull});
      sections[0].push({label:'Push',icon:<ArrowUpToLine size={13}/>,hint:s.ahead?`↑${s.ahead}`:undefined,disabled:!!busy||!!s.merging,run:()=>setDialog(s.remotes.length?'push':'publish')});
    }else if(!b.remote&&s.remotes.length)sections[0].push({label:tx('Push de {branch}',{branch:me}),icon:<ArrowUpToLine size={13}/>,hint:b.ahead?`↑${b.ahead}`:undefined,disabled:!!busy||!!b.behind,title:b.behind?t('{upstream} tem commits que {branch} ainda não tem. Atualize {branch} antes do push.',{upstream:b.upstream||'',branch:b.name}):b.upstream?t('Enviar para {upstream}',{upstream:b.upstream}):t('A branch ainda não existe no remoto: será criada.'),run:()=>pushBranch(b.name)});
    if(!isCurrent&&!b.remote&&b.upstream&&b.ahead&&b.behind)sections[0].push({label:tx('Push forçado de {branch}…',{branch:me}),icon:<ArrowUpToLine size={13}/>,danger:true,hint:`↑${b.ahead} ↓${b.behind}`,disabled:!!busy,title:t('Substitui {upstream} pelos commits de {branch} (--force-with-lease).',{upstream:b.upstream,branch:b.name}),run:()=>{setForceBranch(b.name);setDialog('force-push');}});
    if(lb?.upstream&&lb.behind){sections[0].push(canFF(lb)
      ?{label:tx('Fast-forward {branch} até {upstream} ({n})',{branch:refTag(lb.name,lb.sha),upstream:lb.upstream,n:lb.behind}),icon:<FastForward size={13}/>,disabled:!!busy||(lb.name===s.branch&&!!s.merging),run:()=>fastForward(lb)}
      :{label:t('Fast-forward até {upstream}',{upstream:lb.upstream}),icon:<FastForward size={13}/>,disabled:true,title:t('{branch} e {upstream} divergiram ({ahead} só aqui, {behind} só lá): use merge.',{branch:lb.name,upstream:lb.upstream,ahead:lb.ahead??0,behind:lb.behind})});}
    const req=requestFor(b);
    if(req)sections[0].push({label:req.kind==='gitlab'?t('Abrir merge request !{number} no GitLab',{number:req.number}):t('Abrir pull request #{number} no GitHub',{number:req.number}),icon:<ExternalLink size={13}/>,title:req.title,run:()=>openRequest(req)});
    else if(s.remotes.length)sections[0].push({label:prLabel(),icon:<GitPullRequestCreate size={13}/>,disabled:!!busy,run:()=>openPullRequest({source:b.name})});
    if(lb&&remote&&lb.upstream===remote&&lb.ahead)sections[0].push({label:t('Voltar {branch} para {upstream}…',{branch:lb.name,upstream:remote}),icon:<RotateCcw size={13}/>,danger:true,disabled:!!busy,title:t('Descarta os commits locais que não estão em {upstream}',{upstream:remote}),run:()=>openResetFor(remote)});
    if(lb?.upstream)sections[0].push({label:t('Parar de acompanhar {upstream}',{upstream:lb.upstream}),icon:<Unlink size={13}/>,disabled:!!busy,run:()=>action('branch-upstream',{branch:lb.name},t('Upstream removido.'))});
    else if(lb&&remote)sections[0].push({label:t('Acompanhar {upstream}',{upstream:remote}),icon:<Link2 size={13}/>,disabled:!!busy,run:()=>action('branch-upstream',{branch:lb.name,upstream:remote},t('Upstream definido.'))});
    // 2. Relação com a branch atual: fast-forward, merge e rebase.
    if(!isCurrent&&s.branch&&cur){
      const busyOp=!!busy||!!s.merging,ahead=b.sha!==s.head&&!reach.has(b.sha);
      if(ahead&&s.head&&layout.cols.has(b.sha)&&ancestors(b.sha,realCommits).has(s.head))
        sections[1].push({label:tx('Fast-forward de {branch} até {target}',{branch:cur,target:me}),icon:<FastForward size={13}/>,disabled:busyOp,run:()=>action('merge',{branch:b.name,mode:'ff'},t('{into} avançou até {branch} (fast-forward).',{into:s.branch!,branch:b.name}))});
      sections[1].push({label:tx('Merge de {branch} em {into}',{branch:me,into:cur}),icon:<GitMerge size={13}/>,disabled:busyOp,run:()=>openMerge(b.name)});
      const why=blockedWhy();
      sections[1].push({label:tx('Rebase de {branch} sobre {onto}',{branch:cur,onto:me}),icon:<GitPullRequestArrow size={13}/>,disabled:!!busy||!!why||!ahead,title:why||(!ahead?t('{branch} já contém {onto}: não há nada para reaplicar.',{branch:s.branch,onto:b.name}):t('Reaplica os commits de {branch} em cima de {onto}, deixando o histórico em linha reta.',{branch:s.branch,onto:b.name})),run:()=>openRebase(b.name)});
    }
    // 3. O commit da ponta: checkout, nova branch e as ferramentas de commit.
    if(!isCurrent)sections[2].push({label:tx('Checkout de {branch}',{branch:me}),icon:<Laptop size={13}/>,disabled:!!busy||!!held?.prunable,title:heldWhy,run:()=>openSwitch(b.name)});
    if(!held?.prunable)sections[2].push(...runItems(held?held.path:isCurrent?herePath:null,c=>playBranch(b.name,c),!held&&!isCurrent));
    if(held)sections[2].push(...worktreeItems(held).slice(held.prunable?0:1));
    if(layout.cols.has(b.sha))sections[2].push({label:t('Criar branch aqui…'),icon:<GitBranchPlus size={13}/>,disabled:!!busy,run:()=>{select(b.sha);setBranchName('');setBranchFrom(b.sha===s.head?'head':'selected');setBranchCheckout(true);setDialog('branch');}});
    if(!isCurrent){const c=realCommits.find(x=>x.sha===b.sha);sections[2].push(...commitTools(b.sha,b.name,(c?.parents.length||0)>1));}
    // 4. Nome, tag e cópias.
    if(local)sections[3].push({label:tx('Renomear {branch}…',{branch:refTag(local,b.sha)}),icon:<PencilLine size={13}/>,disabled:!!busy||!!s.merging,run:()=>openRename(local)});
    sections[3].push({label:t('Criar tag aqui…'),icon:<Tag size={13}/>,disabled:!!busy,run:()=>openTag(b.sha,b.name)});
    if(layout.cols.has(b.sha))sections[3].push({label:t('Localizar no grafo'),icon:<LocateFixed size={13}/>,run:()=>{setRadarOpen(false);setSmartOpen(false);select(b.sha,true);}});
    sections[3].push({label:t('Copiar nome'),icon:<Copy size={13}/>,run:()=>copy(b.name,t('Nome copiado.'))});
    sections[3].push({label:t('Copiar hash'),icon:<Copy size={13}/>,run:()=>copy(b.sha)});
    // 5. Apagar.
    if(local)sections[4].push({label:t('Apagar branch local ({branch})',{branch:local}),icon:<Trash2 size={13}/>,danger:true,disabled:!!busy||localIsCurrent||!!held,title:localIsCurrent?t('É a branch atual: faça checkout de outra antes.'):heldWhy,run:()=>openDeleteBranch(b.name,'local',local,remote)});
    if(remote)sections[4].push({label:t('Apagar no remoto ({name})',{name:remote}),icon:<Cloud size={13}/>,danger:true,disabled:!!busy,run:()=>openDeleteBranch(b.name,'remote',local,remote)});
    if(local&&remote)sections[4].push({label:t('Apagar local e no remoto'),icon:<Trash2 size={13}/>,danger:true,disabled:!!busy||localIsCurrent||!!held,title:localIsCurrent?t('É a branch atual: faça checkout de outra antes.'):heldWhy,run:()=>openDeleteBranch(b.name,'both',local,remote)});
    openMenu(e,b.remote?t('Branch remota {name}',{name:b.name}):t('Branch {name}',{name:b.name}),joinSections(sections));
  }
  const joinSections=(sections:MenuItem[][])=>sections.filter(x=>x.length).flatMap((x,i)=>i?['sep' as const,...x]:x);
  function tagMenu(e:React.MouseEvent,name:string,sha:string){
    if(!s)return;const r=mainRemote();
    openMenu(e,`Tag ${name}`,[
      {label:r?t('Push para {remote}',{remote:r}):t('Push (sem remoto)'),icon:<Send size={13}/>,disabled:!!busy||!r,run:()=>action('tag-push',{name},t('Tag {name} enviada.',{name}))},
      {label:t('Localizar no grafo'),icon:<Search size={13}/>,disabled:!layout.cols.has(sha),run:()=>select(sha,true)},
      {label:t('Copiar nome'),icon:<Copy size={13}/>,run:()=>copy(name,t('Nome copiado.'))},
      'sep',
      {label:t('Apagar local'),icon:<Trash2 size={13}/>,danger:true,disabled:!!busy,run:()=>openDeleteTag(name,true,false)},
      {label:r?t('Apagar no remoto ({name})',{name:r}):t('Apagar no remoto'),icon:<Cloud size={13}/>,danger:true,disabled:!!busy||!r,run:()=>openDeleteTag(name,false,true)},
      {label:t('Apagar local e no remoto'),icon:<Trash2 size={13}/>,danger:true,disabled:!!busy||!r,run:()=>openDeleteTag(name,true,true)},
    ]);
  }
  function commitMenu(e:React.MouseEvent,c:Commit){
    if(!s)return;
    const dirty=s.merging?t('Conclua ou aborte o {kind} em andamento primeiro.',{kind:s.merging.kind||'merge'}):'';
    openMenu(e,`Commit ${short(c.sha)} · ${subject(c.message)}`,joinSections([
      [{label:t('Criar branch aqui…'),icon:<GitBranchPlus size={13}/>,disabled:!!busy,run:()=>{select(c.sha);setBranchName('');setBranchFrom(c.sha===s.head?'head':'selected');setBranchCheckout(true);setDialog('branch');}},
       ...(c.sha!==s.head?[{label:t('Checkout deste commit'),icon:<Laptop size={13}/>,hint:t('HEAD destacado'),disabled:!!busy||!!dirty,title:dirty||t('Para olhar ou testar esta versão. Para fazer commits aqui, crie uma branch.'),run:()=>checkoutCommit(c.sha)}]:[]),
       ...commitTools(c.sha,short(c.sha),c.parents.length>1)],
      [{label:t('Criar tag aqui…'),icon:<Tag size={13}/>,disabled:!!busy,run:()=>openTag(c.sha,short(c.sha))},
       {label:t('Copiar hash'),icon:<Copy size={13}/>,run:()=>copy(c.sha)},
       {label:t('Copiar mensagem'),icon:<MessageSquareText size={13}/>,run:()=>copy(c.message,t('Mensagem copiada.'))}],
    ]));
  }
  async function runTag(e:React.FormEvent){e.preventDefault();if(!tagTarget)return;const name=tagName.trim();if(await action('tag',{name,sha:tagTarget.sha,message:tagMessage,push:tagPush},t('Tag {name} criada.',{name})))setDialog(null);}
  async function runDeleteBranch(){if(!delBranch)return;if(await action('branch-delete',{branch:delBranch.branch,scope:delBranch.scope,force:delForce},t('Branch apagada.'))){setDialog(null);if(highlight===delBranch.local||highlight===delBranch.remote)setHighlight('all');}}
  async function runDeleteTag(){if(!delTag)return;if(await action('tag-delete',delTag,t('Tag apagada.')))setDialog(null);}
  function openDiscard(paths:string[]){if(!paths.length)return;setDiscardPaths(paths);setDialog('discard');}
  async function runDiscard(){const r=await action('discard',{paths:discardPaths},t('Alterações descartadas.'));if(r){setDialog(null);if(choice&&discardPaths.includes(choice.path))setChoice(null);if(r.output?.stash){setToast('');setUndo({stash:r.output.stash,text:r.output.message,kind:'discard'});}}}
  async function undoDiscard(){if(!undo)return;const u=undo;setUndo(null);if(u.kind==='move'){const r=await action('undo-move',{...u.move,autoStash:true},t('Desfeito.'));if(r)afterOp(r,t('Desfeito.'));}else if(u.kind==='reset'){if(u.reset)await action('reset-undo',u.reset,t('Reset desfeito.'));}
    else if(u.kind==='drop')await action('stash-restore',{sha:u.stash,message:u.message},t('Stash recuperado.'));else await action('undo-discard',{stash:u.stash},t('Descarte desfeito.'));}
  // ---- Ferramentas avançadas: cherry-pick, revert, reset, rebase, renomear, checkout de commit, push de outra branch ----
  // Resultado com conflito abre os arquivos no painel; sem conflito, o aviso oferece desfazer por 15 s.
  function afterOp(r:any,ok:string){
    const out=r?.output;if(!out)return;const note=wipNote(out,s?.branch||'HEAD');
    if(out.conflicts?.length){afterMerge(r,ok);if(out.waiting)setToast(note);return;}
    if(out.undo){setToast('');setUndo({kind:'move',move:out.undo,text:withNote(out.message||ok,note)});}
    else if(note)setToast(withNote(out.message||ok,note));
  }
  async function cherryPick(sha:string){afterOp(await action('cherry-pick',{sha,autoStash:true},t('Cherry-pick concluído.')),t('Cherry-pick concluído.'));}
  async function revertCommit(sha:string){afterOp(await action('revert',{sha,autoStash:true},t('Revert concluído.')),t('Revert concluído.'));}
  async function resetTo(sha:string,mode:'soft'|'mixed'|'hard'){const r=await action('reset',{sha,mode},t('Reset concluído.'));if(r){setDialog(null);afterOp(r,t('Reset concluído.'));}}
  function openReset(sha:string,label:string){setResetTarget({sha,label});setDialog('reset');}
  function openRebase(onto:string){setRebaseOnto(onto);setDialog('rebase');}
  async function runRebase(){const r=await action('rebase',{onto:rebaseOnto,autoStash:true},t('Rebase concluído.'));if(r){setDialog(null);afterOp(r,t('Rebase concluído.'));}}
  function openRename(name:string){setRenameFrom(name);setBranchName(name);setDialog('rename');}
  async function runRename(e:React.FormEvent){e.preventDefault();const name=branchName.trim();if(await action('branch-rename',{branch:renameFrom,name},t('Branch renomeada.'))){setDialog(null);if(highlight===renameFrom)setHighlight(name);}}
  async function checkoutCommit(sha:string){playNext.current=null;const r=await action('checkout-commit',{sha,autoStash:true},t('HEAD destacado.'));if(r){setSelected('');afterMerge(r,withNote(r.output?.message||t('HEAD destacado.'),wipNote(r.output,'HEAD')));afterCheckout(r);}}
  async function pushBranch(name:string){if(await action('push-branch',{branch:name},t('Push concluído.')))actions.reload();}
  // ---- Stash ----
  const stashLabel=(x:Stash)=>`stash@{${x.index}}`;
  function openStash(){setStashMsg('');setStashUntracked(true);setStashStaged(false);setDialog('stash');}
  async function runStash(e:React.FormEvent){e.preventDefault();if(await action('stash-push',{message:stashMsg.trim()||`WIP em ${s?.branch||'HEAD'}`,untracked:stashUntracked,staged:stashStaged},t('Alterações guardadas no stash.'))){setDialog(null);setChoice(null);}}
  async function applyStash(x:Stash,pop:boolean){const r=await action('stash-apply',{sha:x.sha,pop},pop?t('Stash aplicado e removido.'):t('Stash aplicado.'));if(!r)return;setChoice(null);setStashSel(null);setSelected(WIP);afterMerge(r,r.output?.message||t('Stash aplicado.'));}
  async function dropStash(x:Stash){if(await action('stash-drop',{sha:x.sha},t('Stash apagado.'))){if(stashSel===x.sha){setStashSel(null);setChoice(null);}setToast('');setUndo({stash:x.sha,kind:'drop',message:x.message,text:t('Stash "{name}" apagado.',{name:x.message})});}}
  function openStashBranch(x:Stash){setStashTarget(x);setBranchName('');setDialog('stash-branch');}
  async function runStashBranch(e:React.FormEvent){e.preventDefault();if(!stashTarget)return;if(await action('stash-branch',{sha:stashTarget.sha,name:branchName},t('Branch {name} criada com o stash.',{name:branchName.trim()}))){setDialog(null);setStashSel(null);setChoice(null);setSelected(WIP);}}
  function showStash(x:Stash){setStashSel(x.sha);setChoice(null);}
  function stashMenu(e:React.MouseEvent,x:Stash){
    const blocked=!!busy||!!s?.merging||conflicts.length>0;const why=s?.merging?t('Há um merge em andamento.'):conflicts.length?t('Resolva os conflitos atuais antes.'):undefined;
    openMenu(e,`${stashLabel(x)} · ${x.message}`,[
      {label:t('Pop (aplicar e remover)'),icon:<ArchiveRestore size={13}/>,disabled:blocked,title:why,run:()=>applyStash(x,true)},
      {label:t('Aplicar (manter guardado)'),icon:<Download size={13}/>,disabled:blocked,title:why,run:()=>applyStash(x,false)},
      {label:t('Ver arquivos'),icon:<FileCode2 size={13}/>,run:()=>showStash(x)},
      {label:t('Criar branch com este stash…'),icon:<GitBranchPlus size={13}/>,disabled:!!busy,run:()=>openStashBranch(x)},
      {label:t('Copiar hash'),icon:<Copy size={13}/>,run:()=>copy(x.sha)},
      'sep',
      {label:t('Apagar stash'),icon:<Trash2 size={13}/>,danger:true,disabled:!!busy,run:()=>dropStash(x)},
    ]);
  }
  if(!state||!s||!h)return <div className="welcome" hidden={!active}><div className="welcome-card"><Brand/><h1>{root.split(/[\\/]/).pop()}</h1>{loadError||state?.initialError?<><div className="inline-error" role="alert">{loadError||state?.initialError}</div><div className="connect-actions"><button className="btn ghost" onClick={()=>{setLoadError('');void refresh();}}><RefreshCw size={14}/>{t('Tentar de novo')}</button><button className="btn danger" onClick={onClose}><X size={14}/>{t('Fechar aba')}</button></div></>:<p className="muted">{t('Lendo o repositório…')}</p>}<p className="welcome-note"><FolderGit2 size={13}/>{root}</p></div></div>;

  const act=(icon:ReactNode,label:string,onClick:()=>void,opts:{badge?:number;disabled?:boolean;title?:string;iconOnly?:boolean}={})=><button className={`act ${opts.iconOnly?'icon-only':''}`} onClick={onClick} disabled={!!busy||opts.disabled} title={opts.title||label} aria-label={label}>{icon}{!opts.iconOnly&&<span className="act-label">{label}</span>}{!!opts.badge&&<span className="act-badge">{opts.badge}</span>}</button>;

  const sideSection=(id:string,title:ReactNode,count:number,children:ReactNode)=><div key={id} className="side-section"><button className={`side-heading ${collapsed[id]?'closed':''}`} aria-expanded={!collapsed[id]} onClick={()=>setCollapsed(c=>({...c,[id]:!c[id]}))}><span className="side-heading-title">{title}</span><ChevronDown size={12} className="side-chev"/><span className="side-count">{count}</span></button>{!collapsed[id]&&<div className="side-list">{children}</div>}</div>;
  const sf=sideFilter.toLocaleLowerCase();
  const remotesGrouped=s.remotes.map(r=>{const all=remoteBranches.filter(b=>remoteOf(b.name)===r);return {remote:r,total:all.length,list:all.filter(b=>b.name.toLocaleLowerCase().includes(sf))};});
  const laneOfBranch=(sha:string)=>layout.cols.get(sha);
  // Stashes feitos em cada branch local (o mais recente primeiro): marcados na branch, na lateral e no grafo.
  const stashesOf=(name?:string)=>name?s.stashes.filter(x=>x.branch===name):[];
  const stashTitle=(list:Stash[])=>[list.some(x=>x.auto)?t('WIP guardado nesta branch: volta ao fazer checkout dela.'):t('Stashes feitos nesta branch.'),...list.map(x=>`${stashLabel(x)} · ${x.auto?t('WIP automático'):x.message}`),t('Clique: ver o stash')].join('\n');
  const stashMark=(list:Stash[],cls:string)=>list.length>0&&<span role="button" tabIndex={-1} className={`${cls} ${list.some(x=>x.auto)?'auto':''}`} title={stashTitle(list)} aria-label={stashTitle(list)} onClick={e=>{e.stopPropagation();setRadarOpen(false);setSmartOpen(false);showStash(list[0]);}} onDoubleClick={e=>e.stopPropagation()}><Archive size={10}/>{list.length>1?list.length:null}</span>;

  const playTitle=(name:string)=>{const command=mainCommand?commandName(mainCommand):t('um comando');return heldBy(name)?t('Rodar {name} na worktree desta branch',{name:command}):name===s.branch?t('Rodar {name}',{name:command}):t('Checkout de {branch} e rodar {name}',{branch:name,name:command});};
  const branchItem=(b:BranchRef)=>{const cur=!b.remote&&b.name===s.branch;const text=b.remote?b.name.slice(remoteOf(b.name).length+1):b.name;return <div key={b.name} {...dnd(b.name)} onContextMenu={e=>branchMenu(e,b.name)} className={`side-branch ${cur?'current':''} ${highlight===b.name?'highlighted':''} ${dropOn===b.name?'drop':''} ${drag===b.name?'dragging':''}`} style={{'--lane':laneColor(b.sha)} as CSSProperties}>
    <button className="side-branch-main" title={`${b.name}\n${t('Clique: localizar no grafo · Duplo clique: checkout · Arraste sobre outra branch: merge')}`} onClick={()=>{if(layout.cols.has(b.sha)){setRadarOpen(false);setSmartOpen(false);select(b.sha,true);}}} onDoubleClick={()=>openSwitch(b.name)}>
      <span className="lane-dot"/><span className="side-branch-name">{text}</span>
      {!b.remote&&worktreeOf(b.name)&&<FolderGit2 size={12} className="wt-mark" aria-label={worktreeTitle(worktreeOf(b.name)!)}/>}
      {dropOn===b.name&&drag&&<span className="drop-hint">{t('soltar {branch} aqui: merge, rebase, PR…',{branch:drag})}</span>}
      {cur&&s.merging&&conflicts.length>0&&<span className="conflict-badge">{t('CONFLITO')}</span>}
      {!b.remote&&stashMark(stashesOf(b.name),'stash-badge')}
      {!b.remote&&runsOf(b.name).slice(0,1).map(r=><span key="run" role="button" tabIndex={-1} className="run-badge" title={t('Rodando {name}. Clique para ver a saída',{name:r.name})} aria-label={t('Rodando {name}. Clique para ver a saída',{name:r.name})} onClick={e=>{e.stopPropagation();setRunSelected(r.id);setRunOpen(true);}} onDoubleClick={e=>e.stopPropagation()}><span className="run-dot running"/></span>)}
      {cur?s.upstream&&(s.ahead>0||s.behind>0)&&<span className="sync-mini">{s.behind>0&&<><ArrowDown size={10}/>{s.behind}</>}{s.ahead>0&&<><ArrowUp size={10}/>{s.ahead}</>}</span>
        :!b.remote&&b.upstream&&(!!b.ahead||!!b.behind)&&<span className="sync-mini" title={t('{behind} atrás e {ahead} à frente de {upstream}',{behind:b.behind||0,ahead:b.ahead||0,upstream:b.upstream})}>{!!b.behind&&<><ArrowDown size={10}/>{b.behind}</>}{!!b.ahead&&<><ArrowUp size={10}/>{b.ahead}</>}</span>}
      {cur&&<Check size={14} strokeWidth={2.6} className="cur-check"/>}
    </button>
    {(()=>{const req=requestFor(b);return req&&<button type="button" className={`pr-badge ${req.draft?'draft':''}`} title={requestTitle(req)} aria-label={requestTitle(req)} onClick={()=>openRequest(req)}><GitPullRequest size={11}/>{req.kind==='gitlab'?'!':'#'}{req.number}</button>;})()}
    <RadarIndicator rows={radar.byBranch.get(radarRef(b))} open={openRadar}/>
    <span className="side-actions">
      <button title={highlight===b.name?t('Remover destaque'):t('Destacar no grafo')} onClick={()=>setHighlight(highlight===b.name?'all':b.name)}><Search size={12}/></button>
      {canFF(b)&&<button title={b.behind===1?t('Fast-forward de {branch} até {upstream} ({n} commit), sem checkout',{branch:b.name,upstream:b.upstream!,n:1}):t('Fast-forward de {branch} até {upstream} ({n} commits), sem checkout',{branch:b.name,upstream:b.upstream!,n:b.behind!})} onClick={()=>fastForward(b)} disabled={!!busy}><FastForward size={12}/></button>}
      {runner.view&&!heldBy(b.name)?.prunable&&<button title={playTitle(b.name)} aria-label={playTitle(b.name)} onClick={()=>playBranch(b.name)} disabled={!!busy}><Play size={12}/></button>}
      {!cur&&<button title={t('Checkout de {branch}',{branch:b.name})} onClick={()=>openSwitch(b.name)} disabled={!!busy}><Laptop size={12}/></button>}
      {!cur&&s.branch&&<button title={t('Merge de {branch} em {into}',{branch:b.name,into:s.branch})} onClick={()=>openMerge(b.name)} disabled={!!busy||!!s.merging}><GitMerge size={12}/></button>}
    </span>
  </div>;};

  const pill=(l:Label,row:number)=>{const lane=layout.cols.get(l.sha)??0;const ref=l.local||l.remote;return <span key={l.key} {...(ref?dnd(ref):{})} className={`ref-pill ${l.current?'current':''} ${l.tag?'tag':''} ${l.worktree?'worktree':''} ${ref&&dropOn===ref?'drop':''}`} style={{'--lane':color(lane)} as CSSProperties} title={[l.local&&`Local: ${l.local}`,l.remote&&t('Remota: {name}',{name:l.remote}),l.tag&&`Tag: ${l.text}`,l.current&&t('(branch atual · HEAD)'),l.worktree&&worktreeTitle(l.worktree)].filter(Boolean).join('\n')}
    onDoubleClick={e=>{e.stopPropagation();if(l.local||l.remote)openSwitch(l.local||l.remote!);else if(l.worktree)checkoutWorktree(l.worktree);}} onContextMenu={e=>l.tag?tagMenu(e,l.text,l.sha):ref?branchMenu(e,ref):l.worktree&&worktreeMenu(e,l.worktree)} data-row={row}>
    {l.current&&<Check size={11} strokeWidth={3} className="pill-check"/>}
    {l.tag?<Tag size={11}/>:null}
    {l.worktree&&<FolderGit2 size={11} className="pill-wt"/>}
    <span className="pill-text">{l.text}</span>
    {l.local&&<Laptop size={11} className="pill-icon"/>}
    {l.remote&&<Cloud size={12} className="pill-icon"/>}
    {l.local&&stashMark(stashesOf(l.local),'pill-stash')}
    {(()=>{const req=l.tag?undefined:l.local?requestFor(localBranches.find(x=>x.name===l.local)):l.remote?openRequests.get(l.remote):undefined;return req&&<span role="link" tabIndex={-1} className={`pill-pr ${req.draft?'draft':''}`} title={requestTitle(req)} onClick={e=>{e.stopPropagation();openRequest(req);}} onDoubleClick={e=>e.stopPropagation()}><GitPullRequest size={10}/>{req.number}</span>;})()}
  </span>;};

  // Operação parada: nome, rótulo da "sua versão" (no rebase, a base) e o que dá para fazer além de concluir.
  const op=s.merging,opKind:OpKind=op?.kind||'merge',opName=OP_NAME[opKind],oursLabel=op?.ours||s.branch||'HEAD';
  const opSkip=op&&opKind!=='merge'&&<button className="btn ghost sm" disabled={!!busy} title={opKind==='rebase'?t('Deixa este commit de fora e segue para o próximo'):t('Desiste deste commit sem mudar nada')} onClick={async()=>{const r=await action('operation-skip',{},t('Commit pulado.'));if(r?.output?.conflicts?.length)afterMerge(r,'');}}><SkipForward size={13}/>{t('Pular')}</button>;
  const opTitle=!op?'':opKind==='rebase'?(op.total?t('Rebase de {branch} sobre {onto} · commit {step} de {total}',{branch:op.branch||s.branch||'HEAD',onto:op.ours||'?',step:op.step||1,total:op.total}):t('Rebase de {branch} sobre {onto}',{branch:op.branch||s.branch||'HEAD',onto:op.ours||'?'})):opKind==='merge'?(op.source?`${op.source} → ${s.branch}`:subject(op.message)):`${opName} ${op.source||''} → ${s.branch}`;
  const diffView=choice&&<div className="diff-view">
    <div className="diff-head">
      <button className="btn ghost sm" onClick={()=>setChoice(null)}><ArrowLeft size={14}/>{t('Grafo')}</button>
      <FileCode2 size={14} className="muted"/><span className="diff-path" title={choice.path}>{choice.path}</span>
      <span className={`diff-kind ${choice.conflicted?'conflict':''}`}>{choice.conflicted?t('Em conflito'):choice.stash?'Stash':choice.sha?`Commit ${short(choice.sha)}`:choice.staged?t('No próximo commit'):t('Fora do próximo commit')}</span>
      {choice.conflicted&&<span className="diff-actions"><span className="muted small">{t('Arquivo inteiro:')}</span>
        <button className="btn ours sm" disabled={!!busy} onClick={()=>resolve(choice.path,'ours')} title={t('Fica a sua versão do arquivo inteiro, sem olhar trecho por trecho')}>{t('Usar a minha ({branch})',{branch:oursLabel})}</button>
        <button className="btn theirs sm" disabled={!!busy} onClick={()=>resolve(choice.path,'theirs')} title={t('Fica a versão recebida do arquivo inteiro, sem olhar trecho por trecho')}>{t('Usar a recebida')}</button>
      </span>}
    </div>
    {choice.conflicted?<ConflictResolver key={choice.path} path={choice.path} ours={oursLabel} theirs={s.merging?.source||t('recebida')} busy={!!busy} call={call}
      onResolve={(side,content)=>void resolve(choice.path,side,content)} onSettings={()=>onSettings('ai')} onToast={setToast} onError={setError}
      onRefresh={async()=>{await refresh();const next=conflicts.find(f=>f.path!==choice.path);setChoice(next?{path:next.path,staged:false,conflicted:true}:{path:choice.path,staged:true});}}
      openMenu={openMenu}/>
    :<DiffCode text={diff} conflicted={false}/>}
  </div>;

  // Painel de alterações: uma lista só, agrupada por pasta. A bolinha de cada arquivo diz se ele
  // entra no próximo commit (stage); o traço indica que só parte das alterações dele entra.
  const wipFiles=s.files.filter(f=>!f.conflicted);
  const allStaged=wipFiles.length>0&&wipFiles.every(f=>f.staged&&!f.unstaged);
  const toggleAll=()=>allStaged?action('unstage',{paths:staged.map(f=>f.path)},t('Todos os arquivos retirados do commit.')):action('stage',{paths:unstaged.map(f=>f.path)},t('Todos os arquivos no próximo commit.'));
  const wipRow=(f:FileState)=>{const on=f.staged&&!f.unstaged,part=f.staged&&f.unstaged;const st=statusLetter(f,on);const name=splitPath(f.path)[1];const activeRow=!!choice&&!choice.sha&&!choice.conflicted&&choice.path===f.path;return <div key={f.path} className={`file-row ${activeRow?'active':''}`} {...fileMenuHandlers({path:f.path,staged:on})}>
    <button className={`tick ${on?'on':part?'part':''}`} disabled={!!busy} aria-pressed={on} aria-label={on?t('Tirar {path} do próximo commit',{path:f.path}):t('Incluir {path} no próximo commit',{path:f.path})} title={on?t('No próximo commit. Clique para tirar (unstage)'):part?t('Só parte das alterações está no próximo commit. Clique para incluir o resto'):t('Clique para incluir no próximo commit (stage)')}
      onClick={()=>void(on?action('unstage',{paths:[f.path]},t('Arquivo retirado do commit.')):action('stage',{paths:[f.path]},t('Arquivo no próximo commit.')))}>{on?<Check size={11} strokeWidth={3.4}/>:part?<Minus size={11} strokeWidth={3.4}/>:null}</button>
    <span className={`st ${st.cls}`} title={t(st.title)}>{st.letter}</span>
    <button className="file-name" aria-haspopup="menu" title={f.oldPath?`${f.oldPath} → ${f.path}`:f.path} onClick={()=>setChoice({path:f.path,staged:on})}>{name}</button>
    <button className="file-act discard" title={t('Descartar as alterações de {path}',{path:f.path})} aria-label={t('Descartar {path}',{path:f.path})} disabled={!!busy||!!s.merging} onClick={()=>openDiscard([f.path])}><Trash2 size={13}/></button>
    {numstat(f)}
  </div>;};
  const canCommit=!busy&&(staged.length>0||!!s.merging)&&!!message.trim()&&!s.conflicted&&!!s.branch;
  const commitKey=(e:React.KeyboardEvent)=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();if(canCommit)void commit();}};
  const wipPanel=<div className="panel-body wip-panel">
    <div className="panel-head">
      <div className="panel-head-row"><h2>{t('Alterações')}</h2><span className="grow"/>{s.files.length>0&&<button className="pill-btn" disabled={!!busy||!!s.merging||conflicts.length>0||!s.head} onClick={openStash} title={t('Guardar as alterações num stash')}><Archive size={14}/>Stash</button>}</div>
      <span className="panel-sub">{(()=>{const v={n:s.files.length,branch:s.branch||t('HEAD destacado')};return !v.n?tx('Nada alterado em <b>{branch}</b>',v):v.n===1?tx('{n} arquivo em <b>{branch}</b>',v):tx('{n} arquivos em <b>{branch}</b>',v);})()}</span>
    </div>
    {wipFiles.length>0&&<div className="stage-bar">
      <button className={`tick ${allStaged?'on':staged.length?'part':''}`} disabled={!!busy} onClick={()=>void toggleAll()} aria-label={allStaged?t('Tirar todos do próximo commit'):t('Incluir todos no próximo commit')} title={allStaged?t('Tirar todos do próximo commit (unstage)'):t('Incluir todos no próximo commit (stage)')}>{allStaged?<Check size={11} strokeWidth={3.4}/>:staged.length?<Minus size={11} strokeWidth={3.4}/>:null}</button>
      <span className="stage-count">{tx('<b>{n} de {total}</b> <span>no próximo commit</span>',{n:staged.length,total:wipFiles.length},{span:c=><span>{c}</span>})}</span>
      <span className="grow"/>
      <button className="discard-all" disabled={!!busy||!!s.merging} onClick={()=>openDiscard(wipFiles.map(f=>f.path))} title={t('Descartar todas as alterações (dá para desfazer logo depois)')}><Trash2 size={13}/>{t('Descartar')}</button>
    </div>}
    <div className="wip-files">
      {s.merging&&<div className="merge-box"><div className="merge-box-title"><GitMerge size={14}/>{t('{op} em andamento',{op:opName})}</div><p>{opKind==='merge'?subject(s.merging.message):opTitle}</p><p className="muted">{!conflicts.length?(opKind==='rebase'?t('Todos os conflitos resolvidos. Clique em Continuar rebase.'):opKind==='merge'?t('Todos os conflitos resolvidos. Escreva a mensagem e conclua o merge.'):t('Todos os conflitos resolvidos. Revise a mensagem e conclua.')):conflicts.length===1?t('{n} arquivo em conflito. Resolva todos para concluir.',{n:1}):t('{n} arquivos em conflito. Resolva todos para concluir.',{n:conflicts.length})}</p>{s.waitingStash&&<p className="muted small wip-waiting"><Archive size={12}/>{t('Seu WIP está guardado no stash e volta quando o {op} for concluído ou abortado.',{op:opName.toLowerCase()})}</p>}<div className="merge-box-actions">{opSkip}<button className="btn danger sm" disabled={!!busy} onClick={abortOp}><X size={13}/>{t('Abortar {op}',{op:opName.toLowerCase()})}</button></div></div>}
      {conflicts.length>0&&<div className="dir-group conflict-group"><div className="dir-head"><TriangleAlert size={13}/><span>{t('Conflitos')}</span><span className="side-count">{conflicts.length}</span></div><div className="dir-card">{conflicts.map(f=>{const name=splitPath(f.path)[1];return <div key={'c'+f.path} className={`file-row ${choice?.conflicted&&choice.path===f.path?'active':''}`} {...fileMenuHandlers({path:f.path,staged:false,conflicted:true})}><span className="st st-conflict">!</span><button className="file-name" aria-haspopup="menu" title={f.path} onClick={()=>setChoice({path:f.path,staged:false,conflicted:true})}>{name}</button><button className="file-act" onClick={()=>setChoice({path:f.path,staged:false,conflicted:true})}>{t('Resolver')}</button></div>;})}</div></div>}
      {fileGroups(wipFiles,wipRow)}
      {!s.files.length&&<div className="files-clean"><Check size={20}/><b>{t('Nada pendente')}</b><span>{t('A área de trabalho está limpa.')}</span></div>}
    </div>
    <div className="commit-box">
      <div className="commit-card">
        <div className="commit-summary"><input placeholder={s.merging?(opKind==='merge'?t('Mensagem do merge'):t('Mensagem do commit')):t('Resumo do commit')} value={message} maxLength={300} onChange={e=>setMessage(e.target.value)} onKeyDown={commitKey} aria-label={t('Resumo do commit')}/>{!s.merging&&s.files.length>0&&<button className={`smart-inline ${smart.progress?'running':''}`} disabled={conflicts.length>0||(!!busy&&!smart.progress)} onClick={()=>void smartSuggest()} aria-label={smart.progress?t('Cancelar o Smart Commit'):'Smart Commit'} title={conflicts.length?t('Conclua o merge antes de usar o Smart Commit'):smart.progress?t('Analisando… clique para cancelar'):staged.length?t('Smart Commit: sugere a mensagem para o que está no próximo commit, ou um plano com vários commits'):t('Smart Commit: sugere a mensagem para as alterações, ou um plano com vários commits')}>{smart.progress?<LoaderCircle size={15} className="spinning"/>:<Sparkles size={15}/>}</button>}<span className={`counter ${message.length>72?'over':''}`} title={t('Resumos de até 72 caracteres aparecem inteiros na maioria das ferramentas')}>{message.length}/72</span></div>
        <textarea placeholder={t('Descrição (opcional)')} rows={3} value={description} maxLength={9500} onChange={e=>setDescription(e.target.value)} onKeyDown={commitKey} aria-label={t('Descrição do commit')}/>
      </div>
      <button className="commit-btn" disabled={!canCommit} onClick={commit} title={t('Ctrl+Enter também faz o commit')}><span>{busy==='commit'?t('Criando commit…'):s.merging?(s.conflicted?t('Resolva os conflitos primeiro'):opKind==='rebase'?t('Continuar rebase'):t('Concluir {op}',{op:opName.toLowerCase()})):staged.length?(staged.length===1?t('Commit de {n} arquivo',{n:1}):t('Commit de {n} arquivos',{n:staged.length})):t('Marque arquivos para o commit')}</span><span className="kbd-hint">Ctrl ↵</span></button>
      {!s.branch&&<p className="muted small">{t('HEAD destacado: crie uma branch antes de commitar.')}</p>}
    </div>
  </div>;

  const commitPanel=shownCommit&&<div className="panel-body">
    <div className="panel-head commit-head"><div className="commit-sha"><span>{shownCommit.parents.length>1?'Merge':'Commit'}</span><button title={t('Copiar hash')} onClick={()=>copy(shownCommit.sha)}><code>{short(shownCommit.sha)}</code><Copy size={11}/></button>{shownCommit.sha===s.head&&<span className="head-chip">HEAD</span>}</div><h2>{subject(shownCommit.message)}</h2>{shownCommit.message.includes('\n')&&<p key={shownCommit.sha} className="commit-body">{shownCommit.message.split('\n').slice(1).join('\n').trim()}</p>}
      {(()=>{const a=avatarOf(shownCommit),where=a?.profile?.startsWith('https://github.com/')?'GitHub':'Gravatar',face=<span className="avatar" style={{'--lane':color(layout.cols.get(shownCommit.sha)||0)} as CSSProperties}>{a?<img src={a.img} alt=""/>:initials(shownCommit.author)}</span>;
        // Com foto: a foto e o nome levam ao perfil no GitHub ou no Gravatar (abre no navegador).
        return <div className="author-line">{a?.profile?<a className="avatar-link" href={a.profile} target="_blank" rel="noreferrer" title={t('Abrir o perfil de {name} no {site}',{name:shownCommit.author,site:where})}>{face}</a>:face}<div><b>{a?.profile?<a className="author-profile" href={a.profile} target="_blank" rel="noreferrer" title={t('Abrir o perfil de {name} no {site}',{name:shownCommit.author,site:where})}>{shownCommit.author}<ExternalLink size={11}/></a>:shownCommit.author}</b><span>{fmt(shownCommit.date,true)}</span></div></div>;})()}
      <div className="parents">{t('pais:')} {shownCommit.parents.length?shownCommit.parents.map(p=><button key={p} disabled={!layout.cols.has(p)} onClick={()=>select(p,true)}><code>{short(p)}</code></button>):<span className="muted">{t('nenhum (commit inicial)')}</span>}</div>
      {(labels.get(shownCommit.sha)||[]).length>0&&<div className="commit-refs">{(labels.get(shownCommit.sha)||[]).map(l=><div key={l.key} className="commit-ref">{pill(l,-1)}{!l.tag&&!l.current&&<><button className="btn ghost xs" disabled={!!busy} onClick={()=>openSwitch(l.local||l.remote!)}>Checkout</button>{s.branch&&<button className="btn ghost xs" disabled={!!busy} onClick={()=>openMerge(l.local||l.remote!)}>{t('Merge em {branch}',{branch:s.branch})}</button>}</>}</div>)}</div>}
      <div className="commit-actions"><button className="btn ghost sm" disabled={!!busy} onClick={()=>openBranch(true)}><GitBranchPlus size={13}/>{t('Criar branch aqui')}</button><button className="btn ghost sm" disabled={!!busy} onClick={()=>openTag(shownCommit.sha,short(shownCommit.sha))}><Tag size={13}/>{t('Criar tag aqui')}</button></div>
    </div>
    <div className="seg panel-tabs" role="tablist"><button role="tab" aria-selected={tab==='files'} className={tab==='files'?'on':''} onClick={()=>setTab('files')}>{t('Arquivos')}{commitFiles&&!commitFiles.merge&&<span className="seg-count">{commitFiles.files.length}</span>}</button><button role="tab" aria-selected={tab==='info'} className={tab==='info'?'on':''} onClick={()=>setTab('info')}>{t('Detalhes')}</button></div>
    {tab==='files'?<div className="file-cards">{!commitFiles?<p className="files-empty">{t('Carregando…')}</p>:commitFiles.merge?<p className="files-empty">{t('Commit de merge. Selecione um dos pais para ver as alterações.')}</p>:fileGroups(commitFiles.files,f=><div key={f.path} className={`file-row ${choice?.sha===shownCommit.sha&&!choice.stash&&choice.path===f.path?'active':''}`} {...fileMenuHandlers({path:f.path,staged:false,sha:shownCommit.sha})}><span className="st st-mod">M</span><button className="file-name" aria-haspopup="menu" title={f.path} onClick={()=>setChoice({path:f.path,staged:false,sha:shownCommit.sha})}>{splitPath(f.path)[1]}</button>{numstat(f)}</div>)}</div>
    :<div className="info-grid"><span>Hash</span><code>{shownCommit.sha}</code><span>{t('Autor')}</span><span>{shownCommit.author}</span><span>{t('Data')}</span><span>{fmt(shownCommit.date,true)}</span><span>{t('Pais')}</span><span>{shownCommit.parents.map(short).join(', ')||'—'}</span></div>}
  </div>;

  const stashBlocked=!!s.merging||conflicts.length>0;
  const stashPanel=stashShown&&<div className="panel-body">
    <div className="panel-head commit-head"><div className="commit-sha"><span>Stash</span><button title={t('Copiar hash')} onClick={()=>copy(stashShown.sha)}><code>{stashLabel(stashShown)}</code><Copy size={11}/></button></div><h2>{stashShown.auto?t('WIP de {branch}',{branch:stashShown.branch||'HEAD'}):stashShown.message}</h2>
      <div className="stash-meta"><Archive size={12}/>{stashShown.branch?<>{tx('feito em <b>{branch}</b>',{branch:stashShown.branch})} · </>:null}{fmt(stashShown.date,true)}</div>
      {stashBlocked&&<p className="muted small">{s.merging?t('Há um merge em andamento: conclua ou aborte antes de aplicar.'):t('Resolva os conflitos atuais antes de aplicar.')}</p>}
      <div className="stash-actions">
        <button className="btn primary sm" disabled={!!busy||stashBlocked} onClick={()=>applyStash(stashShown,true)} title={t('Traz as alterações de volta para o WIP e apaga o stash')}><ArchiveRestore size={13}/>{busy==='stash-apply'?t('Aplicando…'):'Pop'}</button>
        <button className="btn ghost sm" disabled={!!busy||stashBlocked} onClick={()=>applyStash(stashShown,false)} title={t('Traz as alterações de volta e mantém o stash guardado')}><Download size={13}/>{t('Aplicar')}</button>
        <button className="btn ghost sm" disabled={!!busy} onClick={()=>openStashBranch(stashShown)} title={t('Cria uma branch no commit onde o stash foi feito e aplica o stash nela')}><GitBranchPlus size={13}/>{t('Branch')}</button>
        <button className="btn danger sm" disabled={!!busy} onClick={()=>dropStash(stashShown)} title={t('Apaga o stash (dá para desfazer logo depois)')}><Trash2 size={13}/>{t('Apagar')}</button>
      </div>
    </div>
    <div className="file-cards">{!stashFiles?<p className="files-empty">{t('Carregando…')}</p>:!stashFiles.length?<p className="files-empty">{t('Nenhum arquivo.')}</p>:fileGroups(stashFiles,f=><div key={f.path} className={`file-row ${choice?.stash&&choice.sha===stashShown.sha&&choice.path===f.path?'active':''}`} {...fileMenuHandlers({path:f.path,staged:false,sha:stashShown.sha,stash:true})}><span className={`st ${f.untracked?'st-add':'st-mod'}`} title={f.untracked?t('Arquivo novo'):t('Modificado')}>{f.untracked?'A':'M'}</span><button className="file-name" aria-haspopup="menu" title={f.path} onClick={()=>setChoice({path:f.path,staged:false,sha:stashShown.sha,stash:true})}>{splitPath(f.path)[1]}</button>{numstat(f)}</div>)}</div>
  </div>;

  const nonCurrentBranches=allBranches.filter(b=>b.name!==(into||s.branch));
  // Fast-forward só quando é possível e a pessoa escolheu. Não precisa de WIP limpo: no lugar (outra branch) ou --ff-only na atual.
  const mergeCanFF=!!preview&&preview.fastForward&&preview.incoming>0;
  const ffOk=mergeCanFF&&mergeMode==='ff';
  const mergeDirty=!ffOk&&s.files.some(f=>!f.untracked);
  const wipDirty=s.files.some(f=>!f.untracked);
  const wrapWip=(cmd:string)=>wipDirty?`git stash push -u -m "GitBriar: WIP de ${s.branch||'HEAD'}"\n${cmd}\ngit stash pop --index`:cmd;
  const pushCmd=s.upstream&&s.remote&&s.remote!=='.'?`git push ${s.remote} ${s.branch}`:`git push -u ${s.remotes.includes('origin')?'origin':s.remotes[0]||'origin'} ${s.branch}`;
  // Opacidade de cada commit no grafo: fora do filtro quase some; fora do HEAD fica esmaecido.
  // Fora da branch atual: linhas a 45%, ícones a 72% (o nome continua legível). Filtro ativo: 15%.
  const onBranch=(sha:string)=>!prefs.dimOffBranch||sha===WIP||reach.has(sha);
  const fade=(sha:string|undefined,off=.45)=>!sha?1:filtering&&!matches.has(sha)?.15:onBranch(sha)?1:off;

  return <div className={`app ${inWorktree?'in-worktree':''}`} hidden={!active}>
    {inWorktree&&<div className="wt-bar" role="status" title={inWorktree.path}><FolderGit2 size={14}/><span className="wt-bar-text">{tx('Você está na worktree <b>{name}</b>',{name:worktreeName(inWorktree)})}<span className="wt-bar-path">{tilde(inWorktree.path)}</span></span>
      {mainWorktree&&<button className="btn xs" disabled={!!busy} title={mainWorktree.path} onClick={()=>checkoutWorktree(mainWorktree,false)}><Undo2 size={12}/>{t('Voltar para o repositório principal')}</button>}</div>}
    {active&&smartOpen&&createPortal(<div className="backdrop sc-backdrop"><div className="sc-modal" role="dialog" aria-modal="true" aria-label="Smart Commit">
      <Suspense fallback={<div className="empty" role="status">{t('Carregando…')}</div>}><SmartCommitPanel root={root} sc={smart} branch={s.branch} modal onClose={()=>setSmartOpen(false)} onCommitted={()=>void refresh(false)} onSettings={()=>{setSmartOpen(false);onSettings('ai');}} onDone={smartFinished}/></Suspense>
    </div></div>,document.body)}
    {active&&smartDone&&!smartDoneOpen&&createPortal(<div className="sc-snack" role="status" onMouseEnter={()=>setSmartDoneHover(true)} onMouseLeave={()=>setSmartDoneHover(false)}>
      <button className="sc-snack-main" onClick={()=>setSmartDoneOpen(true)} title={t('Ver os commits criados')}>
        <span className="sc-snack-icon"><Check size={15}/></span>
        <span className="sc-snack-text"><b>{smartDone.done.length===1?t('{n} commit criado',{n:1}):t('{n} commits criados',{n:smartDone.done.length})}</b>
          <span>{smartDone.done[0]?.subject}{smartDone.done.length>1?' '+t('e mais {n}',{n:smartDone.done.length-1}):''}</span>
          {(smartDone.warnings.length>0||smartDone.remaining.length>0)&&<span className="sc-snack-note">{smartDone.warnings.length>0&&<TriangleAlert size={11}/>}{[smartDone.warnings.length>0?(smartDone.warnings.length===1?t('{n} aviso',{n:1}):t('{n} avisos',{n:smartDone.warnings.length})):'',smartDone.remaining.length>0?(smartDone.remaining.length===1?t('{n} arquivo continua no WIP',{n:1}):t('{n} arquivos continuam no WIP',{n:smartDone.remaining.length})):''].filter(Boolean).join(' · ')}</span>}
        </span>
        <ChevronRight size={15} className="sc-snack-chev"/>
      </button>
      <button className="sc-snack-close icon-btn" aria-label={t('Dispensar')} onClick={()=>setSmartDone(null)}><X size={14}/></button>
    </div>,document.body)}
    {active&&smartDone&&smartDoneOpen&&createPortal(<div className="backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setSmartDoneOpen(false);}}><div className="modal sc-result-modal" role="dialog" aria-modal="true" aria-label="Smart Commit">
      <button className="modal-close icon-btn" aria-label={t('Fechar')} onClick={()=>setSmartDoneOpen(false)}><X size={16}/></button>
      <Suspense fallback={null}><SmartCommitResult result={smartDone} closeLabel={t('Fechar')} onClose={()=>{setSmartDoneOpen(false);setSmartDone(null);}} onAnalyzeRest={()=>{setSmartDoneOpen(false);setSmartDone(null);setSmartOpen(true);}}/></Suspense>
    </div></div>,document.body)}
    {active&&slot&&createPortal(<>
      <button className="icon-btn round" title={t('Recarregar estado')} onClick={()=>refresh()} disabled={!!busy}><RefreshCw size={16}/></button>
      <button className="icon-btn round" title={t('Operações Git desta sessão')} onClick={()=>setDialog('operations')}><Terminal size={17}/>{s.audit.length>0&&<span className="dot-count">{s.audit.length}</span>}</button>
      <button className="icon-btn round" title={t('Ajuda')} onClick={()=>setDialog('help')}><CircleHelp size={17}/></button>
    </>,slot)}

    <div className={`body ${radarOpen||actionsOpen?'show-radar':''}`}>
      <aside className="sidebar glass">
        <button className="repo-card" onClick={onHome} title={`${s.root}\n${t('Abrir ou clonar outro repositório numa nova aba (Ctrl+T)')}`}>
          <span className="repo-card-icon"><Folder size={17}/></span>
          <span className="repo-card-text"><b>{h.repository}</b><span>{tilde(s.root)}</span></span>
          <ChevronsUpDown size={14} className="repo-card-chev"/>
        </button>
        <button className={`radar-nav ${actionsOpen?'on':''}`} aria-pressed={actionsOpen} onClick={()=>actionsOpen?setActionsOpen(false):openActions()}><Play size={16}/><span>{ciTitle(actions.view)}</span>{actions.view?.following&&<LoaderCircle size={13} className="spinning"/>}</button>
        <button className={`radar-nav ${radarOpen?'on':''}`} aria-pressed={radarOpen} onClick={()=>radarOpen?setRadarOpen(false):openRadar()}><Radar size={16}/>{t('Conflict Radar')}</button>
        <RunNav view={runner.view} here={mainCommand&&runAt(herePath,mainCommand.id)} open={runOpen} disabled={!!busy} onPlay={()=>mainCommand&&void runIn(mainCommand.id)} onStop={r=>void stopRun(r.id)} onToggle={()=>setRunOpen(v=>!v)} onConfigure={()=>openRunCommands(mainCommand?null:{path:herePath})}/>
        <label className="side-filter"><Search size={15}/><input placeholder={t('Filtrar branches')} value={sideFilter} onChange={e=>setSideFilter(e.target.value)}/>{sideFilter&&<button aria-label={t('Limpar filtro')} onClick={()=>setSideFilter('')}><X size={12}/></button>}</label>
        <div className="side-scroll">
          {otherWorktrees.length>0&&sideSection('worktrees','Worktrees',otherWorktrees.length,[...(goneWorktrees.length>1?[<button key="prune" className="side-prune" disabled={!!busy} onClick={()=>pruneWorktrees()} title={t('Remove o registro das worktrees cujas pastas foram apagadas (git worktree prune). As branches ficam.')}><Trash2 size={12}/>{t('Limpar {n} worktrees sem pasta',{n:goneWorktrees.length})}</button>]:[]),...otherWorktrees.filter(w=>`${w.path} ${w.branch||''}`.toLocaleLowerCase().includes(sf)).map(w=><div key={w.path} className={`side-stash side-worktree ${w.prunable?'gone':''}`} style={{'--lane':w.head?laneColor(w.head):OFF_GRAPH} as CSSProperties} onContextMenu={e=>worktreeMenu(e,w)}>
            <button className="side-stash-main" title={`${worktreeTitle(w)}\n${t('Clique: localizar no grafo · Duplo clique: checkout · Botão direito: mais opções')}`} onClick={()=>{if(w.head&&layout.cols.has(w.head)){setRadarOpen(false);setSmartOpen(false);select(w.head,true);}}} onDoubleClick={()=>checkoutWorktree(w)}><FolderGit2 size={13}/><span className="side-stash-text"><span className="side-stash-msg">{w.main?`${worktreeName(w)} · ${t('principal')}`:worktreeName(w)}</span><span className="side-stash-sub">{w.prunable?t('a pasta não existe mais'):w.branch?w.branch:w.head?t('HEAD destacado · {sha}',{sha:w.head.slice(0,7)}):'?'}</span></span></button>
            <span className="side-actions">{!w.prunable&&runner.view&&(()=>{const label=t('Rodar {name} nesta worktree',{name:mainCommand?commandName(mainCommand):t('um comando')});return <button title={label} aria-label={label} onClick={()=>playWorktree(w)}><Play size={12}/></button>;})()}{!w.prunable&&<button title={t('Checkout da worktree')} aria-label={t('Checkout da worktree')} disabled={!!busy} onClick={()=>checkoutWorktree(w)}><Laptop size={12}/></button>}{!w.main&&<button title={t('Converter worktree em branch…')} disabled={!!busy||!w.head} onClick={()=>openConvertWorktree(w)}><GitBranch size={12}/></button>}{w.prunable?<button title={t('Limpar registro da worktree')} disabled={!!busy||w.locked} onClick={()=>pruneWorktrees(w)}><Trash2 size={12}/></button>:<button title={t('Abrir worktree numa aba')} onClick={()=>onOpen(w.path)}><FolderOpen size={12}/></button>}</span>
          </div>)])}
          {sideSection('local','Local',localBranches.length,localBranches.filter(b=>b.name.toLocaleLowerCase().includes(sf)).map(branchItem))}
          {remotesGrouped.map(g=>sideSection('r:'+g.remote,g.remote,g.total,g.list.map(branchItem)))}
          {sideSection('tags','Tags',s.tags.length,s.tags.filter(tag=>tag.name.toLocaleLowerCase().includes(sf)).map(tag=><button key={tag.name} className="side-tag" style={{'--lane':laneColor(tag.sha)} as CSSProperties} title={`${tag.name}\n${t('Botão direito: push ou apagar')}`} onContextMenu={e=>tagMenu(e,tag.name,tag.sha)} onClick={()=>{if(layout.cols.has(tag.sha)){setRadarOpen(false);setSmartOpen(false);select(tag.sha,true);}}}><span className="lane-dot"/><span className="side-branch-name">{tag.name}</span></button>))}
          {sideSection('stashes','Stashes',s.stashes.length,s.stashes.length?s.stashes.filter(x=>x.message.toLocaleLowerCase().includes(sf)||(x.branch||'').toLocaleLowerCase().includes(sf)).map(x=><div key={x.sha} className={`side-stash ${stashSel===x.sha?'on':''}`} onContextMenu={e=>stashMenu(e,x)}>
            <button className="side-stash-main" title={`${stashLabel(x)}: ${x.message}${x.branch?'\n'+t('feito em {branch}',{branch:x.branch}):''}\n${fmt(x.date,true)}\n${t('Clique: opções · Botão direito: menu')}`} onClick={e=>{showStash(x);stashMenu(e,x);}}><Archive size={13}/><span className="side-stash-text"><span className="side-stash-msg">{x.auto?t('WIP de {branch}',{branch:x.branch||'HEAD'}):x.message}</span><span className="side-stash-sub">{x.branch||'?'} · {fmtRow(x.date)}</span></span></button>
            <span className="side-actions"><button title={t('Pop: aplicar e remover')} disabled={!!busy||stashBlocked} onClick={()=>applyStash(x,true)}><ArchiveRestore size={12}/></button><button title={t('Apagar')} disabled={!!busy} onClick={()=>dropStash(x)}><Trash2 size={12}/></button></span>
          </div>):<p className="side-empty">{t('Nenhum stash guardado')}</p>)}
        </div>
        <button className={`work-state ${s.files.length?'dirty':'clean'}`} disabled={!hasWip} onClick={()=>{setRadarOpen(false);setSmartOpen(false);select(WIP,true);}} title={hasWip?t('Ver as alterações'):undefined}><span className="work-dot"/>{!s.files.length?t('Área de trabalho limpa'):s.files.length===1?t('{n} alteração não commitada',{n:1}):t('{n} alterações não commitadas',{n:s.files.length})}</button>
      </aside>

      <main className="center" ref={centerRef}>
        {actionsOpen?<Suspense fallback={<div className="empty" role="status">{t('Carregando…')}</div>}><GitHubActionsPanel root={root} actions={actions} sha={actionsSha} initialRun={actionsRun} visible={active} onClose={()=>setActionsOpen(false)} onClearSha={()=>setActionsSha(null)}/></Suspense>:radarOpen?<Suspense fallback={<div className="empty" role="status">{t('Carregando…')}</div>}><ConflictRadarPanel root={root} radar={radar} branches={s.branches} selection={radarSelection}
          onSelect={setRadarSelection} onClose={()=>setRadarOpen(false)} onPrepare={row=>dropMerge(radarName(row.source),radarName(row.target))}/></Suspense>:<>
        <div className="main-head">
          <div className={`branch-pill ${s.branch&&dropOn===s.branch?'drop':''}`} {...(s.branch?dnd(s.branch,false):{})} title={t('Trocar de branch · solte uma branch aqui para ver merge, rebase e PR com a atual')}>
            <GitBranch size={16}/>
            <select aria-label={t('Trocar de branch')} value={s.branch||''} disabled={!!busy} onChange={e=>openSwitch(e.target.value)}>{!s.branch&&<option value="">{t('HEAD destacado')}</option>}<optgroup label="Local">{localBranches.map(b=><option key={b.name} value={b.name}>{b.name}</option>)}</optgroup>{remoteBranches.length>0&&<optgroup label={t('Remota')}>{remoteBranches.map(b=><option key={b.name} value={b.name}>{b.name}</option>)}</optgroup>}</select>
            <ChevronDown size={13} className="branch-pill-chev"/>
          </div>
          <span className="grow"/>
          <div className="actions-pill" role="toolbar" aria-label={t('Ações do repositório')}>
            {act(<ArrowDownToLine size={15}/>,'Pull',openPull,{badge:s.behind,disabled:!s.remotes.length,title:s.upstream?t('Trazer commits de {upstream}',{upstream:s.upstream}):t('A branch não acompanha um remoto')})}
            {act(<ArrowUpToLine size={15}/>,'Push',()=>setDialog(s.remotes.length?'push':'publish'),{badge:s.ahead,disabled:!s.branch,title:s.remotes.length?t('Enviar commits ao remoto'):t('Sem remoto: publicar no GitHub ou no GitLab')})}
            {act(<RefreshCw size={15} className={busy==='fetch'||(autoFetching&&!busy)?'spinning':''}/>,'Fetch',()=>action('fetch',{},t('Referências remotas atualizadas.')),{disabled:!s.remotes.length,title:t('Buscar novidades do remoto (git fetch --prune)')})}
            <span className="act-sep"/>
            {act(<GitBranchPlus size={15}/>,t('Branch'),()=>openBranch(false),{disabled:!s.head,iconOnly:true,title:t('Nova branch')})}
            {act(<GitMerge size={15}/>,'Merge',()=>openMerge(),{disabled:!s.branch||!!s.merging,iconOnly:true,title:t('Merge de outra branch')})}
            {act(<GitPullRequestCreate size={15}/>,forge==='gitlab'?'Merge request':'Pull request',()=>{if(s.branch)openPullRequest({source:s.branch});},{disabled:!s.branch||!s.remotes.length,iconOnly:true,title:!s.remotes.length?t('Sem remoto: publique o repositório primeiro'):forge==='gitlab'?t('Abrir merge request da branch atual'):t('Abrir pull request da branch atual')})}
            <span className="act-sep"/>
            {act(<Archive size={15}/>,'Stash',openStash,{iconOnly:true,disabled:!s.files.length||!!s.merging||conflicts.length>0||!s.head,title:s.files.length?t('Guardar as alterações do WIP num stash'):t('Stash: nada para guardar')})}
            {act(<ArchiveRestore size={15}/>,'Pop',()=>{if(s.stashes[0])void applyStash(s.stashes[0],true);},{iconOnly:true,badge:s.stashes.length,disabled:!s.stashes.length||!!s.merging||conflicts.length>0,title:s.stashes[0]?t('Pop: aplicar e remover o stash mais recente ({name})',{name:s.stashes[0].message}):t('Pop: nenhum stash guardado')})}
          </div>
        </div>
        {s.merging&&<div className={`merge-banner ${conflicts.length?'has-conflicts':'ready'}`}><span className="pulse"/><GitMerge size={15}/><span><b>{conflicts.length?t('Conflito no {op}',{op:opName.toLowerCase()}):t('Conflitos resolvidos')}</b> — {opTitle}. {!conflicts.length?(opKind==='rebase'?t('Clique em Continuar rebase no painel à direita.'):t('Escreva a mensagem no painel à direita e clique em Concluir {op}.',{op:opName.toLowerCase()})):conflicts.length===1?t('{n} arquivo esperando resolução. O repositório fica assim até alguém resolver ou abortar.',{n:1}):t('{n} arquivos esperando resolução. O repositório fica assim até alguém resolver ou abortar.',{n:conflicts.length})}</span><button className="btn ghost sm" onClick={()=>{setSelected(WIP);if(conflicts[0])setChoice({path:conflicts[0].path,staged:false,conflicted:true});}}>{t('Ver conflitos')}</button>{opSkip}<button className="btn danger sm" disabled={!!busy} onClick={()=>action('merge-abort',{},t('Merge abortado.'))}>{t('Abortar')}</button></div>}
        {diffView||<>
          <div className="graph-bar">
            <label className="search"><Search size={15}/><input ref={search} placeholder={t('Buscar mensagem, autor ou hash')} value={query} onChange={e=>setQuery(e.target.value)}/>{query?<button onClick={()=>setQuery('')} aria-label={t('Limpar busca')}><X size={12}/></button>:<kbd>/</kbd>}</label>
            <label className="pick"><span className="pick-label">{t('Destacar')}</span><select aria-label={t('Destacar branch')} value={highlight} onChange={e=>setHighlight(e.target.value)}><option value="all">{t('Todas')}</option>{allBranches.map(b=><option key={b.name} value={b.name}>{b.name}</option>)}</select><ChevronDown size={12} className="pick-chev"/></label>
            <label className="pick"><span className="pick-label">{t('Autores')}</span><select aria-label={t('Filtrar autor')} value={author} onChange={e=>setAuthor(e.target.value)}><option value="all">{t('Todos')}</option>{authors.map(a=><option key={a}>{a}</option>)}</select><ChevronDown size={12} className="pick-chev"/></label>
            {filtering&&<button className="btn ghost sm" onClick={reset}><X size={12}/>{t('Limpar')}</button>}
            <span className="grow"/>
            <span className="commit-count">{t('{n} commits',{n:realCommits.length})}</span>
            <div className="zoom"><button aria-label={t('Diminuir')} disabled={zoom<=.75} onClick={()=>setZoom(z=>Math.max(.75,z-.125))}><Minus size={12}/></button><button className="zoom-value" title={t('Voltar a 100% e ao topo')} onClick={()=>{setZoom(1);scroll.current?.scrollTo({top:0});}}>{Math.round(zoom*100)}%</button><button aria-label={t('Aumentar')} disabled={zoom>=1.5} onClick={()=>setZoom(z=>Math.min(1.5,z+.125))}><Plus size={12}/></button></div>
          </div>
          <div className="graph-head" style={{gridTemplateColumns:gridCols}}>{show.refs&&<span>{t('Branch / Tag')}{grip('refs','right')}</span>}<span>{t('Grafo')}{grip('g','right')}</span><span>{t('Mensagem')}</span>{show.ci&&<span className="actions-column">{grip('ci','left')}CI</span>}{show.au&&<span>{grip('au','left')}{t('Autor')}</span>}{show.dt&&<span>{grip('dt','left')}{t('Data')}</span>}{show.sha&&<span>{grip('sha','left')}SHA</span>}</div>
          <div className={`graph-scroll ${drag?'dnd-active':''}`} ref={scroll} tabIndex={0} aria-label={t('Histórico de commits')}>
            {!rows.length&&<div className="empty"><GitCommitHorizontal size={26}/><b>{t('Nenhum commit ainda.')}</b><p>{t('Marque arquivos e faça o primeiro commit.')}</p></div>}
            <div className="graph-stage" style={{height:rows.length*rowH}}>
              {rows.map((c,i)=>{const lane=layout.cols.get(c.sha)||0;const isWip=c.sha===WIP;const sel=isWip?showWip:c.sha===shownCommit?.sha;const ls=labels.get(c.sha)||[];const isHead=c.sha===s.head;return <div key={c.sha} data-sha={c.sha} role="button" tabIndex={-1}
                className={`row ${sel?'selected':''} ${matches.has(c.sha)?'':'dim'} ${onBranch(c.sha)?'on-head':''} ${isWip?'wip':''} ${isHead?'head':''}`}
                style={{top:i*rowH,height:rowH,gridTemplateColumns:gridCols,'--lane':color(lane)} as CSSProperties}
                onClick={()=>select(c.sha)} onContextMenu={e=>{if(!isWip)commitMenu(e,c);}}>
                {show.refs&&<span className={`refs ${ls.length>1?'multi':''} ${dragRow===c.sha?'open':''}`} onDragEnter={()=>{if(drag&&ls.length>1&&dragRow!==c.sha)setDragRow(c.sha);}} onDragLeave={e=>{if(dragRow===c.sha&&!e.currentTarget.contains(e.relatedTarget as Node))setDragRow(null);}}>{isWip?<span className="ref-pill wip-pill"><Pencil size={11}/><span className="pill-text">WIP</span></span>:<>{ls.slice(0,1).map(l=>pill(l,i))}{ls.length>1&&<span className="more">+{ls.length-1}</span>}
                  {ls.length>1&&<span className={`refs-pop ${i>=4&&i>=rows.length-4?'up':''}`} onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
                    <span className="refs-pop-title">{t('{n} referências neste commit · clique para fazer checkout',{n:ls.length})}</span>
                    {ls.map(l=>{const ref=l.local||l.remote;return <button key={l.key} type="button" {...(ref?dnd(ref):{})} className={`refs-pop-item ${l.current?'current':''} ${ref&&dropOn===ref?'drop':''}`} disabled={!!busy} aria-disabled={l.current||undefined} style={{'--lane':color(lane)} as CSSProperties}
                      title={ref?(l.current?t('{name} é a branch atual',{name:l.text}):t('Checkout de {branch} · arraste sobre outra branch para fazer merge',{branch:ref}))+(l.worktree?'\n'+worktreeTitle(l.worktree):''):l.worktree?worktreeTitle(l.worktree):`Tag ${l.text}`}
                      onContextMenu={e=>l.tag?tagMenu(e,l.text,l.sha):ref?branchMenu(e,ref):l.worktree&&worktreeMenu(e,l.worktree)}
                      onClick={e=>{if(l.current)return;if(ref)void openSwitch(ref);else if(l.worktree)checkoutWorktree(l.worktree);else select(l.sha,true);}}>
                      {l.current?<Check size={12}/>:l.tag?<Tag size={12}/>:l.local?<Laptop size={12}/>:l.remote?<Cloud size={12}/>:<FolderGit2 size={12}/>}
                      <span className="refs-pop-name">{l.text}</span>
                      {l.local&&l.remote&&<Cloud size={11} className="muted"/>}
                      {l.worktree&&ref&&<FolderGit2 size={11} className="muted"/>}
                      <span className="refs-pop-act">{l.current?t('atual'):ref||l.worktree?'checkout':'tag'}</span>
                    </button>;})}
                  </span>}</>}{(ls.length>0||isWip)&&<span className="ref-line"/>}</span>}
                <span/>
                <span className="msg">{isWip?<span className="wip-msg"><b>{s.merging?t('{op} em andamento',{op:opName}):s.files.length===1?t('{n} arquivo alterado',{n:1}):t('{n} arquivos alterados',{n:s.files.length})}</b><span className="wip-sub">· {s.merging?(s.files.length===1?t('{n} arquivo',{n:1}):t('{n} arquivos',{n:s.files.length})):t('{n} no próximo commit',{n:staged.length})}</span>{conflicts.length>0&&<span className="wip-conflict"><TriangleAlert size={11}/>{t('{n} em conflito',{n:conflicts.length})}</span>}</span>:<><span className="subject">{subject(c.message)}</span><RadarIndicator rows={radar.byCommit.get(c.sha)} open={openRadar}/></>}</span>
                {show.ci&&<span className="actions-cell" aria-label={t('Coluna CI/CD')}>{!isWip&&<ActionsIndicator actions={actions} sha={c.sha} remoteHead={s.branches.some(b=>b.remote&&b.sha===c.sha&&actions.view?.remotes.some(r=>r.repository===actions.view?.repository&&b.name.startsWith(r.name+'/')))} open={openActions}/>}</span>}
                {show.au&&<span className="author">{!isWip&&<><span className="mini-avatar">{photoOf(c)?<img src={photoOf(c)} alt=""/>:initials(c.author)}</span><span className="author-name">{c.author}</span></>}</span>}
                {show.dt&&<span className="date" title={isWip?undefined:fmt(c.date,true)}>{!isWip&&(prefs.dates==='relative'?fmtRel(c.date):fmtRow(c.date))}</span>}
                {show.sha&&<code className="sha">{!isWip&&short(c.sha)}</code>}
              </div>;})}
              <svg className="graph-svg" width={graphW} height={rows.length*rowH} style={{left:refW}} aria-hidden="true">
                <defs><clipPath id={clipId} clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath></defs>
                {show.refs&&rows.map((c,i)=>(labels.get(c.sha)?.length||c.sha===WIP)?<path key={'l'+c.sha} d={`M0 ${gy(i)}H${gx(layout.cols.get(c.sha)||0)}`} stroke={color(layout.cols.get(c.sha)||0)} strokeWidth="1.5" opacity={.75*fade(c.sha)} strokeDasharray={c.sha===WIP?'3 3':undefined}/>:null)}
                {layout.edges.map((e,k)=>{const y1=gy(e.fromRow),y2=e.dangling?y1+rowH*.8:gy(e.toRow);
                  return <path key={k} d={edgePath(gx(e.fromCol),y1,gx(e.via),gx(e.toCol),y2,cr)} fill="none" stroke={color(e.via)} strokeWidth={packed(e.via)?thin:2.25} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={e.dashed?'3 4':undefined} opacity={Math.min(fade(rows[e.fromRow]?.sha),e.dangling?1:fade(rows[e.toRow]?.sha))}/>;})}
                {rows.map((c,i)=>{const lane=layout.cols.get(c.sha)||0,cx=gx(lane),cy=gy(i),cl=color(lane),op=fade(c.sha,.72),wip=c.sha===WIP;
                  // Fundo opaco sob cada nó, fora do esmaecimento: a linha que passa por trás não aparece através do ícone.
                  const base=(r:number)=><circle cx={cx} cy={cy} r={r} fill={NODE_BG}/>;
                  const radarConflict=radar.byCommit.has(c.sha);
                  const halo=(r:number,w:number)=>!radarConflict&&c.sha===s.head&&<circle cx={cx} cy={cy} r={r} fill="none" stroke={cl} strokeWidth={w} opacity=".55"/>;
                  const warning=(r:number)=>radarConflict&&<circle className="radar-node-warning" cx={cx} cy={cy} r={Math.min(r,cx-1,graphW-cx-1)} fill="none"/>;
                  if(packed(lane))return <g key={c.sha}>{base(dotR+1.25)}<g opacity={op}>{halo(dotR+3,1.2)}<circle cx={cx} cy={cy} r={wip?dotR-.4:dotR} fill={wip?NODE_BG:cl} stroke={wip?cl:undefined} strokeWidth={.9}/></g>{warning(dotR+2.5)}</g>;
                  if(wip)return <g key={c.sha}>{base(ar-1)}<circle cx={cx} cy={cy} r={ar-1} fill="none" stroke={cl} strokeWidth="1.8" strokeDasharray="2.5 2.5" opacity={op}/></g>;
                  if(c.parents.length>1)return <g key={c.sha}>{base(5.75)}<g opacity={op}>{halo(ar+5,1.5)}<circle cx={cx} cy={cy} r={3.25} fill={cl}/></g>{warning(7)}</g>;
                  const ini=initials(c.author),photo=photoOf(c);
                  return <g key={c.sha}>{base(ar+2)}<g opacity={op}>{halo(ar+5,1.5)}{photo?<><image href={photo} x={cx-ar} y={cy-ar} width={2*ar} height={2*ar} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clipId})`}/><circle cx={cx} cy={cy} r={ar} fill="none" stroke={cl} strokeWidth="2"/></>
                    :<><circle cx={cx} cy={cy} r={ar} fill={cl+'38'} stroke={cl} strokeWidth="2"/><text x={cx} y={cy} dy=".35em" textAnchor="middle" fontSize={(ini.length>1?8:9.5)*Math.min(zoom,1.3)} fontWeight="700" fill="#F2F2F7">{ini}</text></>}</g>{warning(ar+3.5)}</g>;})}
              </svg>
            </div>
          </div>
        </>}
        </>}
        {/* Barra do Actions: só sobre o grafo (não no radar nem no painel do Actions) e se estiver ligada nas Configurações. */}
        {prefs.actionsBar&&!radarOpen&&!actionsOpen&&<Suspense fallback={null}><GitHubActionsProgress root={root} actions={actions} head={s.head} branch={s.branch} active={active} onOpen={openActions}/></Suspense>}
        {runOpen&&!!runner.view?.runs.length&&<RunDock root={root} runs={runner.view.runs} selected={runSelected} onSelect={setRunSelected} onStop={r=>void stopRun(r.id)} onRestart={r=>void runIn(r.command,r.path)} onRemove={r=>void removeRun(r.id)} onClose={()=>setRunOpen(false)} onCopy={text=>copy(text,t('Saída copiada.'))}/>}
        <footer className="statusbar"><span className="status-path" title={s.root}>{tilde(s.root)}</span><span>{s.upstream?<>↑{s.ahead} ↓{s.behind} · {s.upstream}</>:t('sem upstream')}</span><span>{autoFetching?t('buscando novidades no remoto…'):s.lastFetch?t('último fetch {date}',{date:fmtRow(s.lastFetch)}):t('fetch ainda não executado')}</span>{s.autoFetchError&&<span className="warn" title={t('O fetch automático falhou e tenta de novo em alguns minutos:\n{error}',{error:s.autoFetchError})}><TriangleAlert size={11}/>{t('fetch automático falhou')}</span>}<span className="grow"/><span>{updated?t('atualizado {time}',{time:new Date(updated).toLocaleTimeString(locale(),{hour:'2-digit',minute:'2-digit'})}):''}</span>{versionLabel}<span title={t('Servidor local em 127.0.0.1: nada sai do computador')}><LockKeyhole size={11}/>local</span></footer>
      </main>

      {!radarOpen&&!actionsOpen&&<aside className="panel glass">{stashPanel||(showWip?wipPanel:commitPanel)||<div className="panel-empty"><GitCommitHorizontal size={26}/><p>{t('Selecione um commit.')}</p></div>}</aside>}
    </div>

    {dialog&&<div className="backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)setDialog(null);}}><div className="modal" ref={modal} role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <button className="modal-close icon-btn" aria-label={t('Fechar')} disabled={!!busy} onClick={()=>setDialog(null)}><X size={16}/></button>
      {dialog==='branch'&&<form onSubmit={runBranch}><h2 id="dialog-title"><GitBranchPlus size={17}/>{t('Nova branch')}</h2><label className="field"><span>{t('Nome')}</span><input data-autofocus value={branchName} onChange={e=>setBranchName(e.target.value.replace(/\s/g,'-'))} placeholder={t('feature/minha-tarefa')} spellCheck={false} autoComplete="off"/></label>
        <div className="field"><span>{t('A partir de')}</span><label className="radio"><input type="radio" checked={branchFrom==='head'} onChange={()=>setBranchFrom('head')}/><span>{t('HEAD atual')} {s.branch&&<b>({s.branch} · {short(s.head||'')})</b>}</span></label>{shownCommit&&shownCommit.sha!==s.head&&<label className="radio"><input type="radio" checked={branchFrom==='selected'} onChange={()=>setBranchFrom('selected')}/><span>{t('Commit selecionado')} <b>{short(shownCommit.sha)}</b> <span className="muted">{subject(shownCommit.message).slice(0,40)}</span></span></label>}</div>
        <label className="check"><input type="checkbox" checked={branchCheckout} onChange={e=>setBranchCheckout(e.target.checked)}/>{t('Fazer checkout da nova branch')}</label>
        <pre className="cmd">{branchCheckout?`git switch -c ${branchName||`<${t('nome')}>`}`:`git branch ${branchName||`<${t('nome')}>`}`} {branchFrom==='selected'&&shownCommit?short(shownCommit.sha):''}</pre>
        <div className="modal-actions"><button type="button" className="btn ghost" onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn primary" type="submit" disabled={!!busy||!branchName.trim()}>{busy==='branch'?t('Criando…'):t('Criar branch')}</button></div></form>}
      {dialog==='merge'&&<><h2 id="dialog-title"><GitMerge size={17}/>{tx('Merge em <hl>{branch}</hl>',{branch:into||s.branch},{hl:c=><span className="hl">{c}</span>})}</h2><label className="field"><span>{t('Trazer as alterações de')}</span><select data-autofocus value={target} onChange={e=>setTarget(e.target.value)}><optgroup label="Local">{nonCurrentBranches.filter(b=>!b.remote).map(b=><option key={b.name} value={b.name}>{b.name}</option>)}</optgroup><optgroup label={t('Remota')}>{nonCurrentBranches.filter(b=>b.remote).map(b=><option key={b.name} value={b.name}>{b.name}</option>)}</optgroup></select></label>
        <div className="merge-flow"><span className="ref-pill" style={{'--lane':color(laneOfBranch(allBranches.find(b=>b.name===target)?.sha||'')??3)} as CSSProperties}><span className="pill-text">{target||'?'}</span></span><ChevronRight size={14}/><span className="ref-pill current" style={{'--lane':color(0)} as CSSProperties}><Check size={11} className="pill-check"/><span className="pill-text">{into||s.branch}</span></span></div>
        {ffOk&&preview?.inPlace&&<p className="note"><FastForward size={13}/><span>{tx('<b>{into}</b> só está atrás, na mesma linha: o GitBriar apenas a avança, sem checkout. Você continua em <b>{branch}</b> e o WIP não é tocado.',{into:preview.into,branch:s.branch||'HEAD'})}</span></p>}
        {!ffOk&&preview?.needsCheckout&&<p className="note"><Laptop size={13}/>{tx('O GitBriar faz checkout de <b>{into}</b> antes do merge.',{into:preview.into})}</p>}
        {preview?.intoRemote&&<p className="note"><Cloud size={13}/>{tx('{remote} é remota: o merge acontece na branch local <b>{into}</b>. Depois use <b>Push</b> para publicar.',{remote:into,into:preview.into})}</p>}
        <div className="preview">{previewError?<div className="inline-error">{previewError}</div>:!preview?<p className="muted">{t('Analisando…')}</p>:preview.incoming===0?<p className="ok"><Check size={14}/>{t('{into} já contém todos os commits de {branch}. Nada a integrar.',{into:preview.into,branch:preview.branch})}</p>:(()=>{const n=preview.incoming,count=n===1?t('{n} commit',{n}):t('{n} commits',{n}),files=preview.conflicts.length;
          return preview.fastForward?<p className="ok"><Check size={14}/>{count} · {ffOk?t('fast-forward, sem conflitos.'):t('merge sem conflitos, com commit de merge.')}</p>:(preview.hasConflicts||files>0)?<><p className="warn"><TriangleAlert size={14}/>{count} · <b>{!files?t('Conflitos detectados'):files===1?t('conflitos previstos em {n} arquivo:',{n:files}):t('conflitos previstos em {n} arquivos:',{n:files})}</b></p><ul className="conflict-list">{preview.conflicts.map(f=><li key={f}><code>{f}</code></li>)}</ul><p className="muted small">{t('Você poderá resolvê-los aqui depois do merge, ou abortar.')}</p></>:<p className="ok"><Check size={14}/>{count} · {t('merge automático, sem conflitos previstos.')}</p>;})()}</div>
        {mergeProtected&&<div className="pr-protected" role="note"><ShieldAlert size={15}/><div><b>{t('{branch} é protegida em {remote}.',{branch:mergeProtected.target,remote:mergeProtected.remote})}</b><span>{t('O merge acontece aqui, mas o push para {remote}/{branch} vai ser recusado. Leve as alterações de {source} por {kind}.',{branch:mergeProtected.target,remote:mergeProtected.remote,source:target,kind:forge==='gitlab'?t('merge request'):t('pull request')})}</span><button type="button" className="btn ghost sm" disabled={!!busy||!target} onClick={()=>openPullRequest({source:target,target:mergeProtected.target,protectedBranch:mergeProtected.target,remote:mergeProtected.remote,reason:'merge'})}><GitPullRequestCreate size={13}/>{prLabel()}</button></div></div>}
        {mergeCanFF&&<div className="field"><span>{t('Como integrar')}</span>
          <label className="radio"><input type="radio" checked={mergeMode==='merge'} onChange={()=>setMergeMode('merge')}/><span><b>Merge</b> <span className="muted">{t('— cria um commit de merge, que registra a integração no histórico')}</span></span></label>
          <label className="radio"><input type="radio" checked={mergeMode==='ff'} onChange={()=>setMergeMode('ff')}/><span><b>Fast-forward</b> <span className="muted">{t('— só avança {into} até {branch}, sem commit de merge',{into:preview!.into,branch:preview!.branch})}</span></span></label></div>}
        {mergeDirty&&<p className="note"><Archive size={13}/><span>{preview?.needsCheckout?tx('Seu WIP vai para um stash ligado a <b>{branch}</b> e volta quando você fizer checkout dela.',{branch:s.branch||'HEAD'}):tx('Seu WIP vai para um stash durante o merge e volta para o WIP em seguida (havendo conflito, quando o merge for concluído).')}</span></p>}
        <pre className="cmd">{ffOk&&preview?.inPlace?`git update-ref refs/heads/${preview.into} ${target}`:ffOk?`git merge --ff-only ${target}`:`${mergeDirty?`git stash push -u -m "GitBriar: WIP de ${s.branch||'HEAD'}"\n`:''}${preview?.needsCheckout?`git switch ${preview.into}\n`:''}git merge --no-ff --no-edit ${target}${mergeDirty&&!preview?.needsCheckout?'\ngit stash pop --index':''}`}</pre>
        <div className="modal-actions"><button className="btn ghost" onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn primary" disabled={!!busy||!target||!preview||!!previewError||conflicts.length>0||preview.incoming===0} onClick={runMerge}>{busy==='merge'?t('Integrando…'):ffOk?<><FastForward size={13}/>Fast-forward</>:(preview?.hasConflicts||preview?.conflicts.length)?t('Fazer merge e resolver conflitos'):t('Fazer merge')}</button></div></>}
      {dialog==='push'&&<><h2 id="dialog-title"><ArrowUpToLine size={17}/>{tx('Push de <hl>{branch}</hl>',{branch:s.branch},{hl:c=><span className="hl">{c}</span>})}</h2><p className="modal-text">{!s.upstream?t('A branch ainda não existe no remoto. Ela será criada e passará a ser acompanhada (upstream).'):s.ahead?(s.ahead===1?t('{n} commit será enviado para {upstream}.',{n:1,upstream:s.upstream}):t('{n} commits serão enviados para {upstream}.',{n:s.ahead,upstream:s.upstream})):t('Nenhum commit local novo em relação a {upstream} (desde o último fetch).',{upstream:s.upstream})}</p>{s.behind>0&&!diverged&&<div className="inline-error">{s.behind===1?t('O remoto tem {n} commit que você não tem. Faça pull primeiro.',{n:1}):t('O remoto tem {n} commits que você não tem. Faça pull primeiro.',{n:s.behind})}</div>}
        {diverged&&<><p className="note warn-note"><TriangleAlert size={13}/><span>{tx('<b>{branch}</b> e <b>{upstream}</b> divergiram: {ahead} só aqui, {behind} só no remoto. Se foi um rebase ou reset seu, use o push forçado. Se os commits do remoto são de outra pessoa, faça <b>Pull com merge</b>.',{branch:s.branch,upstream:s.upstream,ahead:s.ahead,behind:s.behind})}</span></p>
          <label className="check force-check"><input type="checkbox" checked={pushForce} onChange={e=>setPushForce(e.target.checked)}/><span>{(s.behind)===1?tx('<b>Push forçado (seguro)</b>: {upstream} passa a ser igual a {branch}. O commit que só está lá sai dela.',{upstream:s.upstream,branch:s.branch,n:s.behind}):tx('<b>Push forçado (seguro)</b>: {upstream} passa a ser igual a {branch}. Os {n} commits que só estão lá saem dela.',{upstream:s.upstream,branch:s.branch,n:s.behind})}</span></label></>}
        <pre className="cmd">{pushForce&&diverged?`git push --force-with-lease ${s.remote} ${s.branch}`:pushCmd}</pre><p className="muted small">{t('Usa a autenticação Git/SSH já configurada no computador. Só força o push se você pedir, e com proteção: se alguém enviou commits depois do seu último fetch, ele é recusado.')}</p>{pushBlocked&&<div className="pr-protected" role="note"><ShieldAlert size={15}/><div><b>{t('{branch} é protegida em {remote}.',{branch:pushBlocked.target,remote:pushBlocked.remote})}</b><span>{pushBlocked.source?t('Leve as alterações de {source} para {branch} por {kind}.',{source:pushBlocked.source,branch:pushBlocked.target,kind:forge==='gitlab'?t('merge request'):t('pull request')}):t('Nenhuma branch tem esses commits: o GitBriar cria uma a partir do commit atual e abre o {kind} dela para {branch}.',{branch:pushBlocked.target,kind:forge==='gitlab'?t('merge request'):t('pull request')})}</span><button type="button" className="btn primary sm" disabled={!!busy} onClick={pullRequestFromPush}><GitPullRequestCreate size={13}/>{prLabel()}</button></div></div>}<div className="modal-actions"><button className="btn ghost" onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className={`btn ${pushForce&&diverged?'danger-solid':'primary'}`} data-autofocus disabled={!!busy||(s.behind>0&&!(pushForce&&diverged))} onClick={runPush}>{busy==='push'?t('Enviando…'):pushForce&&diverged?t('Push forçado'):'Push'}</button></div></>}
      {dialog==='force-push'&&(()=>{const b=localBranches.find(x=>x.name===forceBranch);if(!b?.upstream)return null;const remote=b.upstream.slice(0,b.upstream.length-(b.upstream.split('/').pop()||'').length-1)||'origin';return <><h2 id="dialog-title" className="danger-title"><ArrowUpToLine size={17}/>{tx('Push forçado de <hl>{branch}</hl>',{branch:b.name},{hl:c=><span className="hl">{c}</span>})}</h2>
        <p className="note warn-note"><TriangleAlert size={13}/><span>{tx('<b>{branch}</b> e <b>{upstream}</b> divergiram: {ahead} só aqui, {behind} só no remoto. Se foi um rebase ou reset seu, use o push forçado. Se os commits do remoto são de outra pessoa, faça <b>Pull com merge</b>.',{branch:b.name,upstream:b.upstream,ahead:b.ahead||0,behind:b.behind||0})}</span></p>
        <p className="modal-text">{(b.behind||0)===1?tx('<b>Push forçado (seguro)</b>: {upstream} passa a ser igual a {branch}. O commit que só está lá sai dela.',{upstream:b.upstream,branch:b.name,n:b.behind||0}):tx('<b>Push forçado (seguro)</b>: {upstream} passa a ser igual a {branch}. Os {n} commits que só estão lá saem dela.',{upstream:b.upstream,branch:b.name,n:b.behind||0})}</p>
        <pre className="cmd">{`git push --force-with-lease ${remote} ${b.name}`}</pre>
        <p className="muted small">{t('Usa a autenticação Git/SSH já configurada no computador. Só força o push se você pedir, e com proteção: se alguém enviou commits depois do seu último fetch, ele é recusado.')}</p>
        <div className="modal-actions"><button className="btn ghost" data-autofocus onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn danger-solid" disabled={!!busy} onClick={runForceBranch}>{busy==='push-branch'?t('Enviando…'):t('Push forçado')}</button></div></>;})()}
      {dialog==='pull-request'&&prRequest&&<PullRequest key={JSON.stringify(prRequest)} root={root} request={prRequest} busy={busy==='pull-request'} run={runPullRequest} onCancel={()=>setDialog(null)}/>}
      {dialog==='publish'&&<Publish root={root} branch={s.branch} hasCommits={!!s.head} busy={busy==='publish/github'||busy==='publish/gitlab'} onPublish={runPublish} onCancel={()=>setDialog(null)} onSettings={()=>{setDialog(null);onSettings('ai');}}/>}
      {dialog==='pull'&&<><h2 id="dialog-title"><ArrowDownToLine size={17}/>{tx('Pull em <hl>{branch}</hl>',{branch:s.branch},{hl:c=><span className="hl">{c}</span>})}</h2><p className="modal-text">{!s.upstream?t('Esta branch não acompanha um remoto. Faça push primeiro.'):s.ahead&&s.behind?t('Históricos divergentes: {ahead} commits locais e {behind} remotos. É preciso um merge.',{ahead:s.ahead,behind:s.behind}):s.behind?(s.behind===1?t('{n} commit remoto para trazer de {upstream}.',{n:1,upstream:s.upstream}):t('{n} commits remotos para trazer de {upstream}.',{n:s.behind,upstream:s.upstream})):t('Nada novo conhecido em {upstream}. O pull também consulta o remoto.',{upstream:s.upstream})}</p>
        <label className="radio"><input type="radio" checked={pullMode==='ff'} onChange={()=>setPullMode('ff')}/><span><b>{t('Somente fast-forward')}</b> <span className="muted">{t('— seguro, falha se houver divergência')}</span></span></label>
        <label className="radio"><input type="radio" checked={pullMode==='merge'} onChange={()=>setPullMode('merge')}/><span><b>{t('Pull com merge')}</b> <span className="muted">{t('— integra commits divergentes; pode gerar conflitos')}</span></span></label>
        {wipDirty&&<p className="note"><Archive size={13}/><span>{t('Seu WIP vai para um stash durante a operação e volta em seguida (havendo conflito, quando ela for concluída).')}</span></p>}
        <pre className="cmd">{wrapWip(pullMode==='ff'?'git pull --ff-only':'git pull --no-rebase --no-edit')}</pre>
        <div className="modal-actions"><button className="btn ghost" onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn primary" data-autofocus disabled={!!busy||!s.upstream} onClick={runPull}>{busy==='pull'?t('Atualizando…'):'Pull'}</button></div></>}
      {dialog==='tag'&&tagTarget&&(()=>{const name=tagName.trim();const exists=s.tags.some(t=>t.name===name);const r=mainRemote();const suggestion=nextTag(s.lastTag,s.tags.map(t=>t.name));return <form onSubmit={runTag}><h2 id="dialog-title"><Tag size={17}/>{tx('Nova tag em <hl>{name}</hl>',{name:tagTarget.label},{hl:c=><span className="hl">{c}</span>})}</h2>
        <label className="field"><span>{t('Nome')}</span><input data-autofocus value={tagName} onChange={e=>setTagName(e.target.value.replace(/\s/g,''))} placeholder="v1.0.0" spellCheck={false} autoComplete="off"/></label>
        {s.lastTag?<p className="muted small tag-hint">{tx('Última tag criada: <code>{tag}</code>',{tag:s.lastTag})}{name!==suggestion&&!exists&&<> · <button type="button" className="linkish" onClick={()=>setTagName(suggestion)}>{t('usar {tag}',{tag:suggestion})}</button></>}</p>:<p className="muted small tag-hint">{t('Ainda não há tags neste repositório.')}</p>}
        {exists&&<div className="inline-error">{(()=>{const v={name,suggestion:<button type="button" className="linkish" onClick={()=>setTagName(suggestion)}>{suggestion}</button>};return name===s.lastTag?tx('A tag {name} já existe (é a última criada). Mude o nome, por exemplo {suggestion}.',v):tx('A tag {name} já existe. Mude o nome, por exemplo {suggestion}.',v);})()}</div>}
        <label className="field"><span>{t('Mensagem')} <span className="muted">{t('(opcional: com mensagem vira tag anotada)')}</span></span><input value={tagMessage} maxLength={500} onChange={e=>setTagMessage(e.target.value)} placeholder={t('Versão {version}',{version:name.replace(/^v/,'')||'…'})}/></label>
        <label className="check"><input type="checkbox" checked={tagPush&&!!r} disabled={!r} onChange={e=>setTagPush(e.target.checked)}/>{r?tx('Enviar a tag para <b>{remote}</b> (push) logo depois de criar',{remote:r}):t('Enviar a tag para o remoto (push) logo depois de criar')}</label>
        <pre className="cmd">{`git tag ${tagMessage.trim()?'-a -m "…" ':''}${name||`<${t('nome')}>`} ${short(tagTarget.sha)}`}{tagPush&&r?`\ngit push ${r} refs/tags/${name||`<${t('nome')}>`}`:''}</pre>
        <div className="modal-actions"><button type="button" className="btn ghost" onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn primary" type="submit" disabled={!!busy||!name||exists}>{busy==='tag'?t('Criando…'):tagPush&&r?t('Criar tag e enviar'):t('Criar tag')}</button></div></form>;})()}
      {dialog==='delete-branch'&&delBranch&&(()=>{const r=delBranch.remote?remoteOf(delBranch.remote):'';const rn=delBranch.remote?delBranch.remote.slice(r.length+1):'';const loc=delBranch.scope!=='remote',rem=delBranch.scope!=='local';return <><h2 id="dialog-title" className="danger-title"><Trash2 size={17}/>{delBranch.scope==='local'?t('Apagar branch local'):delBranch.scope==='remote'?t('Apagar branch no remoto'):t('Apagar branch local e no remoto')}</h2>
        <ul className="conflict-list discard-list">{loc&&<li><Laptop size={13}/><code>{delBranch.local}</code><span className="muted">{t('local, só neste computador')}</span></li>}{rem&&<li><Cloud size={13}/><code>{delBranch.remote}</code><span className="muted">{t('no servidor, some para todo o time')}</span></li>}</ul>
        {rem&&<p className="modal-text">{t('Quem já tem essa branch continua com a cópia local, mas ela deixa de existir em {remote}.',{remote:r})}</p>}
        <label className="check"><input type="checkbox" checked={delForce} onChange={e=>setDelForce(e.target.checked)}/>{t('Apagar mesmo assim, ainda que os commits dela não estejam em nenhuma outra branch')}</label>
        <pre className="cmd">{[rem&&`git push ${r} --delete ${rn}`,loc&&`git branch -D ${delBranch.local}`].filter(Boolean).join('\n')}</pre>
        <div className="modal-actions"><button className="btn ghost" data-autofocus onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn danger-solid" disabled={!!busy} onClick={runDeleteBranch}><Trash2 size={13}/>{busy==='branch-delete'?t('Apagando…'):t('Apagar')}</button></div></>;})()}
      {dialog==='delete-tag'&&delTag&&(()=>{const r=mainRemote();return <><h2 id="dialog-title" className="danger-title"><Trash2 size={17}/>{tx('Apagar a tag <hl>{name}</hl>',{name:delTag.name},{hl:c=><span className="hl">{c}</span>})}</h2>
        <ul className="conflict-list discard-list">{delTag.local&&<li><Laptop size={13}/><code>{delTag.name}</code><span className="muted">{t('local, só neste computador')}</span></li>}{delTag.remote&&<li><Cloud size={13}/><code>{delTag.name}</code><span className="muted">{t('no {remote}, some para todo o time',{remote:r})}</span></li>}</ul>
        {!delTag.local&&<p className="modal-text">{t('A tag continua aqui. Dá para enviar de novo depois com Push.')}</p>}
        <pre className="cmd">{[delTag.remote&&`git push ${r} --delete refs/tags/${delTag.name}`,delTag.local&&`git tag -d ${delTag.name}`].filter(Boolean).join('\n')}</pre>
        <div className="modal-actions"><button className="btn ghost" data-autofocus onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn danger-solid" disabled={!!busy} onClick={runDeleteTag}><Trash2 size={13}/>{busy==='tag-delete'?t('Apagando…'):t('Apagar')}</button></div></>;})()}
      {dialog==='reset-remote'&&resetInfo?.branch&&(()=>{const p=resetInfo,branch=p.branch!,to=p.to,blocked=!!p.dirty||!!p.merging;return <><h2 id="dialog-title" className="danger-title"><RotateCcw size={17}/>{tx('Voltar <hl>{branch}</hl> para {to}',{branch,to},{hl:c=><span className="hl">{c}</span>})}</h2>
        <p className="modal-text">{p.ahead===1?t('{branch} tem {n} commit que não está em {to}. Ao voltar para a origem, ele sai da branch e os arquivos ficam iguais aos de {to}.',{branch,n:1,to}):t('{branch} tem {n} commits que não estão em {to}. Ao voltar para a origem, eles saem da branch e os arquivos ficam iguais aos de {to}.',{branch,n:p.ahead,to})}{p.behind>0&&' '+(p.behind===1?t('Também traz {n} commit novo de {to}.',{n:1,to}):t('Também traz {n} commits novos de {to}.',{n:p.behind,to}))}</p>
        <ul className="conflict-list discard-list reset-list">{p.commits.map(c=><li key={c.sha}><GitCommitHorizontal size={13}/><code>{c.sha.slice(0,7)}</code><span>{c.subject}</span></li>)}{p.ahead>p.commits.length&&<li className="muted">{t('e mais {n}…',{n:p.ahead-p.commits.length})}</li>}</ul>
        {p.merging?<div className="inline-error">{t('Conclua ou aborte o merge em andamento primeiro.')}</div>:p.dirty&&<div className="inline-error">{t('Há alterações não commitadas. Descarte ou guarde no stash antes de voltar {branch} para {to}.',{branch,to})}</div>}
        <p className="muted small"><Undo2 size={12}/> {t('Dá para desfazer logo depois pelo aviso que aparece embaixo. Arquivos novos (não rastreados) não são mexidos.')}</p>
        <div className="modal-actions"><button className="btn ghost" data-autofocus onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button>{!p.current&&<button className="btn ghost" disabled={!!busy||blocked} onClick={checkoutOnly} title={t('Troca para {branch} sem descartar nada',{branch})}>{t('Só checkout')}</button>}<button className="btn danger-solid" disabled={!!busy||blocked} onClick={runResetRemote}><RotateCcw size={13}/>{busy==='reset-to-remote'?t('Voltando…'):t('Voltar para {to}',{to})}</button></div></>;})()}
      {dialog==='discard'&&<><h2 id="dialog-title" className="danger-title"><Trash2 size={17}/>{discardPaths.length===1?t('Descartar alterações do arquivo'):t('Descartar alterações de {n} arquivos',{n:discardPaths.length})}</h2><p className="modal-text">{discardPaths.length===1?t('O arquivo volta a ficar como no último commit. Arquivos novos são removidos e arquivos apagados voltam. Vale tanto para o que já está marcado para o commit quanto para o resto.'):t('Os arquivos voltam a ficar como no último commit. Arquivos novos são removidos e arquivos apagados voltam. Vale tanto para o que já está marcado para o commit quanto para o resto.')}</p><ul className="conflict-list discard-list">{discardPaths.slice(0,12).map(p=>{const f=s.files.find(x=>x.path===p);const st=f?statusLetter(f,!f.unstaged):null;return <li key={p}>{st&&<span className={`st ${st.cls}`} title={t(st.title)}>{st.letter}</span>}<code>{p}</code></li>;})}{discardPaths.length>12&&<li className="muted">{t('e mais {n}…',{n:discardPaths.length-12})}</li>}</ul><p className="muted small"><Undo2 size={12}/> {t('Dá para desfazer logo depois pelo aviso que aparece embaixo. As alterações também ficam guardadas no stash do Git como "GitBriar: descartado…".')}</p><div className="modal-actions"><button className="btn ghost" data-autofocus onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn danger-solid" disabled={!!busy} onClick={runDiscard}><Trash2 size={13}/>{busy==='discard'?t('Descartando…'):t('Descartar')}</button></div></>}
      {dialog==='operations'&&<><h2 id="dialog-title"><Terminal size={17}/>{t('Operações Git desta sessão')}</h2><div className="audit">{s.audit.length?s.audit.map((a,i)=><div className="audit-entry" key={a.date+i}><span className={a.success?'plus':'minus'}>{a.success?'ok':t('falhou')} · {new Date(a.date).toLocaleTimeString(locale())}</span><code>{a.command}</code>{a.output&&<pre>{a.output}</pre>}</div>):<p className="muted">{t('Nenhuma operação executada ainda.')}</p>}</div></>}
      {dialog==='stash'&&<form onSubmit={runStash}><h2 id="dialog-title"><Archive size={17}/>{t('Guardar no stash')}</h2><p className="modal-text">{tx('As alterações saem do WIP e ficam guardadas. Depois é só dar <b>Pop</b> (ou clicar no stash na lateral) para trazê-las de volta, nesta ou em outra branch.')}</p>
        <label className="field"><span>{t('Mensagem (opcional)')}</span><input data-autofocus value={stashMsg} maxLength={300} onChange={e=>setStashMsg(e.target.value)} placeholder={`WIP em ${s.branch||'HEAD'}`} autoComplete="off"/></label>
        <label className="check"><input type="checkbox" checked={stashStaged} disabled={!staged.length} onChange={e=>setStashStaged(e.target.checked)}/>{t('Só o que está marcado para o próximo commit ({n})',{n:staged.length})}</label>
        <label className="check"><input type="checkbox" checked={stashUntracked&&!stashStaged} disabled={stashStaged} onChange={e=>setStashUntracked(e.target.checked)}/>{t('Incluir arquivos novos (não rastreados)')}</label>
        <div className="modal-actions"><button type="button" className="btn ghost" onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button type="submit" className="btn primary" disabled={!!busy}><Archive size={13}/>{busy==='stash-push'?t('Guardando…'):t('Guardar')}</button></div></form>}
      {dialog==='stash-branch'&&stashTarget&&<form onSubmit={runStashBranch}><h2 id="dialog-title"><GitBranchPlus size={17}/>{t('Branch a partir do stash')}</h2><p className="modal-text">{tx('Cria a branch no commit em que <b>{name}</b> foi feito, troca para ela e aplica o stash ali, sem conflito. O stash é removido em seguida.',{name:stashTarget.message})}</p>
        <label className="field"><span>{t('Nome')}</span><input data-autofocus value={branchName} onChange={e=>setBranchName(e.target.value.replace(/\s/g,'-'))} placeholder={t('feature/do-stash')} spellCheck={false} autoComplete="off"/></label>
        {s.files.some(f=>!f.untracked)&&<div className="inline-error">{t('Há alterações no WIP. Faça commit ou stash delas antes.')}</div>}
        <div className="modal-actions"><button type="button" className="btn ghost" onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button type="submit" className="btn primary" disabled={!!busy||!branchName.trim()||s.files.some(f=>!f.untracked)}>{busy==='stash-branch'?t('Criando…'):t('Criar branch')}</button></div></form>}
      {dialog==='rebase'&&(()=>{const p=rebasePreview,why=blockedWhy(),onto=allBranches.find(b=>b.name===rebaseOnto),hl={hl:(c:ReactNode)=><span className="hl">{c}</span>},nothing=!!p&&p.incoming===0;return <><h2 id="dialog-title"><GitPullRequestArrow size={17}/>{tx('Rebase de <hl>{branch}</hl> sobre <hl>{onto}</hl>',{branch:s.branch,onto:rebaseOnto},hl)}</h2>
        <p className="modal-text">{tx('Os commits que só existem em <b>{branch}</b> são reaplicados, um a um, em cima de <b>{onto}</b>. O histórico fica em linha reta, sem commit de merge.',{branch:s.branch,onto:rebaseOnto})}</p>
        <div className="merge-flow"><span className="ref-pill current" style={{'--lane':laneColor(s.head||'')} as CSSProperties}><Check size={11} className="pill-check"/><span className="pill-text">{s.branch}</span></span><ChevronRight size={14}/><span className="ref-pill" style={{'--lane':laneColor(onto?.sha||'')} as CSSProperties}><span className="pill-text">{rebaseOnto}</span></span></div>
        <div className="preview">{rebaseError?<div className="inline-error">{rebaseError}</div>:!p?<p className="muted">{t('Analisando…')}</p>:nothing?<p className="ok"><Check size={14}/>{t('{branch} já contém {onto}: não há nada para reaplicar.',{branch:p.branch,onto:p.onto})}</p>:!p.replay?<p className="ok"><Check size={14}/>{t('{branch} não tem commits próprios: o rebase só a avança até {onto}.',{branch:p.branch,onto:p.onto})}</p>:<>
          <p className={p.conflicts.length?'warn':'ok'}>{p.conflicts.length?<TriangleAlert size={14}/>:<Check size={14}/>}{p.replay===1?t('{n} commit será reaplicado',{n:1}):t('{n} commits serão reaplicados',{n:p.replay})} · {p.incoming===1?t('{n} commit novo de {onto}',{n:1,onto:p.onto}):t('{n} commits novos de {onto}',{n:p.incoming,onto:p.onto})}</p>
          {p.conflicts.length>0?<><p className="muted small">{t('Conflitos prováveis em:')}</p><ul className="conflict-list">{p.conflicts.map(f=><li key={f}><code>{f}</code></li>)}</ul><p className="muted small"><span>{tx('O rebase para em cada commit com conflito: resolva no painel e clique em <b>Continuar rebase</b>, pule o commit ou aborte.')}</span></p></>:<p className="muted small">{t('Nenhum conflito previsto.')}</p>}</>}</div>
        {!!p?.published&&!nothing&&<p className="note warn-note"><TriangleAlert size={13}/><span>{p.published===1?tx('<b>{n} desses commits já está no remoto.</b> O rebase cria commits novos no lugar dele: depois, o push normal será recusado e será preciso um <b>push forçado</b> (o Push oferece, com proteção). Em branch compartilhada, prefira o merge.',{n:1}):tx('<b>{n} desses commits já estão no remoto.</b> O rebase cria commits novos no lugar deles: depois, o push normal será recusado e será preciso um <b>push forçado</b> (o Push oferece, com proteção). Em branch compartilhada, prefira o merge.',{n:p.published})}</span></p>}
        {why&&<div className="inline-error">{why}</div>}
        {!why&&wipDirty&&<p className="note"><Archive size={13}/><span>{t('Seu WIP vai para um stash durante a operação e volta em seguida (havendo conflito, quando ela for concluída).')}</span></p>}
        <pre className="cmd">{wrapWip(`git rebase ${rebaseOnto}`)}</pre>
        <div className="modal-actions"><button className="btn ghost" onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn primary" data-autofocus disabled={!!busy||!p||!!rebaseError||!!why||nothing} onClick={runRebase}>{busy==='rebase'?t('Reaplicando…'):p?.conflicts.length?t('Fazer rebase e resolver conflitos'):t('Fazer rebase')}</button></div></>;})()}
      {dialog==='reset'&&resetTarget&&(()=>{const dirty=s.files.filter(f=>!f.untracked).length,keep=ancestors(resetTarget.sha,realCommits),lost=s.head?[...ancestors(s.head,realCommits)].filter(x=>!keep.has(x)).length:0;return <><h2 id="dialog-title" className="danger-title"><RotateCcw size={17}/>{tx('Reset hard de <hl>{branch}</hl> para <hl>{sha}</hl>',{branch:s.branch,sha:resetTarget.label},{hl:c=><span className="hl">{c}</span>})}</h2>
        <p className="modal-text">{t('{branch} passa a apontar para {sha}, e os arquivos ficam exatamente como nesse commit.',{branch:s.branch||'HEAD',sha:resetTarget.label})}</p>
        {(lost>0||dirty>0)&&<ul className="conflict-list discard-list">
          {lost>0&&<li><GitCommitHorizontal size={13}/><span>{lost===1?t('{n} commit sai de {branch}',{n:1,branch:s.branch||'HEAD'}):t('{n} commits saem de {branch}',{n:lost,branch:s.branch||'HEAD'})}</span><span className="muted">{t('dá para desfazer logo depois')}</span></li>}
          {dirty>0&&<li><Archive size={13}/><span>{dirty===1?t('{n} arquivo alterado no WIP',{n:1}):t('{n} arquivos alterados no WIP',{n:dirty})}</span><span className="muted">{t('vai para um stash antes')}</span></li>}
        </ul>}
        <p className="muted small">{tx('Prefere não perder nada? Use <b>Soft</b> (o que sai fica no próximo commit) ou <b>Mixed</b> (fica no WIP).')}</p>
        <pre className="cmd">{dirty?'git stash push\n':''}git reset --hard {short(resetTarget.sha)}</pre>
        <div className="modal-actions"><button className="btn ghost" data-autofocus onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn danger-solid" disabled={!!busy} onClick={()=>resetTo(resetTarget.sha,'hard')}><RotateCcw size={13}/>{busy==='reset'?t('Aplicando…'):'Reset hard'}</button></div></>;})()}
      {dialog==='run-commands'&&runner.view&&<RunCommands view={runner.view} runAfter={!!runAfter} onSave={saveRunCommands} onCancel={()=>setDialog(null)}/>}
      {dialog==='worktree-convert'&&wtConv&&(()=>{const w=wtConv,name=wtBranch.trim(),detached=!w.branch,branch=w.branch||name,taken=detached&&!!name&&localBranches.some(b=>b.name===name);
        const cmds=[detached&&(w.prunable?`git branch ${name||`<${t('nome')}>`} ${w.head?.slice(0,7)}`:`git -C ${JSON.stringify(w.path)} switch -c ${name||`<${t('nome')}>`}`),wtRemove&&w.files>0&&`git -C ${JSON.stringify(w.path)} stash push --include-untracked`,wtRemove&&`git worktree remove ${JSON.stringify(w.path)}`].filter(Boolean);
        return <form onSubmit={runConvertWorktree}><h2 id="dialog-title"><FolderGit2 size={17}/>{t('Converter worktree em branch')}</h2>
        <ul className="conflict-list discard-list"><li><FolderGit2 size={13}/><code title={w.path}>{tilde(w.path)}</code><span className="muted">{w.prunable?t('a pasta não existe mais'):detached?t('HEAD destacado · {sha}',{sha:w.head?.slice(0,7)||'?'}):t('na branch {branch}',{branch:w.branch!})}</span></li></ul>
        {detached?<><label className="field"><span>{t('Nome da branch')}</span><input data-autofocus value={wtBranch} onChange={e=>setWtBranch(e.target.value.replace(/\s/g,'-'))} onFocus={e=>e.currentTarget.select()} spellCheck={false} autoComplete="off"/></label>
          {taken&&<p className="note"><CircleAlert size={13}/><span>{t('A branch {name} já existe.',{name})}</span></p>}
          <p className="modal-text">{wtRemove?t('A branch nasce no último commit da worktree.'):t('A branch nasce no último commit da worktree, e a worktree passa a estar nela.')}</p></>
          :<p className="modal-text">{tx('A branch <b>{branch}</b> continua como está. Sem a worktree, ela fica livre para checkout aqui.',{branch:w.branch!})}</p>}
        <label className="check"><input type="checkbox" checked={wtRemove} disabled={w.locked} onChange={e=>setWtRemove(e.target.checked)}/>{t('Apagar a worktree no final do processo')}</label>
        {w.locked&&<p className="note"><LockKeyhole size={13}/><span>{t('A worktree está trancada (git worktree lock). Destranque antes de apagar.')}</span></p>}
        {wtRemove&&w.files>0&&<p className="note"><Archive size={13}/><span>{w.files===1?t('A worktree tem {n} alteração não commitada: ela vai para um stash antes de a pasta ser apagada.',{n:1}):t('A worktree tem {n} alterações não commitadas: elas vão para um stash antes de a pasta ser apagada.',{n:w.files})}</span></p>}
        {!wtRemove&&!detached&&<p className="note"><CircleAlert size={13}/><span>{t('A worktree já está na branch {branch}. Marque "Apagar a worktree" para liberar a branch.',{branch})}</span></p>}
        <pre className="cmd">{cmds.join('\n')}</pre>
        <div className="modal-actions"><button type="button" className="btn ghost" data-autofocus={!detached||undefined} onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn primary" type="submit" disabled={!!busy||(detached&&(!name||taken))||(!detached&&!wtRemove)}><GitBranch size={13}/>{busy==='worktree-convert'?t('Convertendo…'):t('Converter')}</button></div></form>;})()}
      {dialog==='rename'&&(()=>{const upstream=localBranches.find(b=>b.name===renameFrom)?.upstream,name=branchName.trim();return <form onSubmit={runRename}><h2 id="dialog-title"><PencilLine size={17}/>{tx('Renomear <hl>{branch}</hl>',{branch:renameFrom},{hl:c=><span className="hl">{c}</span>})}</h2>
        <label className="field"><span>{t('Novo nome')}</span><input data-autofocus value={branchName} onChange={e=>setBranchName(e.target.value.replace(/\s/g,'-'))} onFocus={e=>e.currentTarget.select()} spellCheck={false} autoComplete="off"/></label>
        {upstream&&<p className="note"><Cloud size={13}/><span>{tx('Só muda aqui. No remoto ela continua <b>{upstream}</b>, e o Push dela segue indo para lá.',{upstream})}</span></p>}
        <pre className="cmd">git branch -m {renameFrom} {name||`<${t('nome')}>`}</pre>
        <div className="modal-actions"><button type="button" className="btn ghost" onClick={()=>setDialog(null)} disabled={!!busy}>{t('Cancelar')}</button><button className="btn primary" type="submit" disabled={!!busy||!name||name===renameFrom}>{busy==='branch-rename'?t('Renomeando…'):t('Renomear')}</button></div></form>;})()}
      {dialog==='help'&&<><h2 id="dialog-title"><CircleHelp size={17}/>{t('Como usar')}</h2><div className="help">
        <p>{tx('<b>Grafo:</b> cada coluna é uma linha de desenvolvimento. A branch atual fica na primeira coluna, com traço mais grosso e rótulo destacado com {check}. {local} = local, {remote} = remota.',{check:<Check size={11}/>,local:<Laptop size={11}/>,remote:<Cloud size={11}/>})}</p>
        <p>{tx('<b>WIP:</b> linha no topo com seus arquivos ainda não commitados. No painel <b>Alterações</b>, marque a bolinha de cada arquivo para incluí-lo no próximo commit (stage), escreva o resumo e clique em <b>Commit</b> (ou <kbd>Ctrl</kbd>+<kbd>Enter</kbd>).')}</p>
        <p>{tx('<b>Colunas:</b> arraste a divisa entre os títulos das colunas do grafo para mudar a largura; duplo clique nela volta ao tamanho padrão. Quando nem todas as raias cabem na coluna do grafo, as que sobram se recolhem numa faixa fina na borda direita; alargue a coluna para abri-las.')}</p>
        <p>{tx('<b>Branches:</b> clique para localizar no grafo; duplo clique faz checkout (se a branch local já existe, o GitBriar troca para ela e a atualiza com o remoto). <b>Arraste uma branch sobre outra</b> (na lateral, no grafo ou no seletor de branch acima do grafo) para abrir o merge.')}</p>
        <p>{tx('<b>Fast-forward:</b> o merge sempre cria um commit de merge. Se a branch de destino só está atrás, na mesma linha, o diálogo de merge também oferece o fast-forward, que apenas a avança, sem checkout e sem precisar de WIP limpo. Branches locais atrás do remoto mostram {behind}N na lateral, e o botão {ff} as atualiza sem trocar de branch.',{behind:<ArrowDown size={11}/>,ff:<FastForward size={11}/>})}</p>
        <p>{tx('<b>Merge:</b> mostra antes quais arquivos terão conflito. Se houver, cada arquivo aparece em "Conflitos" e o aviso vermelho fica no topo até alguém resolver: escolha trecho a trecho a sua versão, a recebida ou as duas, ou edite no editor e marque como resolvido. Depois clique em <b>Concluir merge</b> — ou <b>Abortar</b> para voltar ao estado anterior.')}</p>
        <p>{tx('<b>Botão direito</b> numa branch, tag ou commit abre o menu: criar tag (já sugere o próximo número), push de tag e apagar branch ou tag, local ou no remoto.')}</p>
        <p>{tx('<b>Ferramentas avançadas:</b> com o botão direito numa branch, as ações aparecem em relação à branch atual: <b>merge</b>, <b>rebase</b> e <b>fast-forward</b>. Num commit (ou na ponta de uma branch): <b>cherry-pick</b> para a branch atual, <b>revert</b>, <b>reset</b> (soft, mixed ou hard) e checkout. Também dá para renomear a branch e fazer push de uma branch que não é a atual. Se parar em conflito, resolva no painel e clique em <b>Continuar</b>/<b>Concluir</b>, ou pule o commit ou aborte. Logo depois de cherry-pick, revert, reset ou rebase, o aviso oferece <b>Desfazer</b>.')}</p>
        <p>{tx('<b>Rodar:</b> salve um comando, como <code>npm run dev</code>, e rode com {play} a branch atual, outra branch (com checkout antes) ou uma worktree (na pasta dela). A saída aparece abaixo do grafo, com o endereço local para abrir.',{play:<Play size={11}/>})}</p>
        <p>{tx('<b>Stash:</b> <b>Stash</b> (na barra de ações acima do grafo ou no painel de alterações) guarda as alterações e limpa o WIP. Os stashes ficam na lateral: clique num deles para ver os arquivos e as opções (<b>Pop</b>, <b>Aplicar</b>, <b>Branch</b>, <b>Apagar</b>). <b>Pop</b>, ao lado do Stash, traz de volta o mais recente. Se der conflito, o stash continua guardado.')}</p>
        <p>{tx('<b>Pull / Push / Fetch:</b> usam a autenticação Git já configurada. Com o GitHub ou o GitLab conectado no GitBriar, remotos <code>https://</code> desses servidores usam essa conta. O push forçado só acontece quando você pede, com <code>--force-with-lease</code>: se alguém enviou commits depois do seu último fetch, ele é recusado.')}</p>
        <p>{tx('<b>Publicar:</b> num repositório que só existe neste computador (sem remoto), o <b>Push</b> abre a publicação no GitHub ou no GitLab: escolha a conta (ou organização, ou grupo), o nome e a visibilidade — ou peça para a IA local preencher — e o GitBriar cria o projeto, liga como <code>origin</code> e envia a branch.')}</p>
        <p>{tx('<b>Clonar:</b> no <b>+</b> da barra de abas (<kbd>Ctrl</kbd>+<kbd>T</kbd>), escolha <b>Clonar</b>. Cole a URL, ou entre com o GitHub ou o GitLab e escolha na lista. O clone abre numa aba nova.')}</p>
        <p>{tx('<b>CI/CD:</b> o painel da lateral acompanha o GitHub Actions ou o GitLab CI do remoto e os deploys da Vercel ligados ao repositório (conecte as contas em <b>Configurações → Contas e remoto</b>). Depois de um push, o GitBriar espera a execução começar e avisa quando ela termina.')}</p>
        <p>{tx('<b>Configurar Git e GitHub:</b> na tela inicial, instala o Git se faltar, conecta a conta do GitHub e define o nome e o e-mail dos commits.')}</p>
        <p>{tx('<kbd>/</kbd> busca · <kbd>↑</kbd><kbd>↓</kbd> navegam · <kbd>esc</kbd> fecha.')}</p></div></>}
      {error&&<div className="inline-error" role="alert">{error}<button aria-label={t('Dispensar')} onClick={()=>setError('')}><X size={13}/></button></div>}
    </div></div>}
    {error&&!dialog&&<div className="error-toast" role="alert"><CircleAlert size={15}/><span>{error}</span><button aria-label={t('Dispensar erro')} onClick={()=>setError('')}><X size={14}/></button></div>}
    {menu&&<ContextMenu menu={menu} onClose={()=>setMenu(null)}/>}
    {actionsNotice&&<ActionsToast notice={actionsNotice} repository={h?.repository||root} onClose={dismissActionsNotice} onOpen={()=>{
      const notice=actionsNotice;dismissActionsNotice();
      void (async()=>{try{
        const remote=actions.view?.remotes.find(r=>r.repository===notice.run.repository);
        if(remote&&actions.view?.repository!==notice.run.repository)await actions.change({remote:remote.name});
        onActivate();openActions(notice.run.sha);
      }catch(e){setError((e as Error).message);onActivate();}})();
    }}/>}
    {active&&radar.notice&&<RadarToast notice={radar.notice} onClose={radar.dismissNotice} onOpen={()=>{
      const notice=radar.notice;
      openRadar(radar.analyses.find(row=>row.source===notice?.source&&row.target===notice.target)?.id??null);
      radar.dismissNotice();
    }}/>}
    {toast&&!undo&&<div className="toast" role="status"><Check size={15}/>{toast}</div>}
    {undo&&<div className="toast undo-toast" role="status">{undo.kind==='move'?<RotateCcw size={15}/>:undo.kind==='drop'?<Archive size={15}/>:undo.kind==='reset'?<RotateCcw size={15}/>:<Trash2 size={15}/>}{undo.text}<button className="btn ghost sm" disabled={!!busy} onClick={undoDiscard}><Undo2 size={13}/>{t('Desfazer')}</button><button aria-label={t('Dispensar')} onClick={()=>setUndo(null)}><X size={13}/></button></div>}
  </div>;
}

type Meta=TabMeta;
// Último idioma usado neste computador: a primeira tela já abre nele, antes de o servidor responder.
const LANG_KEY='briar.lang';
function cachedLang():Prefs['lang']{try{const v=localStorage.getItem(LANG_KEY);return v==='pt'||v==='en'||v==='es'?v:'auto';}catch{return 'auto';}}
// Abas: cada repositório aberto é uma aba com estado próprio (seleção, mensagem de
// commit, operação em andamento). Trocar de aba não interrompe o que está rodando nas outras.
export default function App(){
  const [ws,setWs]=useState<Workspace|null>(null);
  const [tabMenu,setTabMenu]=useState<Menu|null>(null);
  // Aba com o nome sendo editado na própria barra (menu da aba › Renomear).
  const [renaming,setRenaming]=useState<string|null>(null);
  const [home,setHome]=useState(false);
  const [meta,setMeta]=useState<Record<string,Meta>>({});
  const [error,setError]=useState('');
  const [toast,setToast]=useState('');
  const [update,setUpdate]=useState<Update|null>(null);
  const [repoPath,setRepoPath]=useState('');
  const [opening,setOpening]=useState(false);
  const [homeMode,setHomeMode]=useState<'open'|'clone'>('open');
  const [cloning,setCloning]=useState(false);
  const [cloneSource,setCloneSource]=useState<'url'|'github'>('url');
  // Assistente de primeiro uso (Git, GitHub, nome/e-mail). undefined = ainda consultando o servidor.
  const [setup,setSetup]=useState<SetupState|null|undefined>(undefined);
  const [wizard,setWizard]=useState(false);
  // Tela de configurações: fica por cima das abas e da tela inicial, sem fechar nada.
  const [settings,setSettings]=useState(false);
  const [settingsSection,setSettingsSection]=useState<string|undefined>();
  // Seção aberta nas Configurações (a tela avisa quando muda), para marcar o botão de Novidades.
  const [shownSection,setShownSection]=useState('');
  useEffect(()=>{if(!settings){setSettingsSection(undefined);setShownSection('');}},[settings]);
  // Cada pedido de seção remonta a tela nela, mesmo se a pessoa navegou para outra seção depois.
  const [settingsOpenId,setSettingsOpenId]=useState(0);
  const openSettings=useCallback((section:string)=>{setSettingsSection(section);setSettingsOpenId(n=>n+1);setSettings(true);},[]);
  // Preferências da interface (colunas, fotos, datas…), guardadas pelo servidor no settings.json.
  const [prefs,setPrefs]=useState<Prefs>(()=>({...PREFS_DEFAULT,lang:cachedLang()}));
  // Idioma: o escolhido nas configurações ou, em 'auto', o do sistema. t() lê o idioma do módulo i18n,
  // então ele é trocado aqui, antes de desenhar as telas.
  const lang:Lang=prefs.lang==='auto'?detectLang():prefs.lang;
  if(getLang()!==lang)setLang(lang);
  useEffect(()=>{try{localStorage.setItem(LANG_KEY,prefs.lang);}catch{}},[prefs.lang]);
  useEffect(()=>{document.title=t('GitBriar · Git local');},[lang]);
  const pathInput=useRef<HTMLInputElement>(null);
  // Ícones do repositório visível (recarregar, operações, ajuda) entram no canto direito da barra superior.
  const [slot,setSlot]=useState<HTMLDivElement|null>(null);
  const showHome=home||wizard||!ws?.tabs.length;
  // Easter egg: 5 cliques rápidos na engrenagem ligam (ou desligam) o modo demonstração (src/demo).
  const gearClicks=useRef<number[]>([]);
  function gearClick(){
    const now=Date.now();gearClicks.current=[...gearClicks.current.filter(x=>now-x<2500),now];
    if(gearClicks.current.length>=5&&!DEMO_BUILD){gearClicks.current=[];if(DEMO)exitDemo();else enterDemo();return;}
    setSettings(v=>!v);
  }

  useEffect(()=>{api('workspace').then((w:Workspace)=>{setWs(w);if(w.initialError)setError(w.initialError);}).catch(e=>setError((e as Error).message));},[]);
  const [prefsReady,setPrefsReady]=useState(false);
  useEffect(()=>{api('prefs').then((p:Prefs)=>{setPrefs(p);setPrefsReady(true);}).catch(()=>{});},[]);
  const changePrefs=useCallback(async(patch:Partial<Prefs>)=>{
    setPrefs(p=>({...p,...patch,columns:{...p.columns,...patch.columns},tabBar:{...p.tabBar,...patch.tabBar}}));
    try{setPrefs(await api('prefs',patch));}catch(e){setError((e as Error).message);api('prefs').then(setPrefs).catch(()=>{});}
  },[]);
  useEffect(()=>{api('setup').then((s:SetupState)=>{setSetup(s);if(s.needed)setWizard(true);}).catch(()=>setSetup(null));},[]);
  async function openSetup(){setError('');try{setSetup(await api('setup'));setWizard(true);}catch(e){setError((e as Error).message);}}
  function setupFinished(github:boolean){setWizard(false);if(github){setCloneSource('github');setHomeMode('clone');}}
  useEffect(()=>{const u=window.briar?.update;if(!u)return;u.state().then(setUpdate).catch(()=>{});return u.onChange(setUpdate);},[]);
  // Os textos de erro do atualizador vêm do Electron em português; t() os traduz pelo dicionário comum.
  useEffect(()=>{if(update?.status==='ready'&&update.error)setError(updateError(update));},[update?.error]);
  useEffect(()=>{if(toast){const t=setTimeout(()=>setToast(''),5000);return()=>clearTimeout(t);}},[toast]);
  // Aviso das Configurações (novidade da versão): a engrenagem pulsa e um balão aponta para ela até a
  // pessoa abrir as Configurações ou dispensar o aviso. Fica guardado no settings.json (prefs.settingsSeen).
  const news=prefsReady&&!prefs.settingsSeen;
  useEffect(()=>{if(settings&&news)void changePrefs({settingsSeen:true});},[settings,news,changePrefs]);
  // Novidades: o botão do canto esquerdo pulsa e um balão resume a versão nova até a pessoa abrir as Novidades
  // ou dispensar o aviso (prefs.changelogSeen). Espera o aviso das Configurações sair, para não abrir dois balões.
  // Quem acabou de instalar vê o aviso das Configurações; ao dispensá-lo, a versão atual também conta como vista.
  const latest=CHANGELOG[0]?.version||'';
  const unseen=prefsReady&&latest&&prefs.changelogSeen!==latest?unseenReleases(prefs.changelogSeen):[];
  const changelogNews=unseen.length>0;
  const newsOpen=settings&&shownSection==='news';
  const seeChangelog=useCallback(()=>void changePrefs({changelogSeen:latest}),[changePrefs,latest]);
  const seeSettings=()=>void changePrefs(prefs.changelogSeen?{settingsSeen:true}:{settingsSeen:true,changelogSeen:latest});
  useEffect(()=>{if(newsOpen&&changelogNews)seeChangelog();},[newsOpen,changelogNews,seeChangelog]);
  const onMeta=useCallback((root:string,m:Meta)=>setMeta(x=>({...x,[root]:m})),[]);
  const onHome=useCallback(()=>{setError('');setSettings(false);setHome(true);},[]);

  async function openPath(p:string){if(!p.trim()||opening)return;setOpening(true);setError('');try{const r=await api('workspace/open',{path:p.trim()});setWs(r.workspace);setHome(false);setRepoPath('');}catch(e){setError((e as Error).message);}finally{setOpening(false);}}
  // Checkout de worktree: em outra aba, ou no lugar da aba de onde ele partiu (Configurações › Barra de projetos).
  async function openWorktree(from:string,path:string){
    if(prefs.worktreeCheckout!=='same')return openPath(path);
    if(opening)return;setOpening(true);setError('');
    try{const r=await api('workspace/open',{path,replace:from});setWs(r.workspace);if(!r.workspace.tabs.some((x:Tab)=>x.root===from))setMeta(({[from]:_,...rest})=>rest);}
    catch(e){setError((e as Error).message);}finally{setOpening(false);}
  }
  function activate(root:string){setHome(false);setSettings(false);setError('');if(ws?.active===root)return;setWs(w=>w&&{...w,active:root});api('workspace/activate',{root}).catch(()=>{});}
  function repositoryMenu(event:MenuTrigger,tab:Workspace['tabs'][number],visible:boolean){
    const i=ws?.tabs.findIndex(x=>x.root===tab.root)??-1,n=ws?.tabs.length??0;
    setTabMenu(menuAt(event,tabTitle(tab),[
      {label:t('Abrir no explorador de arquivos'),icon:<Folder size={13}/>,run:()=>explorePath(tab.root,'root',setToast,setError)},
      {label:t('Copiar caminho do repositório'),icon:<Copy size={13}/>,run:()=>copyText(tab.root,t('Caminho copiado.'),setToast)},
      {label:t('Copiar nome'),icon:<Copy size={13}/>,run:()=>copyText(tab.name,t('Nome copiado.'),setToast)},
      'sep',
      {label:t('Renomear aba…'),icon:<Pencil size={13}/>,run:()=>setRenaming(tab.root)},
      ...(tab.label?[{label:t('Voltar ao nome da pasta'),icon:<Undo2 size={13}/>,run:()=>void renameTab(tab.root,'')}]:[]),
      {label:t('Mover para a esquerda'),icon:<ArrowLeft size={13}/>,disabled:i<=0,title:'Ctrl+Shift+PageUp',run:()=>moveTab(tab.root,-1)},
      {label:t('Mover para a direita'),icon:<ArrowRight size={13}/>,disabled:i<0||i>=n-1,title:'Ctrl+Shift+PageDown',run:()=>moveTab(tab.root,1)},
      'sep',
      {label:t('Ir para a aba'),icon:<ArrowRight size={13}/>,disabled:visible,run:()=>activate(tab.root)},
      {label:t('Fechar aba'),icon:<X size={13}/>,run:()=>close(tab.root)},
    ]));
  }
  // Ordem das abas: muda na hora e o servidor guarda no settings.json. Se ele recusar, volta a dele.
  async function reorderTabs(roots:string[]){
    setWs(w=>{if(!w)return w;const by=new Map(w.tabs.map(x=>[x.root,x]));const tabs=roots.map(r=>by.get(r)).filter((x):x is Tab=>!!x);return tabs.length===w.tabs.length?{...w,tabs}:w;});
    try{const r=await api('workspace/reorder',{roots});setWs(r.workspace);}catch(e){setError((e as Error).message);api('workspace').then(setWs).catch(()=>{});}
  }
  function moveTab(root:string,step:number){
    if(!ws)return;const order=ws.tabs.map(x=>x.root),i=order.indexOf(root);
    if(i<0||i+step<0||i+step>=order.length)return;
    void reorderTabs(moveTo(order,root,i+step));
  }
  // Nome da aba ('' = nome da pasta). null = desistiu de editar.
  async function renameTab(root:string,label:string|null){
    setRenaming(null);if(label===null)return;
    const tab=ws?.tabs.find(x=>x.root===root);if(tab&&label.trim()===(tab.label||tab.name))return;
    try{const r=await api('workspace/rename',{root,label});setWs(r.workspace);}catch(e){setError((e as Error).message);}
  }
  async function close(root:string){try{const r=await api('workspace/close',{root});setWs(r.workspace);setMeta(({[root]:_,...rest})=>rest);}catch(e){setError((e as Error).message);}}
  async function forget(root:string){try{const r=await api('workspace/forget',{root});setWs(r.workspace);}catch(e){setError((e as Error).message);}}
  async function pick(){const dir=await window.briar?.pickFolder();if(dir)await openPath(dir);}
  // Clone terminado: o servidor já abriu a aba; basta reler o workspace.
  const onCloned=useCallback(async(root:string)=>{try{const w:Workspace=await api('workspace');setWs(w);setHome(false);setHomeMode('open');setToast(t('Clonado em {path}.',{path:root}));}catch(e){setError((e as Error).message);}},[]);
  // A tela inicial fica montada (só escondida) para um clone em andamento continuar sendo acompanhado.
  useEffect(()=>{if(showHome&&homeMode==='open')pathInput.current?.focus();},[showHome,homeMode]);
  async function checkUpdate(){const u=window.briar?.update;if(!u)return;const r=await u.check().catch(e=>({status:'error',error:String(e?.message||e)}) as Update);if(r.status==='none')setToast(t('O GitBriar já está na versão mais nova ({version}).',{version:r.current}));else if(r.status==='error')setError(t('Não foi possível procurar atualização: {error}',{error:updateError(r)}));}

  // Ctrl+T: nova aba · Ctrl+Tab / Ctrl+Shift+Tab: próxima / anterior · Ctrl+Shift+PageUp / PageDown: move a aba
  // aberta para a esquerda / direita · Ctrl+,: configurações
  // Esc fecha as configurações ou, na tela inicial, volta para a aba.
  useEffect(()=>{function key(e:KeyboardEvent){
    if(!ws)return;
    if(e.ctrlKey&&e.key.toLowerCase()==='t'){e.preventDefault();onHome();return;}
    if(e.ctrlKey&&e.key===','){e.preventDefault();setSettings(v=>!v);return;}
    if(e.key==='Escape'&&settings&&!(e.target as HTMLElement).closest('input,textarea,select')){setSettings(false);return;}
    if(e.ctrlKey&&e.shiftKey&&(e.key==='PageUp'||e.key==='PageDown')&&ws.active&&!showHome&&!settings){e.preventDefault();moveTab(ws.active,e.key==='PageUp'?-1:1);return;}
    if(e.ctrlKey&&e.key==='Tab'&&ws.tabs.length){e.preventDefault();const i=showHome?-1:ws.tabs.findIndex(t=>t.root===ws.active);const n=ws.tabs.length;activate(ws.tabs[((e.shiftKey?i-1:i+1)%n+n)%n].root);return;}
    if(e.key==='Escape'&&home&&!wizard&&ws.tabs.length&&!(e.target as HTMLElement).closest('input'))setHome(false);
  }window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);});

  const updatePill=update&&(update.status==='downloading'?<span className="update-pill busy" title={t('A nova versão está sendo baixada em segundo plano.')}><LoaderCircle size={13} className="spinning"/>{t('Baixando {version} · {percent}%',{version:update.version||'',percent:update.percent||0})}</span>
    :update.status==='ready'?<button className="update-pill ready" onClick={()=>window.briar?.update?.install()} title={update.kind==='deb'?t('Instala a nova versão (pede a senha de administrador) e reabre o GitBriar.'):t('Fecha, instala a nova versão e reabre o GitBriar.')}><RotateCw size={13}/>{t('Reiniciar para atualizar · {version}',{version:update.version||''})}</button>
    :update.status==='installing'?<span className="update-pill busy"><LoaderCircle size={13} className="spinning"/>{t('Instalando {version}…',{version:update.version||''})}</span>
    :update.status==='available'?<button className="update-pill ready" onClick={()=>window.briar?.update?.install()} title={update.kind==='store'?t('Abre a página do GitBriar na Microsoft Store.'):t('Abre a página de download da nova versão.')}><Download size={13}/>{t('Versão {version} disponível',{version:update.version||''})}</button>
    :null);
  // Na Microsoft Store quem baixa e instala é a Store; o GitBriar só confere a versão publicada lá.
  const versionLabel=update&&update.status!=='disabled'&&<button className="status-link" onClick={checkUpdate} disabled={update.status==='checking'||update.status==='downloading'||update.status==='installing'} title={update.status==='error'?t('Falha ao procurar atualização: {error}\nClique para tentar de novo.',{error:updateError(update)}):update.kind==='store'?t('Atualizado pela Microsoft Store. Clique para procurar versão nova.'):t('Procurar atualização')}>{update.status==='checking'?<LoaderCircle size={11} className="spinning"/>:update.status==='error'?<TriangleAlert size={11}/>:<Sprout size={11}/>}GitBriar {update.current}</button>;

  // Versão da Microsoft Store atrás da publicada: um aviso por versão nova, com o botão para a página da Store.
  // Dispensado ou não, a versão vai para prefs.storeUpdateSeen e o lembrete fica só no botão da barra superior.
  const storeNotice=update?.kind==='store'&&update.status==='available'&&update.version&&prefsReady&&!wizard&&prefs.storeUpdateSeen!==update.version?update.version:'';
  const seeStoreNotice=(open:boolean)=>{if(open)void window.briar?.update?.install();void changePrefs({storeUpdateSeen:storeNotice});};

  if(!ws||setup===undefined)return <div className="shell"><div className="welcome"><div className="welcome-card"><Brand/>{error?<div className="inline-error" role="alert">{error}</div>:<p className="muted">{t('Conectando ao servidor Git local…')}</p>}</div></div></div>;

  const recent=ws.recent;
  return <div className="shell">
    <header className="topbar">
      <img className="topbar-logo" src={import.meta.env.BASE_URL+'favicon.svg'} alt="GitBriar" title="GitBriar"/>
      <span className="news-anchor">
        <button className={`icon-btn round ${newsOpen?'on':''} ${changelogNews?'news':''}`} aria-label={t('Novidades')} aria-pressed={newsOpen} title={t('Novidades: o que mudou em cada versão')} onClick={()=>newsOpen?setSettings(false):openSettings('news')}><Gift size={17}/></button>
        {changelogNews&&!news&&!settings&&!wizard&&<div className="news-callout left" role="dialog" aria-labelledby="changelog-title">
          <h3 id="changelog-title"><Gift size={15}/>{t('Novidades da versão {version}',{version:unseen[0].version})}</h3>
          <ul>{unseen[0].items.map(item=><li key={item}>{tx(item)}</li>)}</ul>
          {unseen.length>1&&<p className="news-more">{unseen.length===2?t('E mais 1 versão desde a última vez.'):t('E mais {n} versões desde a última vez.',{n:unseen.length-1})}</p>}
          <div className="news-actions">
            <button className="btn ghost sm" onClick={seeChangelog}>{t('Agora não')}</button>
            <button className="btn primary sm" onClick={()=>openSettings('news')}><Gift size={13}/>{t('Ver todas as novidades')}</button>
          </div>
        </div>}
      </span>
      <TabBar tabs={ws.tabs} meta={meta} current={showHome||settings?null:ws.active} options={prefs.tabBar} renaming={renaming}
        onActivate={activate} onClose={root=>void close(root)} onMenu={repositoryMenu} onReorder={roots=>void reorderTabs(roots)} onRename={(root,label)=>void renameTab(root,label)}>
        <button className={`tab-add ${showHome&&!settings?'on':''}`} onClick={onHome} title={cloning?t('Clonando… (clique para acompanhar)'):t('Abrir ou clonar repositório em nova aba (Ctrl+T)')} aria-label={t('Nova aba')}>{cloning?<LoaderCircle size={15} className="spinning"/>:<Plus size={15}/>}</button>
      </TabBar>
      <span className="grow"/>
      {DEMO&&<span className="demo-pill" title={t('Repositórios de exemplo, só neste navegador: nada do seu computador é lido ou alterado.')}><FlaskConical size={13}/>{t('Demonstração')}
        <button onClick={()=>location.reload()} title={t('Volta os repositórios de exemplo ao estado inicial.')}><RotateCw size={12}/>{t('Recomeçar')}</button>
        {!DEMO_BUILD&&<button onClick={exitDemo}><X size={12}/>{t('Sair da demonstração')}</button>}</span>}
      {updatePill}
      <div className="topbar-actions" ref={setSlot}/>
      <span className="news-anchor">
        <button className={`icon-btn round ${settings?'on':''} ${news?'news':''}`} aria-label={t('Configurações')} aria-pressed={settings} title={t('Configurações (Ctrl+,)')} onClick={gearClick}><Settings size={17}/></button>
        {news&&!settings&&!wizard&&<div className="news-callout" role="dialog" aria-labelledby="news-title">
          <h3 id="news-title"><Sparkles size={15}/>{t('Novidade: Configurações')}</h3>
          <ul>
            <li>{t('Idioma: português, inglês ou espanhol')}</li>
            <li>{t('Colunas do grafo e foto dos autores, com link para o perfil')}</li>
            <li>{t('Nome e e-mail dos commits e opções do Git')}</li>
          </ul>
          <div className="news-actions">
            <button className="btn ghost sm" onClick={seeSettings}>{t('Agora não')}</button>
            <button className="btn primary sm" onClick={()=>setSettings(true)}><Settings size={13}/>{t('Abrir Configurações')}</button>
          </div>
        </div>}
      </span>
    </header>
    {ws.tabs.map(t=><Repo key={t.root} root={t.root} active={!showHome&&!settings&&ws.active===t.root} prefs={prefs} slot={slot} versionLabel={versionLabel} onHome={onHome} onActivate={()=>activate(t.root)} onClose={()=>close(t.root)} onMeta={onMeta} onSettings={openSettings} onOpen={openPath} onWorktree={openWorktree}/>)}
    {wizard&&setup&&<div className="welcome home" hidden={settings}><SetupWizard initial={setup} onFinish={setupFinished} lang={lang} onLang={l=>void changePrefs({lang:l})}/></div>}
    {!wizard&&<div className="welcome home" hidden={!showHome||settings}><div className={`welcome-card home-card ${homeMode==='clone'?'cloning':''}`}>
      <div className="home-head"><h1>{homeMode==='clone'?t('Clonar repositório'):t('Abrir repositório')}</h1>
        <div className="seg" role="tablist" aria-label={t('Abrir ou clonar')}><button role="tab" aria-selected={homeMode==='open'} className={homeMode==='open'?'on':''} onClick={()=>setHomeMode('open')}><FolderGit2 size={13}/>{t('Abrir')}</button><button role="tab" aria-selected={homeMode==='clone'} className={homeMode==='clone'?'on':''} onClick={()=>setHomeMode('clone')}><CloudDownload size={13}/>{t('Clonar')}</button></div></div>
      <div hidden={homeMode!=='clone'}><ClonePanel defaultDir={ws.cloneDir} onCloned={onCloned} onRunning={setCloning} initialSource={cloneSource}/></div>
      {homeMode==='open'&&<>
      {recent.length>0&&<><div className="recent-title">{t('Repositórios salvos')}</div><div className="recent">{recent.map(r=><div key={r.root} className="recent-row">
        <button className="recent-main" disabled={opening} onClick={()=>r.open?activate(r.root):openPath(r.root)} title={r.open?t('Ir para a aba'):t('Abrir numa nova aba')}><FolderGit2 size={15}/><span className="recent-text"><b>{r.label||r.name}</b><span>{r.root}</span></span>{r.open&&<span className="recent-open">{t('aberto')}</span>}</button>
        {!r.open&&<button className="recent-forget" title={t('Tirar da lista (não apaga nada do disco)')} aria-label={t('Tirar {name} da lista',{name:r.name})} onClick={()=>forget(r.root)}><X size={13}/></button>}
      </div>)}</div></>}
      <form className="connect-form" onSubmit={e=>{e.preventDefault();void openPath(repoPath);}}><label htmlFor="repo-path">{recent.length?t('Outro clone neste computador'):t('Caminho do clone neste computador')}</label><input id="repo-path" ref={pathInput} autoFocus value={repoPath} onChange={e=>setRepoPath(e.target.value)} placeholder={t('~/Projetos/projeto-pindorama')} autoComplete="off" spellCheck={false}/><p>{t('O aplicativo usa o Git instalado na sua máquina. Cada repositório abre numa aba e fica salvo nesta lista.')}</p><div className="connect-actions">{window.briar?.desktop&&<button type="button" className="btn ghost" disabled={opening} onClick={pick}><FolderGit2 size={15}/>{t('Escolher pasta…')}</button>}<button disabled={opening||!repoPath.trim()} className="btn primary" type="submit"><FolderGit2 size={15}/>{opening?t('Abrindo…'):t('Abrir repositório')}</button></div></form>
      <p className="home-switch">{t('Ainda não tem o projeto no computador?')} <button className="linkish" onClick={()=>setHomeMode('clone')}>{t('Clonar do GitHub, do GitLab ou de uma URL')}</button></p>
      </>}
      {error&&<div className="inline-error" role="alert">{error}<button aria-label={t('Dispensar')} onClick={()=>setError('')}><X size={13}/></button></div>}
      <p className="welcome-note"><LockKeyhole size={13}/>{t('Servidor local em 127.0.0.1. Nada é enviado para hospedagem.')}{ws.tabs.length>0&&<> · {tx('<kbd>Esc</kbd> volta para a aba')}</>}<span className="grow"/><button className="linkish setup-link" disabled={cloning} onClick={openSetup} title={cloning?t('Espere o clone terminar.'):t('Instalar o Git, conectar o GitHub, nome e e-mail dos commits')}><Settings2 size={12}/>{t('Configurar Git e GitHub')}</button></p>
    </div></div>}
    {settings&&<SettingsScreen key={`${settingsSection||'settings'}-${settingsOpenId}`} initial={settingsSection} prefs={prefs} onPrefs={changePrefs} repo={ws.tabs.find(t=>t.root===ws.active)||null} tabs={ws.tabs} onMoveTab={moveTab} onRenameTab={(root,label)=>void renameTab(root,label)} version={update?.current} betaAvailable={!!update?.betaAvailable} onClose={()=>setSettings(false)} onSection={setShownSection}/>}
    {(!showHome||settings)&&error&&<div className="error-toast" role="alert"><CircleAlert size={15}/><span>{error}</span><button aria-label={t('Dispensar erro')} onClick={()=>setError('')}><X size={14}/></button></div>}
    {tabMenu&&<ContextMenu menu={tabMenu} onClose={()=>setTabMenu(null)}/>}
    {storeNotice&&createPortal(<div className="backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)seeStoreNotice(false);}}><div className="modal store-update" role="dialog" aria-modal="true" aria-labelledby="store-update-title">
      <button className="modal-close icon-btn" aria-label={t('Fechar')} onClick={()=>seeStoreNotice(false)}><X size={16}/></button>
      <h2 id="store-update-title"><Gift size={17}/>{t('Nova versão disponível')}</h2>
      <p className="modal-text">{tx('O GitBriar <b>{version}</b> já está na Microsoft Store. Você está usando a {current}.',{version:storeNotice,current:update?.current||''})}</p>
      <p className="modal-text muted small">{t('A Store costuma atualizar sozinha, mas pode demorar. Na página do GitBriar dá para atualizar agora.')}</p>
      <div className="modal-actions"><button className="btn ghost" onClick={()=>seeStoreNotice(false)}>{t('Agora não')}</button><button className="btn primary" autoFocus onClick={()=>seeStoreNotice(true)}><ExternalLink size={14}/>{t('Abrir na Microsoft Store')}</button></div>
    </div></div>,document.body)}
    {toast&&<div className="toast" role="status"><Check size={15}/>{toast}</div>}
  </div>;
}
