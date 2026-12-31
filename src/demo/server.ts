// Modo demonstração · o "servidor" dentro do navegador. api() (src/api.ts) chama demoApi() em vez de
// fetch('/api/…') e recebe as mesmas respostas do server/index.mjs, calculadas sobre os repositórios de
// exemplo em memória. Nada sai do navegador; recarregar a página recomeça a demonstração do zero.
// O que depende do computador da pessoa (clonar, abrir pastas, entrar no GitHub, instalar o Git, baixar
// modelos de IA) responde "indisponível na demonstração".
import {cleanLabel,cleanPrefs} from '../../server/prefs.mjs';
import {CHANGELOG} from '../changelog';
import {PREFS_DEFAULT,type Prefs} from '../prefs';
import {t} from '../i18n';
import {DemoRepo,GitError} from './repo';
import {merge3} from './text';
import {DEMO_USER,seedRepos} from './seed';
import {DemoActions,DemoRadar,DemoSmartCommit} from './features';

type Entry={repo:DemoRepo;radar:DemoRadar;actions:DemoActions};
type Config={key:string;value:string;multi:boolean};

/** Idioma inicial: ?lang= na URL (site), senão o último usado neste computador, senão o do sistema. */
function initialLang():Prefs['lang']{
  try{const q=new URLSearchParams(location.search).get('lang');if(q==='pt'||q==='en'||q==='es')return q;}catch{}
  try{const v=localStorage.getItem('briar.lang');if(v==='pt'||v==='en'||v==='es')return v;}catch{}
  return 'auto';
}

const runView=(commands:{id:string;name:string;command:string;raw:boolean}[]=[],vars:{name:string;value:string}[]=[],onCheckout=false)=>({commands,vars,onCheckout,suggestions:['npm run dev','npm run build'],runs:[]});
function create(){
  const all=new Map<string,Entry>();
  for(const repo of seedRepos()){
    const actions=new DemoActions(repo,'demo/'+repo.name);
    repo.onPush=pushed=>actions.pushed(pushed);
    all.set(repo.root,{repo,radar:new DemoRadar(repo),actions});
  }
  const open=[...all.keys()];
  return {
    all,open,active:open[0] as string|null,
    prefs:cleanPrefs({lang:initialLang(),settingsSeen:true,changelogSeen:CHANGELOG[0]?.version||''},PREFS_DEFAULT as any) as Prefs,
    smart:new DemoSmartCommit(),
    identity:{...DEMO_USER},
    global:[['user.name',DEMO_USER.name],['user.email',DEMO_USER.email],['init.defaultbranch','main'],['pull.rebase','false'],['fetch.prune','true'],['core.editor','code --wait']] as [string,string][],
    local:new Map<string,[string,string][]>(),
    labels:{} as Record<string,string>,
    run:new Map<string,ReturnType<typeof runView>>(),
  };
}
let demo:ReturnType<typeof create>|null=null;

const unavailable=()=>new GitError('Indisponível na demonstração: aqui não há acesso ao seu computador nem ao GitHub. Baixe o GitBriar para usar com os seus repositórios.',403);
const entries=(list:[string,string][]):Config[]=>list.map(([key,value])=>({key,value,multi:list.filter(x=>x[0]===key).length>1}));
function localConfig(repo:DemoRepo){
  const d=demo!;let list=d.local.get(repo.root);
  if(!list){
    list=[['core.repositoryformatversion','0'],['core.filemode','true'],['core.bare','false'],['core.logallrefupdates','true'],[`remote.${repo.remote}.url`,`git@${repo.url}`],[`remote.${repo.remote}.fetch`,`+refs/heads/*:refs/remotes/${repo.remote}/*`]];
    for(const [b,up] of repo.upstream)list.push([`branch.${b}.remote`,repo.remote],[`branch.${b}.merge`,`refs/heads/${up}`]);
    d.local.set(repo.root,list);
  }
  return list;
}
function checkIdentity(input:any){
  const name=typeof input?.name==='string'?input.name.trim():'',email=typeof input?.email==='string'?input.email.trim():'';
  if(!name||name.length>200)throw new GitError('Informe um nome válido.');
  if(!/^[^\s@]+@[^\s@]+$/.test(email))throw new GitError('Informe um e-mail válido.');
  return {name,email};
}
function setIdentity(list:[string,string][],id:{name:string;email:string}){
  const rest=list.filter(([k])=>k!=='user.name'&&k!=='user.email');list.length=0;list.push(...rest,['user.name',id.name],['user.email',id.email]);
}
const workspace=()=>{const d=demo!;return {tabs:d.open.map(root=>({root,name:d.all.get(root)!.repo.name,label:d.labels[root]||''})),active:d.active,recent:[...d.all.values()].map(({repo})=>({root:repo.root,name:repo.name,label:d.labels[repo.root]||'',open:d.open.includes(repo.root)})),cloneDir:'/home/demo/Projetos',initialError:''};};
const githubStatus=()=>({gh:false,oauth:false,canStore:false,protocol:'https',source:null,connected:false,user:null});
const gitlabStatus=()=>({glab:false,canStore:false,host:'gitlab.com',protocol:'https',source:null,connected:false,user:null});
const vercelStatus=()=>({canStore:false,source:null,connected:false,user:null});
const setupState=()=>({needed:false,done:true,git:{installed:true,version:'2.47.1'},identity:demo!.identity,plan:null,install:{running:false,phase:'',percent:null,error:null,done:false},platform:'linux'});

function handle(route:string,body:any,repoKey:string|undefined,signal?:AbortSignal):unknown{
  const d=demo??=create();
  const url=new URL(route,'http://demo/');const path=url.pathname.slice(1),q=url.searchParams;
  const key=repoKey??d.active;
  const entry=key&&d.open.includes(key)?d.all.get(key)!:null;
  const needRepo=()=>{if(!entry)throw key?new GitError('Essa aba não está mais aberta.',404):new GitError('Abra um clone local primeiro.');return entry;};
  if(body===undefined){
    switch(path){
      case 'workspace':return workspace();
      case 'clone':throw unavailable();
      case 'github':return githubStatus();
      case 'github/device':return {state:'idle'};
      case 'github/identity':return {name:null,emails:[]};
      case 'github/repos':throw new GitError('Conecte o GitHub primeiro.',401);
      case 'gitlab':return gitlabStatus();
      case 'gitlab/repos':throw new GitError('Conecte o GitLab primeiro.',401);
      case 'vercel':return vercelStatus();
      case 'publish/github':case 'publish/gitlab':throw unavailable();
      case 'pull-request/forge':needRepo();return {kind:null,remote:null};
      case 'pull-request/protected':needRepo();return {protected:null,kind:null,remote:null,target:null};
      case 'pull-request/open':needRepo();return {requests:[]};
      case 'pull-request/options':throw unavailable();
      case 'pull-request':throw unavailable();
      case 'setup':return setupState();
      case 'prefs':return d.prefs;
      case 'git-config':{const scope=q.get('scope');if(scope==='local')return {scope,entries:entries(localConfig(needRepo().repo))};return {scope,entries:entries(d.global)};}
      case 'avatars':needRepo();return {avatars:{}};
      case 'state':{if(!entry){if(key)throw new GitError('Essa aba não está mais aberta.',404);return {status:null,history:null,initialError:''};}return {status:entry.repo.status(),history:entry.repo.history(),initialError:''};}
      case 'actions':{const e=needRepo();return e.actions.view({branch:q.has('branch')?q.get('branch')!:undefined,current:q.get('current')==='1'});}
      case 'conflict-radar':return needRepo().radar.view();
      case 'run':{const {root}=needRepo().repo;return d.run.get(root)||runView();}
      case 'local-ai':return d.smart.aiView();
      case 'local-ai/settings':return d.smart.ai;
      case 'smart-commit/progress':return d.smart.progress(needRepo().repo.root);
      case 'smart-commit/repo-prefs':return d.smart.prefs(needRepo().repo.root);
    }
    throw new GitError('Rota não encontrada.',404);
  }
  switch(path){
    case 'workspace/open':case 'repository':{
      const target=[...d.all.values()].find(e=>e.repo.root===body.path||e.repo.name===body.path);
      if(!target)throw new GitError('Na demonstração, só os repositórios de exemplo abrem. Baixe o GitBriar para abrir os seus.');
      if(!d.open.includes(target.repo.root))d.open.push(target.repo.root);
      d.active=target.repo.root;return {ok:true,root:target.repo.root,workspace:workspace()};
    }
    case 'workspace/activate':if(!d.open.includes(body.root))throw new GitError('Essa aba não está aberta.',404);d.active=body.root;return {ok:true,workspace:workspace()};
    case 'workspace/close':{const i=d.open.indexOf(body.root);if(i>=0){d.open.splice(i,1);if(d.active===body.root)d.active=d.open[Math.min(i,d.open.length-1)]||null;d.smart.discard(body.root);}return {ok:true,workspace:workspace()};}
    case 'workspace/forget':return {ok:true,workspace:workspace()};
    case 'workspace/reorder':{
      const roots:unknown[]=Array.isArray(body.roots)?body.roots:[];
      if(roots.length!==d.open.length||new Set(roots).size!==roots.length||!roots.every(r=>d.open.includes(r as string)))throw new GitError('A lista de abas mudou. Tente de novo.',409);
      d.open=roots as string[];return {ok:true,workspace:workspace()};
    }
    case 'workspace/rename':{
      const target=d.all.get(body.root);if(!target)throw new GitError('Essa aba não está aberta.',404);
      if(body.label!=null&&typeof body.label!=='string')throw new GitError('Nome de aba inválido.');
      const label=cleanLabel(body.label);
      if(label&&label!==target.repo.name)d.labels={...d.labels,[body.root]:label};else{const {[body.root]:_,...rest}=d.labels;d.labels=rest;}
      return {ok:true,workspace:workspace()};
    }
    case 'clone/start':case 'pull-request':case 'publish/github':case 'publish/gitlab':case 'publish/suggest':case 'github/connect':case 'gitlab/connect':case 'vercel/connect':case 'github/device/start':case 'setup/install-git':case 'explorer':throw unavailable();
    case 'clone/cancel':return {state:'idle'};
    case 'github/device/cancel':return {state:'idle'};
    case 'github/disconnect':return githubStatus();
    case 'gitlab/disconnect':return gitlabStatus();
    case 'vercel/disconnect':return vercelStatus();
    case 'setup/identity':{const id=checkIdentity(body);d.identity=id;setIdentity(d.global,id);for(const e of d.all.values())e.repo.me=id;return id;}
    case 'setup/done':return setupState();
    case 'prefs':d.prefs=cleanPrefs(body,d.prefs as any) as Prefs;return d.prefs;
    case 'git-config/set':case 'git-config/unset':case 'git-config/identity':{
      const scope=body.scope,op=path.slice(11);
      if(scope!=='global'&&scope!=='local')throw new GitError('Escopo de configuração inválido.');
      const repo=scope==='local'?needRepo().repo:null,list=repo?localConfig(repo):d.global;
      const k=typeof body.key==='string'?body.key.trim().toLowerCase():'';
      if(op==='identity'){
        if(body.clear){if(scope!=='local')throw new GitError('O nome e o e-mail globais não podem ficar vazios.');const rest=list.filter(([x])=>x!=='user.name'&&x!=='user.email');list.length=0;list.push(...rest);}
        else{const id=checkIdentity(body);setIdentity(list,id);if(scope==='global'){d.identity=id;for(const e of d.all.values())e.repo.me=id;}else repo!.me=id;}
      }else{
        if(!/^[a-z][\w-]*(\.[^\s=]+)*\.[a-z][\w-]*$/i.test(k))throw new GitError('Nome de configuração inválido. Use o formato seção.nome, como pull.rebase.');
        const rest=list.filter(([x])=>x!==k);list.length=0;list.push(...rest);
        if(op==='set')list.push([k,String(body.value??'')]);
      }
      return {scope,entries:entries(list)};
    }
  }
  if(path.startsWith('local-ai/')){if(path==='local-ai/settings')return d.smart.setAISettings(body);throw unavailable();}
  const e=needRepo(),repo=e.repo;
  switch(path){
    case 'run/commands':{const v=runView((body.commands||[]).map((c:any,i:number)=>({id:c.id||'c'+Date.now().toString(36)+i,name:c.name||'',command:String(c.command),raw:c.raw===true})),(body.vars||[]).filter((v:any)=>v.name),body.onCheckout===true);d.run.set(repo.root,v);return v;}
    case 'run/start':case 'run/stop':case 'run/remove':throw unavailable();
    case 'actions/settings':return e.actions.configure(body);
    case 'actions/jobs':return e.actions.jobs(body);
    case 'actions/job-log':return e.actions.jobLog(body);
    case 'smart-commit/analyze':return d.smart.analyze(repo,body,signal);
    case 'smart-commit/cancel':return d.smart.cancel(repo.root);
    case 'smart-commit/discard':return d.smart.discard(repo.root);
    case 'smart-commit/repo-prefs':return d.smart.setPrefs(repo.root,body);
    case 'smart-commit/execute':return d.smart.execute(repo,body);
    case 'conflict-radar/settings':return e.radar.configure(body);
    case 'conflict-radar/refresh':return e.radar.view();
    case 'conflict-radar/inspect':return e.radar.inspect(body);
    case 'conflict':{
      // Tela de conflitos: o arquivo com marcadores e o mesmo merge com a base (como o diff3 do Git).
      const c=typeof body.path==='string'?repo.conflicts.get(body.path):undefined;
      if(!c)throw new GitError('Esse arquivo não está mais em conflito. Atualize a tela.',409);
      const text=repo.work.get(body.path)??null;
      const diff3=c.ours!==undefined&&c.theirs!==undefined?merge3(c.base??'',c.ours,c.theirs,{ours:'ours',theirs:'theirs'},true).text:null;
      return {path:body.path,text,diff3,binary:false,tooLarge:false,missing:text===null,deleted:c.ours===undefined?'ours':c.theirs===undefined?'theirs':null,ai:false,tools:{configured:null,available:[]}};
    }
    case 'conflict/ai':case 'conflict/write':case 'conflict/editor':case 'conflict/mergetool':throw unavailable();
    case 'diff':return {diff:repo.diff(body)};
    case 'stash-files':return repo.stashFiles(body.sha);
    case 'commit-files':return repo.commitFiles(body.sha);
    case 'merge-preview':return repo.mergePreview(body);
    case 'reset-preview':return repo.resetPreview(body);
  }
  // Ferramentas avançadas (cherry-pick, revert, reset, rebase…) só existem no app de verdade.
  if(['rebase-preview','cherry-pick','revert','reset','undo-move','rebase','operation-skip','branch-rename','checkout-commit','push-branch','branch-upstream'].includes(path))throw unavailable();
  const actions:Record<string,()=>unknown>={stage:()=>repo.stage(body.paths),unstage:()=>repo.unstage(body.paths),discard:()=>repo.discard(body.paths),'undo-discard':()=>repo.undoDiscard(body.stash),commit:()=>repo.commit(body),
    switch:()=>repo.switchBranch(body.branch),fetch:()=>repo.fetch().output,'auto-fetch':()=>repo.autoFetch({minAge:Math.max(30000,Number(body.minAge)||60000)}),pull:()=>repo.pull(body),push:()=>repo.push(),
    branch:()=>repo.createBranch(body),merge:()=>repo.merge(body),'fast-forward':()=>repo.fastForward(body),'reset-to-remote':()=>repo.resetToRemote(body),'reset-undo':()=>repo.undoReset(body),'merge-abort':()=>repo.abortMerge(),tag:()=>repo.createTag(body),'tag-push':()=>repo.pushTag(body.name),
    'tag-delete':()=>repo.deleteTag(body),'branch-delete':()=>repo.deleteBranch(body),resolve:()=>repo.resolve(body),'stash-push':()=>repo.stashPush(body),'stash-apply':()=>repo.stashApply(body),
    'stash-drop':()=>repo.stashDrop(body),'stash-restore':()=>repo.stashRestore(body),'stash-branch':()=>repo.stashBranch(body)};
  if(!Object.hasOwn(actions,path))throw new GitError('Ação não encontrada.',404);
  let output:any=actions[path]();
  if(path==='push')output=output.output;
  else if(output&&typeof output==='object'&&'pushed' in output){const {pushed:_,...rest}=output;output=rest;}
  return {ok:true,output:output??''};
}

// Tempo de resposta de um servidor local: o bastante para os estados de "carregando" aparecerem.
const SLOW=new Set(['fetch','pull','push','tag-push','merge','clone/start']);
export async function demoApi(route:string,body?:unknown,signal?:AbortSignal,repo?:string){
  const name=route.split('?')[0];
  await new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(resolve,SLOW.has(name)?650:name==='state'||name==='conflict-radar'||name==='actions'?15:60);
    signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(new DOMException('Aborted','AbortError'));},{once:true});
  });
  try{
    const result=await handle(route,body,repo,signal);
    return JSON.parse(JSON.stringify(result??null));
  }catch(e){
    if((e as Error)?.name==='AbortError')throw e;
    if(e instanceof GitError)throw new Error(e.message);
    console.error('[GitBriar demo]',e);
    throw new Error(t('Falha no servidor local.'));
  }
}
