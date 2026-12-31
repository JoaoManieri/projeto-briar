import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile,writeFile,mkdir,realpath} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {GitRepository,GitError,reply} from './git.mjs';
import {CloneJobs} from './clone.mjs';
import {ghCliToken,ghCliProtocol,githubUser,githubRepos,githubEmails,validToken,DeviceLogin} from './github.mjs';
import {findGit,installPlan,gitIdentity,setGitIdentity,GitInstaller} from './setup.mjs';
import {listConfig,setConfig,unsetConfig,setScopedIdentity} from './config.mjs';
import {cleanPrefs,cleanLabel,PREFS_DEFAULT} from './prefs.mjs';
import {cleanRadarSettings,ConflictRadar,RadarQueue} from './conflict-radar.mjs';
import {conflictView,writeConflict,suggestResolution,openInEditor,runMergeTool} from './conflict.mjs';
import {GitHubActions,cleanActionsSettings} from './actions.mjs';
import {GITLAB_HOST,cleanHost,glabToken,glabProtocol,gitlabUser,gitlabRepos,validGitLabToken} from './gitlab.mjs';
import {vercelUser,validVercelToken} from './vercel.mjs';
import {Avatars} from './avatars.mjs';
import {locateInExplorer,systemOpenFile} from './explorer.mjs';
import {langOf,errorText,msg,tr} from './i18n.mjs';
import {LocalAI} from './smart-commit/ai/manager.mjs';
import {SmartCommit} from './smart-commit/index.mjs';
import {Runner} from './runner.mjs';
import {pullRequestInfo,openPullRequest,forgeFor,protectionFor,protectedRejection,protectedContext,optionsFor,openRequests} from './pull-request.mjs';
import {checkPublish,createGitHubRepo,githubOwners,createGitLabProject,gitlabNamespaces,repoContext,ruleSuggestion,aiSuggestion} from './publish.mjs';
const project=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const RADAR_ACTIONS=new Set(['commit','switch','pull','push','branch','branch-delete','merge','fast-forward','merge-abort','stash-branch','cherry-pick','revert','reset','undo-move','rebase','operation-skip','branch-rename','checkout-commit','push-branch','reset-to-remote','reset-undo','worktree-convert','worktree-prune']);
// Vários repositórios abertos ao mesmo tempo (abas). Cada pedido da interface diz qual aba é
// pelo cabeçalho X-Briar-Repo; sem ele, vale a aba ativa.
// settings.json: {tabs:[caminhos abertos, na ordem da barra], active:caminho, recent:[caminhos já usados], tabLabels:{caminho:nome dado pela pessoa}, cloneDir, cloneProtocol, github, setupDone, prefs}.
// Idioma: a interface manda o dela em X-Briar-Lang (pt, en, es) e as mensagens saem nele: erros, mensagens
// das ações, fases da instalação do Git e do clone, login do GitHub. Os módulos guardam o texto em português
// (a chave) e a tradução acontece aqui, na hora de responder.
// secrets (opcional, vem do Electron): cifra o token do GitHub com o cofre do sistema. Sem ele, o token
// colado vale só até fechar o Briar.
// oauth (testes): opções do DeviceLogin, como {base, clientId, unit}.
// aiDir: pasta dos modelos e do runtime da IA local (padrão: local-ai/ ao lado do settings.json).
// aiOptions (testes): {fetchImpl, hardware} repassados ao LocalAI.
// publishOptions (testes): {api, fetcher} da API do GitHub usada para criar repositórios (as do GitLab vêm de gitlabOptions).
// runnerOptions (testes): {env} do Runner (comandos rodados numa branch).
// gitlabOptions / vercelOptions (testes): {api, fetcher} das APIs do GitLab e da Vercel usadas pelas contas.
export async function createApp({repoPath=process.env.PINDORAMA_REPO,port=4317,persist=true,configPath,distPath,secrets,oauth,fileManager,fileOpener=systemOpenFile,actionsOptions,aiDir,aiOptions,publishOptions,gitlabOptions={},vercelOptions={},runnerOptions={}}={}){
 const config=configPath||path.join(project,'.pindorama','settings.json');
 // initialError: {path, error} do primeiro repositório salvo que não abriu (sai traduzido em startError).
 const open=new Map();let active=null,recent=[],initialError=null;
 let saved={};
 if(persist){try{saved=JSON.parse(await readFile(config,'utf8'));}catch{}}
 const radarPrefs=new Map(Object.entries(saved.conflictRadar||{}).map(([root,settings])=>[root,cleanRadarSettings(settings)]));
 const radarQueue=new RadarQueue(),radars=new Map(),actionMonitors=new Map();
 const actionsPrefs=new Map(Object.entries(saved.githubActions||{}).map(([root,value])=>[root,cleanActionsSettings(value)]));
 // Smart Commit e IA local: nada é baixado nem carregado até a pessoa pedir.
 const localAI=new LocalAI({dir:aiDir||path.join(path.dirname(config),'local-ai'),saved:saved.smartCommit?.ai||{},persist:()=>save(),...aiOptions});
 const smartCommit=new SmartCommit({ai:localAI,saved:saved.smartCommit||{},persist:()=>save()});
 // Comandos da pessoa (npm run dev…) rodando nas branches e worktrees.
 const runner=new Runner({saved:saved.runCommands,persist:()=>save(),...runnerOptions});
 // Tira a aba e tudo o que roda por ela; quem chama cuida da aba ativa e de salvar.
 function dropRepo(root){radars.get(root)?.dispose();radars.delete(root);actionMonitors.get(root)?.dispose();actionMonitors.delete(root);smartCommit.forget(root);open.delete(root);}
 function addRepo(repo){
  if(open.has(repo.root))return;
  open.set(repo.root,repo);
  actionMonitors.set(repo.root,new GitHubActions(repo,()=>githubToken(),actionsPrefs.get(repo.root),{...actionsOptions,gitlab:{token:()=>gitlabToken().catch(()=>null),host:()=>gitlabHost()},vercel:{token:()=>vercelToken().catch(()=>null)}}));
  const radar=new ConflictRadar(repo,radarPrefs.get(repo.root),radarQueue);
  radars.set(repo.root,radar);
  radar.schedule({inventory:!radar.settings.automatic});
 }
 // No Windows, acha o Git recém-instalado que ainda não está no PATH deste processo.
 await findGit();
 // fetch/pull/push em remotos https://github.com usam a conta conectada no Briar (ver GitRepository.git).
 // O mesmo para o servidor do GitLab conectado (gitlab.com ou instância própria).
 const openRepo=async p=>{const r=await GitRepository.open(p);r.githubToken=()=>githubToken().catch(()=>null);r.gitlabAuth=async()=>{const token=await gitlabToken().catch(()=>null);return token?{host:gitlabHost(),token}:null;};return r;};
 const wanted=repoPath?[repoPath]:Array.isArray(saved.tabs)?saved.tabs:saved.repository?[saved.repository]:[];
 recent=(Array.isArray(saved.recent)?saved.recent:saved.repository?[saved.repository]:[]).filter(p=>typeof p==='string');
 for(const p of wanted){try{addRepo(await openRepo(p));}catch(e){initialError={path:p,error:e};}}
 active=open.has(saved.active)?saved.active:[...open.keys()][0]||null;
 const remember=root=>{recent=[root,...recent.filter(p=>p!==root)].slice(0,30);};
 // Nome que a pessoa deu à aba (no lugar do nome da pasta). Fica guardado enquanto o caminho estiver na lista.
 let tabLabels=Object.fromEntries(Object.entries(saved.tabLabels&&typeof saved.tabLabels==='object'?saved.tabLabels:{}).map(([k,v])=>[k,cleanLabel(v)]).filter(([,v])=>v));
 for(const root of open.keys())remember(root);
 // Clone e GitHub
 const clones=new CloneJobs();
 let cloneDir=typeof saved.cloneDir==='string'?saved.cloneDir:null,cloneProtocol=['ssh','https'].includes(saved.cloneProtocol)?saved.cloneProtocol:null;
 // github: {source:'gh'} | {source:'oauth'|'token', token: cifrado pelo cofre do sistema (ou null)}
 let github=saved.github?.source==='gh'?{source:'gh'}:['oauth','token'].includes(saved.github?.source)&&typeof saved.github.token==='string'?{source:saved.github.source,token:saved.github.token}:null;
 // gitlab: {source:'glab', host} | {source:'token', host, token cifrado} · vercel: {source:'token', token cifrado}
 let gitlab=['glab','token'].includes(saved.gitlab?.source)?{source:saved.gitlab.source,host:(()=>{try{return cleanHost(saved.gitlab.host);}catch{return GITLAB_HOST;}})(),token:typeof saved.gitlab.token==='string'?saved.gitlab.token:null}:null;
 if(gitlab?.source==='token'&&!gitlab.token)gitlab=null;
 let vercel=saved.vercel?.source==='token'&&typeof saved.vercel.token==='string'?{source:'token',token:saved.vercel.token}:null;
 let setupDone=saved.setupDone===true;
 // Instalação de antes da escolha de idioma: continua em português; instalação nova segue o sistema.
 const older=!!(saved.setupDone||(Array.isArray(saved.tabs)&&saved.tabs.length));
 let prefs=cleanPrefs(saved.prefs,{...PREFS_DEFAULT,lang:older?'pt':'auto'});
 const installer=new GitInstaller();
 let sessionToken=null;const ghCache={token:null,user:null,repos:null,emails:null,at:0};
 let gitlabSession=null,vercelSession=null;const glCache={key:null,user:null,repos:null,at:0},vcCache={token:null,user:null};
 const canStore=()=>{try{return !!secrets?.available();}catch{return false;}};
 // Pasta sugerida para clonar: a última usada, senão a pasta do último repositório aberto, senão ~/Projetos.
 const defaultCloneDir=()=>{if(cloneDir&&existsSync(cloneDir))return cloneDir;const last=recent[0]&&path.dirname(recent[0]);if(last&&existsSync(last))return last;for(const d of ['Projetos','Projects','projects']){const p=path.join(homedir(),d);if(existsSync(p))return p;}return homedir();};
 let saveTail=Promise.resolve();
 function save(){
  if(!persist)return Promise.resolve();
  const result=saveTail.then(async()=>{
   await mkdir(path.dirname(config),{recursive:true});
   await writeFile(config,JSON.stringify({tabs:[...open.keys()],active,recent,tabLabels:Object.keys(tabLabels).length?tabLabels:undefined,cloneDir,cloneProtocol,github:github?.source==='gh'?{source:'gh'}:github?.token?{source:github.source,token:github.token}:undefined,gitlab:gitlab?.source==='glab'?{source:'glab',host:gitlab.host}:gitlab?.token?{source:'token',host:gitlab.host,token:gitlab.token}:undefined,vercel:vercel?.token?{source:'token',token:vercel.token}:undefined,setupDone:setupDone||undefined,prefs,githubActions:actionsPrefs.size?Object.fromEntries(actionsPrefs):undefined,conflictRadar:radarPrefs.size?Object.fromEntries(radarPrefs):undefined,smartCommit:smartCommit.state(),runCommands:runner.state()},null,2),{mode:0o600});
  });
  saveTail=result.catch(()=>{});
  return result;
 }
 // PRs/MRs abertos por clone: a lista de branches pede de novo a cada foco da janela, então guarda 60 s.
 const openCache=new Map();
 // Pull request (GitHub) e merge request (GitLab): tokens e opções de teste de cada serviço.
 const prContext=()=>({token:kind=>kind==='gitlab'?gitlabToken():githubToken(),gitlabHost:gitlabHost(),options:kind=>kind==='gitlab'?{host:gitlabHost(),...gitlabOptions}:{...publishOptions}});
 const startError=lang=>initialError?`${initialError.path}: ${errorText(initialError.error,lang)}`:'';
 // Nome da aba: o da pasta; numa worktree ligada, "principal · worktree" (ex.: projeto-figueira · features).
 const mains=new Map();
 const tabName=root=>{const r=open.get(root);if(r)mains.set(root,r.mainRoot||null);const m=mains.get(root);return m?`${path.basename(m)} · ${path.basename(root)}`:path.basename(root);};
 const workspace=lang=>({tabs:[...open.values()].map(r=>({root:r.root,name:tabName(r.root),label:tabLabels[r.root]||''})),active,recent:recent.map(root=>({root,name:tabName(root),label:tabLabels[root]||'',open:open.has(root)})),cloneDir:defaultCloneDir(),initialError:startError(lang)});
 async function githubToken(){
  if(github?.source==='gh')return ghCliToken();
  if(github?.source==='token'||github?.source==='oauth'){if(sessionToken)return sessionToken;if(github.token&&canStore()){try{return sessionToken=secrets.decrypt(github.token);}catch{return null;}}}
  return null;
 }
 // Token novo (colado ou vindo do navegador): confere a conta e guarda cifrado.
 async function useToken(source,token){await githubUserFor(token);for(const monitor of actionMonitors.values())monitor.reset();sessionToken=token;github={source,token:canStore()?secrets.encrypt(token):null};await save();}
 const device=new DeviceLogin(token=>useToken('oauth',token),oauth);
 const avatars=new Avatars(()=>githubToken());
 async function githubUserFor(token){if(ghCache.token!==token)Object.assign(ghCache,{token,user:null,repos:null,emails:null,at:0});if(!ghCache.user)ghCache.user=await githubUser(token);return ghCache.user;}
 async function githubStatus(lang){
  const [cli,cliProtocol]=await Promise.all([ghCliToken(),ghCliProtocol()]);
  const base={gh:!!cli,oauth:device.available,canStore:canStore(),protocol:cloneProtocol||cliProtocol||'https',source:github?.source||null,connected:false,user:null};
  if(!github)return base;
  const token=github.source==='gh'?cli:await githubToken();
  if(!token)return {...base,error:github.source==='gh'?tr(msg('O GitHub CLI não está mais logado. Rode gh auth login no terminal ou conecte de outro jeito.'),lang):tr(msg('O login salvo não pôde ser lido. Conecte de novo.'),lang)};
  try{return {...base,connected:true,user:await githubUserFor(token)};}catch(e){return {...base,error:errorText(e,lang)};}
 }
 // GitLab: token do glab (lido a cada uso, como o do gh) ou token colado (cifrado pelo cofre do sistema;
 // sem cofre, vale até fechar o Briar).
 const gitlabHost=()=>gitlab?.host||GITLAB_HOST;
 async function gitlabToken(){
  if(gitlab?.source==='glab')return glabToken(gitlab.host);
  if(gitlab?.source==='token'){if(gitlabSession)return gitlabSession;if(gitlab.token&&canStore()){try{return gitlabSession=secrets.decrypt(gitlab.token);}catch{return null;}}}
  return null;
 }
 async function gitlabUserFor(token,host=gitlabHost()){const key=host+'\n'+token;if(glCache.key!==key)Object.assign(glCache,{key,user:null,repos:null,at:0});if(!glCache.user)glCache.user=await gitlabUser(token,{host,...gitlabOptions});return glCache.user;}
 const resetMonitors=()=>{for(const monitor of actionMonitors.values())monitor.reset();};
 async function gitlabStatus(lang){
  const host=gitlabHost(),[cli,cliProtocol]=await Promise.all([glabToken(host),glabProtocol(host)]);
  const base={glab:!!cli,canStore:canStore(),host,protocol:cloneProtocol||cliProtocol||'https',source:gitlab?.source||null,connected:false,user:null};
  if(!gitlab)return base;
  const token=gitlab.source==='glab'?cli:await gitlabToken();
  if(!token)return {...base,error:gitlab.source==='glab'?tr(msg('O GitLab CLI não está mais logado nesse servidor. Rode glab auth login no terminal ou conecte com um token.'),lang):tr(msg('O login salvo não pôde ser lido. Conecte de novo.'),lang)};
  try{return {...base,connected:true,user:await gitlabUserFor(token,host)};}catch(e){return {...base,error:errorText(e,lang)};}
 }
 // Vercel: token colado, cifrado como os outros.
 async function vercelToken(){
  if(!vercel)return null;
  if(vercelSession)return vercelSession;
  if(vercel.token&&canStore()){try{return vercelSession=secrets.decrypt(vercel.token);}catch{return null;}}
  return null;
 }
 async function vercelUserFor(token){if(vcCache.token!==token)Object.assign(vcCache,{token,user:null});if(!vcCache.user)vcCache.user=await vercelUser(token,vercelOptions);return vcCache.user;}
 async function vercelStatus(lang){
  const base={canStore:canStore(),connected:false,user:null,source:vercel?.source||null};
  if(!vercel)return base;
  const token=await vercelToken();
  if(!token)return {...base,error:tr(msg('O login salvo não pôde ser lido. Conecte de novo.'),lang)};
  try{return {...base,connected:true,user:await vercelUserFor(token)};}catch(e){return {...base,error:errorText(e,lang)};}
 }
 // Primeiro uso: o assistente aparece se falta o Git, se falta nome/e-mail dos commits, ou se é uma
 // instalação nova (sem repositórios salvos) e o GitHub ainda não foi conectado. Sem Git, aparece sempre.
 async function setupState(lang){
  const git=await findGit();
  const identity=git.installed?await gitIdentity():{name:'',email:''};
  const needed=!git.installed||(!setupDone&&(!identity.name||!identity.email||(!github&&!recent.length)));
  return {needed,done:setupDone,git,identity,plan:git.installed?null:await installPlan(),install:installer.view(lang),platform:process.platform};
 }
 const allowedHosts=new Set([`127.0.0.1:${port}`,`localhost:${port}`,'127.0.0.1:5173','localhost:5173']);
 const origins=new Set([...allowedHosts].map(h=>'http://'+h));
 const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
 // Mensagem das ações (output.message, com modelo e valores quando tem partes variáveis) no idioma do
 // pedido; saída do Git passa como está.
 const localized=(output,lang)=>output&&typeof output==='object'&&typeof output.message==='string'?{...output,message:errorText(output,lang)}:output||'';
 async function body(req){let data='';for await(const chunk of req){data+=chunk;if(Buffer.byteLength(data)>1000000)throw new GitError('Requisição muito grande.',413);}try{return data?JSON.parse(data):{};}catch{throw new GitError('JSON inválido.');}}
 const server=http.createServer(async(req,res)=>{
  const lang=langOf(req.headers['x-briar-lang']);
  try{
   if(!allowedHosts.has(req.headers.host))throw new GitError('Host não permitido. Use localhost.',403);
   const url=new URL(req.url,'http://127.0.0.1');
   if(url.pathname.startsWith('/api/')){
    if(req.headers.origin&&!origins.has(req.headers.origin))throw new GitError('Origem não permitida.',403);
    if(req.headers['x-pindorama-client']!=='local')throw new GitError('Use a interface local do GitBriar.',403);
    if(!['GET','POST'].includes(req.method))throw new GitError('Método não permitido.',405);
    if(req.method==='POST'&&(!req.headers.origin||!String(req.headers['content-type']).startsWith('application/json')))throw new GitError('Requisição local JSON obrigatória.',403);
    let key=active;
    if(req.headers['x-briar-repo']){try{key=decodeURIComponent(String(req.headers['x-briar-repo']));}catch{throw new GitError('Repositório inválido.');}}
    const repo=key?open.get(key):null;
    const radar=repo?radars.get(repo.root):null;
    const actionMonitor=repo?actionMonitors.get(repo.root):null;
    if(url.pathname==='/api/workspace'&&req.method==='GET')return send(res,200,workspace(lang));
    if(url.pathname==='/api/clone'&&req.method==='GET')return send(res,200,clones.get(url.searchParams.get('id'),lang));
    if(url.pathname==='/api/github'&&req.method==='GET')return send(res,200,await githubStatus(lang));
    if(url.pathname==='/api/github/device'&&req.method==='GET')return send(res,200,device.view(lang));
    if(url.pathname==='/api/github/identity'&&req.method==='GET'){
     const token=await githubToken();if(!token)return send(res,200,{name:null,emails:[]});
     const user=await githubUserFor(token);
     if(!ghCache.emails)ghCache.emails=await githubEmails(token,user);
     return send(res,200,{name:user.name||user.login,emails:ghCache.emails});
    }
    if(url.pathname==='/api/gitlab'&&req.method==='GET')return send(res,200,await gitlabStatus(lang));
    if(url.pathname==='/api/gitlab/repos'&&req.method==='GET'){
     const token=await gitlabToken();if(!token)throw new GitError('Conecte o GitLab primeiro.',401);
     await gitlabUserFor(token);
     if(!glCache.repos||url.searchParams.has('refresh')||Date.now()-glCache.at>60000){glCache.repos=await gitlabRepos(token,{host:gitlabHost(),...gitlabOptions});glCache.at=Date.now();}
     return send(res,200,{repos:glCache.repos});
    }
    if(url.pathname==='/api/vercel'&&req.method==='GET')return send(res,200,await vercelStatus(lang));
    if(url.pathname==='/api/setup'&&req.method==='GET')return send(res,200,await setupState(lang));
    if(url.pathname==='/api/prefs'&&req.method==='GET')return send(res,200,prefs);
    // Configurações do Git: scope=global (~/.gitconfig) ou local (o repositório da aba).
    if(url.pathname==='/api/git-config'&&req.method==='GET'){const scope=url.searchParams.get('scope');return send(res,200,{scope,entries:await listConfig(scope,scope==='local'?repo:null)});}
    if(url.pathname==='/api/avatars'&&req.method==='GET'){if(!repo)throw new GitError('Essa aba não está mais aberta.',404);return send(res,200,{avatars:await avatars.forRepo(repo)});}
    if(url.pathname==='/api/github/repos'&&req.method==='GET'){
     const token=await githubToken();if(!token)throw new GitError('Conecte o GitHub primeiro.',401);
     await githubUserFor(token);
     if(!ghCache.repos||url.searchParams.has('refresh')||Date.now()-ghCache.at>60000){ghCache.repos=await githubRepos(token);ghCache.at=Date.now();}
     return send(res,200,{repos:ghCache.repos});
    }
    if(url.pathname==='/api/state'&&req.method==='GET'){
     if(!repo){if(key)throw new GitError('Essa aba não está mais aberta.',404);return send(res,200,{status:null,history:null,initialError:startError(lang)});}
     radar.schedule({probe:true});
     return send(res,200,{status:await repo.status(lang),history:await repo.history(lang),initialError:''});
    }
    if(url.pathname==='/api/actions'&&req.method==='GET'){
     if(!actionMonitor)throw new GitError('Essa aba não está mais aberta.',404);
     await actionMonitor.open({visible:url.searchParams.get('visible')==='1',current:url.searchParams.get('current')==='1',refresh:url.searchParams.get('refresh')==='1',branch:url.searchParams.has('branch')?url.searchParams.get('branch'):undefined,page:url.searchParams.get('page')||undefined});
     return send(res,200,actionMonitor.view(lang));
    }
    if(url.pathname==='/api/conflict-radar'&&req.method==='GET'){
     if(!radar)throw new GitError('Essa aba não está mais aberta.',404);
     return send(res,200,radar.view());
    }
    // Publicar no GitHub (repositório sem remoto): contas onde dá para criar, sugestão de nome e descrição
    // por regra e se há IA local pronta para sugerir.
    if(url.pathname==='/api/publish/github'&&req.method==='GET'){
     if(!repo)throw key?new GitError('Essa aba não está mais aberta.',404):new GitError('Abra um clone local primeiro.');
     const [token,ctx,ai]=await Promise.all([githubToken(),repoContext(repo),localAI.ready().catch(()=>false)]);
     const base={suggestion:ruleSuggestion(ctx),ai,protocol:github?.source==='gh'&&await ghCliProtocol()==='ssh'?'ssh':'https'};
     if(!token)return send(res,200,{...base,connected:false,owners:[]});
     const user=await githubUserFor(token);
     return send(res,200,{...base,connected:true,owners:await githubOwners(token,user,publishOptions)});
    }
    // O mesmo para o GitLab: a conta e os grupos onde a pessoa pode criar projetos.
    if(url.pathname==='/api/publish/gitlab'&&req.method==='GET'){
     if(!repo)throw key?new GitError('Essa aba não está mais aberta.',404):new GitError('Abra um clone local primeiro.');
     const [token,ctx,ai]=await Promise.all([gitlabToken(),repoContext(repo),localAI.ready().catch(()=>false)]);
     const base={suggestion:ruleSuggestion(ctx),ai,host:gitlabHost(),protocol:gitlab?.source==='glab'&&await glabProtocol(gitlabHost())==='ssh'?'ssh':'https'};
     if(!token)return send(res,200,{...base,connected:false,owners:[]});
     const user=await gitlabUserFor(token);
     return send(res,200,{...base,connected:true,owners:(await gitlabNamespaces(token,user,{host:gitlabHost(),...gitlabOptions})).map(({id,...o})=>o)});
    }
    // Pull request / merge request de uma branch: o que vai entrar, destino, sugestão e se já existe um aberto.
    if(url.pathname.startsWith('/api/pull-request')&&req.method==='GET'){
     if(!repo)throw key?new GitError('Essa aba não está mais aberta.',404):new GitError('Abra um clone local primeiro.');
     const q=url.searchParams;
     if(url.pathname==='/api/pull-request/forge')return send(res,200,await forgeFor(repo,gitlabHost()));
     if(url.pathname==='/api/pull-request/options')return send(res,200,await optionsFor(repo,{remote:q.get('remote'),type:q.get('type')},prContext()));
     if(url.pathname==='/api/pull-request/open'){
      const hit=openCache.get(repo.root);
      if(hit&&!q.has('refresh')&&Date.now()-hit.at<60000)return send(res,200,hit.data);
      const data=await openRequests(repo,prContext());
      openCache.set(repo.root,{at:Date.now(),data});
      return send(res,200,data);
     }
     if(url.pathname==='/api/pull-request/protected')return send(res,200,await protectionFor(repo,q.get('branch'),prContext()));
     if(url.pathname==='/api/pull-request')return send(res,200,await pullRequestInfo(repo,{branch:q.get('branch')||undefined,target:q.get('target')||undefined,from:q.get('from')||undefined},prContext(),lang));
    }
    if(url.pathname==='/api/local-ai'&&req.method==='GET')return send(res,200,await localAI.view());
    if(url.pathname==='/api/local-ai/settings'&&req.method==='GET')return send(res,200,localAI.settings);
    if(url.pathname==='/api/smart-commit/progress'&&req.method==='GET'){if(!repo)throw new GitError('Essa aba não está mais aberta.',404);return send(res,200,smartCommit.progress(repo.root));}
    if(url.pathname==='/api/smart-commit/repo-prefs'&&req.method==='GET'){if(!repo)throw new GitError('Essa aba não está mais aberta.',404);return send(res,200,smartCommit.prefs(repo.root));}
    // Comandos rodados nas branches e worktrees: os salvos, o que está rodando e a saída de cada um.
    if((url.pathname==='/api/run'||url.pathname==='/api/run/output')&&req.method==='GET'){
     if(!repo)throw new GitError('Essa aba não está mais aberta.',404);
     return send(res,200,url.pathname==='/api/run'?await runner.view(repo):runner.output(repo,Number(url.searchParams.get('id')),Number(url.searchParams.get('from')||0)));
    }
    if(req.method!=='POST')throw new GitError('Rota não encontrada.',404);
    const input=await body(req);
    // Abas: abrir (ou ir para) um repositório, ativar, fechar, tirar da lista de recentes.
    // replace: a aba que dá lugar à nova, na mesma posição (checkout de worktree na mesma aba). Se o destino já
    // está aberto em outra aba, só vai para ela.
    if(url.pathname==='/api/workspace/open'||url.pathname==='/api/repository'){
     const next=await openRepo(input.path);
     const order=[...open.keys()],swap=order.includes(input.replace)&&!open.has(next.root);
     addRepo(next);
     if(swap){
      dropRepo(input.replace);
      const entries=order.map(r=>r===input.replace?next.root:r).map(r=>[r,open.get(r)]);open.clear();for(const [r,repo] of entries)open.set(r,repo);
     }
     active=next.root;remember(next.root);initialError=null;await save();
     return send(res,200,{ok:true,root:next.root,workspace:workspace(lang)});
    }
    if(url.pathname==='/api/workspace/activate'){if(!open.has(input.root))throw new GitError('Essa aba não está aberta.',404);active=input.root;await save();return send(res,200,{ok:true,workspace:workspace(lang)});}
    if(url.pathname==='/api/workspace/close'){
     const keys=[...open.keys()],i=keys.indexOf(input.root);
     if(i>=0){const group=runner.key(open.get(input.root));dropRepo(input.root);if(![...open.values()].some(r=>runner.key(r)===group))runner.forget(group);if(active===input.root){const rest=[...open.keys()];active=rest[Math.min(i,rest.length-1)]||null;}await save();}
     return send(res,200,{ok:true,workspace:workspace(lang)});
    }
    // Nova ordem das abas (arrastadas na barra ou nas Configurações): a lista tem de ter as mesmas abas abertas.
    if(url.pathname==='/api/workspace/reorder'){
     const roots=Array.isArray(input.roots)?input.roots:[];
     if(roots.length!==open.size||new Set(roots).size!==roots.length||!roots.every(r=>open.has(r)))throw new GitError('A lista de abas mudou. Tente de novo.',409);
     const entries=roots.map(r=>[r,open.get(r)]);open.clear();for(const [r,repo] of entries)open.set(r,repo);
     await save();return send(res,200,{ok:true,workspace:workspace(lang)});
    }
    // Nome da aba: vazio volta para o nome da pasta.
    if(url.pathname==='/api/workspace/rename'){
     if(typeof input.root!=='string'||!open.has(input.root)&&!recent.includes(input.root))throw new GitError('Essa aba não está aberta.',404);
     if(input.label!=null&&typeof input.label!=='string')throw new GitError('Nome de aba inválido.');
     const label=cleanLabel(input.label);
     if(label&&label!==path.basename(input.root))tabLabels={...tabLabels,[input.root]:label};else{const {[input.root]:_,...rest}=tabLabels;tabLabels=rest;}
     await save();return send(res,200,{ok:true,workspace:workspace(lang)});
    }
    if(url.pathname==='/api/workspace/forget'){recent=recent.filter(p=>p!==input.root);if(!open.has(input.root)){const {[input.root]:_,...rest}=tabLabels;tabLabels=rest;}await save();return send(res,200,{ok:true,workspace:workspace(lang)});}
    // Clonar: começa em segundo plano; a interface acompanha por GET /api/clone?id=…. Quando termina, o
    // clone abre numa aba nova.
    if(url.pathname==='/api/clone/start'){
     if(['ssh','https'].includes(input.protocol))cloneProtocol=input.protocol;
     const token=/^https:\/\/github\.com\//i.test(String(input.url||'').trim())?await githubToken().catch(()=>null):null;
     const lab=String(input.url||'').trim().toLowerCase().startsWith(`https://${gitlabHost()}/`)?await gitlabToken().catch(()=>null):null;
     const job=await clones.start({url:input.url,parent:input.parent,name:input.name,token,gitlab:lab?{host:gitlabHost(),token:lab}:null},async dest=>{const r=await openRepo(dest);addRepo(r);active=r.root;remember(r.root);initialError=null;await save();return r.root;},lang);
     cloneDir=path.dirname(job.dest);await save();
     return send(res,200,job);
    }
    if(url.pathname==='/api/clone/cancel')return send(res,200,clones.cancel(input.id,lang));
    if(url.pathname==='/api/github/connect'){
     device.cancel();
     if(input.source==='gh'){const token=await ghCliToken();if(!token)throw new GitError('O GitHub CLI não está instalado ou não está logado. Rode gh auth login no terminal, ou conecte de outro jeito.');await githubUserFor(token);for(const monitor of actionMonitors.values())monitor.reset();github={source:'gh'};sessionToken=null;await save();}
     else if(input.source==='token'){const token=String(input.token||'').trim();if(!validToken(token))throw new GitError('Esse token não parece válido. Copie de novo o token gerado no GitHub.');await useToken('token',token);}
     else throw new GitError('Forma de conexão inválida.');
     return send(res,200,await githubStatus(lang));
    }
    if(url.pathname==='/api/github/device/start')return send(res,200,await device.start(lang));
    if(url.pathname==='/api/github/device/cancel')return send(res,200,device.cancel());
    if(url.pathname==='/api/github/disconnect'){device.cancel();for(const monitor of actionMonitors.values())monitor.reset();github=null;sessionToken=null;Object.assign(ghCache,{token:null,user:null,repos:null,emails:null,at:0});await save();return send(res,200,await githubStatus(lang));}
    // GitLab: glab (CLI) ou token pessoal, em gitlab.com ou num servidor próprio.
    if(url.pathname==='/api/gitlab/connect'){
     const host=cleanHost(input.host);
     if(input.source==='glab'){const token=await glabToken(host);if(!token)throw new GitError('O GitLab CLI não está instalado ou não está logado nesse servidor. Rode glab auth login no terminal, ou conecte com um token.');await gitlabUserFor(token,host);gitlab={source:'glab',host,token:null};gitlabSession=null;}
     else if(input.source==='token'){const token=String(input.token||'').trim();if(!validGitLabToken(token))throw new GitError('Esse token não parece válido. Copie de novo o token gerado no GitLab.');await gitlabUserFor(token,host);gitlabSession=token;gitlab={source:'token',host,token:canStore()?secrets.encrypt(token):null};}
     else throw new GitError('Forma de conexão inválida.');
     resetMonitors();await save();
     return send(res,200,await gitlabStatus(lang));
    }
    if(url.pathname==='/api/gitlab/disconnect'){gitlab=null;gitlabSession=null;Object.assign(glCache,{key:null,user:null,repos:null,at:0});resetMonitors();await save();return send(res,200,await gitlabStatus(lang));}
    if(url.pathname==='/api/vercel/connect'){
     const token=String(input.token||'').trim();
     if(!validVercelToken(token))throw new GitError('Esse token não parece válido. Copie de novo o token criado na Vercel.');
     await vercelUserFor(token);vercelSession=token;vercel={source:'token',token:canStore()?secrets.encrypt(token):null};
     resetMonitors();await save();
     return send(res,200,await vercelStatus(lang));
    }
    if(url.pathname==='/api/vercel/disconnect'){vercel=null;vercelSession=null;Object.assign(vcCache,{token:null,user:null});resetMonitors();await save();return send(res,200,await vercelStatus(lang));}
    if(url.pathname==='/api/setup/install-git')return send(res,200,await installer.start(lang));
    if(url.pathname==='/api/setup/identity')return send(res,200,await setGitIdentity(input));
    if(url.pathname==='/api/prefs'){prefs=cleanPrefs(input,prefs);await save();return send(res,200,prefs);}
    if(url.pathname.startsWith('/api/git-config/')){
     const scope=input.scope,target=scope==='local'?repo:null,op=url.pathname.slice(16);
     if(scope==='local'&&!repo)throw new GitError('Abra um repositório para mexer nas configurações dele.');
     const entries=op==='set'?await setConfig(scope,target,input.key,input.value):op==='unset'?await unsetConfig(scope,target,input.key):op==='identity'?await setScopedIdentity(scope,target,input):null;
     if(!entries)throw new GitError('Ação não encontrada.',404);
     if(target)radar.schedule();else for(const value of radars.values())value.schedule();
     return send(res,200,{scope,entries});
    }
    if(url.pathname==='/api/setup/done'){setupDone=true;await save();return send(res,200,await setupState(lang));}
    // IA local: configurações, runtime e modelos. Downloads só começam por pedido explícito da interface.
    if(url.pathname.startsWith('/api/local-ai/')){
     const op=url.pathname.slice(14);
     const routes={
      'hardware/refresh':async()=>{await localAI.hardware(true);return localAI.view();},
      'runtime/install':()=>localAI.installRuntime(input.variant),
      'runtime/cancel':()=>localAI.cancelRuntime(),
      'runtime/remove':()=>localAI.removeRuntime(),
      'runtime/custom':()=>localAI.useCustomRuntime(input.path),
      'model/download':()=>localAI.download(input.id),
      'model/cancel':()=>localAI.cancelDownload(input.id),
      'model/remove':()=>localAI.remove(input.id),
      'model/select':()=>localAI.select(input.id),
      'model/import':()=>localAI.importModel(input.path,input.name),
      settings:()=>localAI.setSettings(input),
     };
     if(op==='model/benchmark'){
      const controller=new AbortController(),abort=()=>controller.abort(new Error('cancelled'));res.once('close',abort);
      try{const result=await localAI.benchmark(input.id,{signal:controller.signal,lang});return send(res,200,{result,view:await localAI.view()});}
      catch(e){if(e?.code&&!(e instanceof GitError))throw new GitError('O benchmark falhou ({code}).',500,{code:String(e.code).slice(0,60)});throw e;}
      finally{res.off('close',abort);}
     }
     if(!Object.hasOwn(routes,op))throw new GitError('Ação não encontrada.',404);
     return send(res,200,await routes[op]());
    }
    if(!repo)throw key?new GitError('Essa aba não está mais aberta.',404):new GitError('Abra um clone local primeiro.');
    if(url.pathname==='/api/actions/settings'){
     await actionMonitor.configure(input);actionsPrefs.set(repo.root,actionMonitor.settings);await save();
     await actionMonitor.refresh({force:true});return send(res,200,actionMonitor.view(lang));
    }
    if(url.pathname==='/api/actions/jobs'){
     const controller=new AbortController(),abort=()=>controller.abort();res.once('close',abort);
     try{return send(res,200,await actionMonitor.jobs(input,controller.signal));}finally{res.off('close',abort);}
    }
    if(url.pathname==='/api/actions/job-log'){
     const controller=new AbortController(),abort=()=>controller.abort();res.once('close',abort);
     try{return send(res,200,await actionMonitor.jobLog(input,controller.signal));}finally{res.off('close',abort);}
    }
    if(url.pathname==='/api/publish/suggest'){
     const controller=new AbortController(),abort=()=>controller.abort(new Error('cancelled'));res.once('close',abort);
     try{return send(res,200,await aiSuggestion(repo,localAI,{lang,signal:controller.signal}));}
     catch(e){if(!controller.signal.aborted&&e?.code&&!(e instanceof GitError))throw new GitError('A IA local não conseguiu sugerir ({code}).',500,{code:String(e.code).slice(0,60)});throw e;}
     finally{res.off('close',abort);}
    }
    // Cria o repositório no GitHub ou no GitLab, liga como origin e envia a branch atual (com upstream).
    // Sem commits, só cria e liga: o push fica para depois do primeiro commit.
    if(url.pathname==='/api/publish/github'||url.pathname==='/api/publish/gitlab'){
     const lab=url.pathname.endsWith('/gitlab');
     const token=lab?await gitlabToken():await githubToken();
     if(!token)throw lab?new GitError('Conecte o GitLab primeiro.',401):new GitError('Conecte o GitHub primeiro.',401);
     const data=checkPublish(input,lab?'gitlab':'github');
     const before=await repo.status(lang);
     if(before.remotes.length)throw new GitError('Este repositório já tem remoto configurado. Use o Push.',409);
     let created;
     if(lab){
      // O grupo vem da lista do próprio GitLab (o id nunca vem da interface).
      const host=gitlabHost(),user=await gitlabUserFor(token);
      const namespace=(await gitlabNamespaces(token,user,{host,...gitlabOptions})).find(o=>o.login.toLowerCase()===data.owner.toLowerCase());
      if(!namespace)throw new GitError('Escolha a conta ou o grupo do GitLab.');
      created=await createGitLabProject(token,{...data,namespace},{host,...gitlabOptions});
      glCache.repos=null;
     }else{
      const user=await githubUserFor(token);
      created=await createGitHubRepo(token,{...data,user:user.login},publishOptions);
      ghCache.repos=null;
     }
     try{await repo.addRemote('origin',input.protocol==='ssh'?created.ssh:created.https);}
     finally{radar.schedule();}
     const done=extra=>send(res,200,{ok:true,output:{...extra,url:created.htmlUrl,fullName:created.fullName}});
     if(!before.head||!before.branch)return done(localized(lab?reply(msg('{name} criado no GitLab e ligado como origin. Faça o primeiro commit e depois o Push.'),{name:created.fullName}):reply(msg('{name} criado no GitHub e ligado como origin. Faça o primeiro commit e depois o Push.'),{name:created.fullName}),lang));
     let out;
     try{out=await repo.push();}
     catch(e){throw lab?new GitError('{name} foi criado no GitLab e ligado como origin, mas o push falhou. Tente de novo pelo botão Push.\n\n{output}',409,{name:created.fullName,output:e.message}):new GitError('{name} foi criado no GitHub e ligado como origin, mas o push falhou. Tente de novo pelo botão Push.\n\n{output}',409,{name:created.fullName,output:e.message});}
     finally{radar.schedule();}
     if(out?.pushed&&actionMonitors.get(repo.root)===actionMonitor)void actionMonitor.pushed(out.pushed);
     return done(localized(reply(msg('Publicado em {name}.'),{name:created.fullName}),lang));
    }
    // Abre o PR/MR (envia a branch antes, se preciso) ou só envia e devolve a página de criação no navegador.
    if(url.pathname==='/api/pull-request'){
     let out;
     try{out=await openPullRequest(repo,input,prContext(),lang);}
     finally{openCache.delete(repo.root);if(radars.get(repo.root)===radar)radar.schedule();}
     const {pushed,...result}=out;
     if(pushed&&actionMonitors.get(repo.root)===actionMonitor)void actionMonitor.pushed(pushed);
     return send(res,200,{ok:true,output:localized(result,lang)});
    }
    if(url.pathname==='/api/run/commands')return send(res,200,await runner.configure(repo,input));
    if(url.pathname==='/api/run/start')return send(res,200,await runner.start(repo,input));
    if(url.pathname==='/api/run/stop')return send(res,200,await runner.stop(repo,input.id));
    if(url.pathname==='/api/run/remove')return send(res,200,await runner.remove(repo,input.id));
    if(url.pathname==='/api/explorer')return send(res,200,await locateInExplorer(repo.root,input,fileManager));
    // Smart Commit: analisar não mexe no repositório; executar cria só os commits aprovados.
    if(url.pathname==='/api/smart-commit/analyze'){
     const controller=new AbortController(),abort=()=>controller.abort(new Error('cancelled'));res.once('close',abort);
     try{return send(res,200,await smartCommit.analyze(repo,{regenerate:input.regenerate===true,uiLang:lang,scope:input.scope},controller.signal));}
     finally{res.off('close',abort);}
    }
    if(url.pathname==='/api/smart-commit/cancel')return send(res,200,smartCommit.cancel(repo.root));
    if(url.pathname==='/api/smart-commit/discard')return send(res,200,smartCommit.discard(repo.root));
    if(url.pathname==='/api/smart-commit/repo-prefs')return send(res,200,await smartCommit.setPrefs(repo.root,input));
    if(url.pathname==='/api/smart-commit/execute'){
     try{
      const result=await smartCommit.execute(repo,input);
      const f=result.failed;
      return send(res,200,{...result,failed:f?{id:f.id,error:f.error==='cancelled'?'cancelled':errorText({message:f.error,template:f.template,vars:f.vars},lang)}:null});
     }finally{if(radars.get(repo.root)===radar)radar.schedule();}
    }
    if(url.pathname==='/api/conflict-radar/settings'){
     const settings=cleanRadarSettings(input,{strict:true});
     radar.configure(settings);radarPrefs.set(repo.root,settings);await save();
     return send(res,200,radar.view());
    }
    if(url.pathname==='/api/conflict-radar/refresh'){
     radar.schedule({manual:true});return send(res,200,radar.view());
    }
    if(url.pathname==='/api/conflict-radar/inspect'){
     const controller=new AbortController();
     const abort=()=>controller.abort();
     res.once('close',abort);
     try{return send(res,200,await radar.inspect(input,controller.signal));}
     finally{res.off('close',abort);}
    }
    // Tela de conflitos: os lados do conflito, IA local por trecho e ferramentas externas.
    if(url.pathname==='/api/conflict')return send(res,200,await conflictView(repo,input.path,{ai:localAI}));
    if(url.pathname==='/api/conflict/write')return send(res,200,await writeConflict(repo,input));
    if(url.pathname==='/api/conflict/editor')return send(res,200,await openInEditor(repo,input,fileOpener));
    if(url.pathname==='/api/conflict/ai'||url.pathname==='/api/conflict/mergetool'){
     const controller=new AbortController();
     const abort=()=>controller.abort();
     res.once('close',abort);
     try{return send(res,200,url.pathname==='/api/conflict/ai'?await suggestResolution(localAI,input,{signal:controller.signal,lang}):await runMergeTool(repo,input,{signal:controller.signal}));}
     finally{res.off('close',abort);if(url.pathname==='/api/conflict/mergetool'&&radars.get(repo.root)===radar)radar.schedule();}
    }
    if(url.pathname==='/api/diff')return send(res,200,{diff:await repo.diff(input,lang)});
    if(url.pathname==='/api/stash-files')return send(res,200,await repo.stashFiles(input.sha));
    if(url.pathname==='/api/commit-files')return send(res,200,await repo.commitFiles(input.sha));
    if(url.pathname==='/api/merge-preview')return send(res,200,await repo.mergePreview(input));
    if(url.pathname==='/api/rebase-preview')return send(res,200,await repo.rebasePreview(input));
    if(url.pathname==='/api/reset-preview')return send(res,200,await repo.resetPreview(input));
    if(url.pathname==='/api/worktree-preview')return send(res,200,await repo.worktreePreview(input));
    const actions={stage:()=>repo.stage(input.paths),unstage:()=>repo.unstage(input.paths),discard:()=>repo.discard(input.paths),'undo-discard':()=>repo.undoDiscard(input.stash),commit:()=>repo.commit(input),switch:()=>repo.switchBranch(input.branch,{autoStash:input.autoStash===true}),fetch:()=>repo.fetch(),'auto-fetch':()=>repo.autoFetch({minAge:Math.max(30000,Number(input.minAge)||60000)}),pull:()=>repo.pull({...input,autoStash:input.autoStash===true}),push:()=>repo.push({force:input.force===true}),branch:()=>repo.createBranch(input),merge:()=>repo.merge({...input,autoStash:input.autoStash===true}),'fast-forward':()=>repo.fastForward(input),'reset-to-remote':()=>repo.resetToRemote(input),'reset-undo':()=>repo.undoReset(input),'merge-abort':()=>repo.abortMerge(),tag:()=>repo.createTag(input),'tag-push':()=>repo.pushTag(input.name),'tag-delete':()=>repo.deleteTag(input),'branch-delete':()=>repo.deleteBranch(input),resolve:()=>repo.resolve(input),'stash-push':()=>repo.stashPush(input),'stash-apply':()=>repo.stashApply(input),'stash-drop':()=>repo.stashDrop(input),'stash-restore':()=>repo.stashRestore(input),'stash-branch':()=>repo.stashBranch(input),'cherry-pick':()=>repo.cherryPick({...input,autoStash:input.autoStash===true}),revert:()=>repo.revert({...input,autoStash:input.autoStash===true}),reset:()=>repo.reset(input),'undo-move':()=>repo.undoMove({...input,autoStash:input.autoStash===true}),rebase:()=>repo.rebase({...input,autoStash:input.autoStash===true}),'operation-skip':()=>repo.skipOperation(),'branch-rename':()=>repo.renameBranch(input),'checkout-commit':()=>repo.checkoutCommit({...input,autoStash:input.autoStash===true}),'push-branch':()=>repo.pushBranch(input),'branch-upstream':()=>repo.setUpstream(input),'worktree-convert':()=>repo.convertWorktree(input),'worktree-prune':()=>repo.pruneWorktrees(input)};
    const name=url.pathname.slice(5);const action=Object.hasOwn(actions,name)?actions[name]:null;if(!action)throw new GitError('Ação não encontrada.',404);
    // A pasta da worktree vai ser apagada: o que roda nela para antes.
    if(name==='worktree-convert'&&input.remove!==false)await runner.stopIn(input.path);
    let output;
    try{output=await action();}
    catch(e){
     // Branch protegida no remoto: explica e diz à interface de qual branch abrir o PR/MR.
     if(name==='push'&&e instanceof GitError&&protectedRejection(e.message)){
      const context=await protectedContext(repo).catch(()=>null);
      if(context)throw Object.assign(new GitError('{branch} é protegida em {remote}: o servidor só aceita alterações por pull request (merge request no GitLab).\n\n{output}',409,{branch:context.target,remote:context.remote,output:e.message}),{details:{code:'protected-branch',...context}});
     }
     throw e;
    }
    finally{if(RADAR_ACTIONS.has(name)&&radars.get(repo.root)===radar)radar.schedule();}
    if(['push','push-branch','tag','tag-push'].includes(name)&&output?.pushed&&actionMonitors.get(repo.root)===actionMonitor)void actionMonitor.pushed(output.pushed);
    if(name==='fetch'||(name==='auto-fetch'&&output?.fetched))radar.schedule();
    if(name!=='push'&&output?.pushed){const {pushed,...publicOutput}=output;output=publicOutput;}
    return send(res,200,{ok:true,output:localized(name==='push'?output.output:output,lang)});
   }
   if(req.method!=='GET')throw new GitError('Método não permitido.',405);
   const dist=distPath||path.join(project,'dist');let file=path.resolve(dist,'.'+decodeURIComponent(url.pathname));
   if(!file.startsWith(dist+path.sep)&&file!==dist)throw new GitError('Caminho inválido.',403);
   if(path.basename(file).startsWith('.'))throw new GitError('Não encontrado.',404);
   try{const actual=await realpath(file);if(!actual.startsWith(dist+path.sep))throw new Error();const data=await readFile(actual);const ext=path.extname(file);res.writeHead(200,{'Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.json':'application/json'})[ext]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});res.end(data);}catch{
    try{const html=await readFile(path.join(dist,'index.html'));res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html);}catch{send(res,404,{error:tr(msg('Frontend não compilado. Use npm run dev ou npm run build.'),lang)});}
   }
  }catch(e){if(!res.destroyed)send(res,e?.status||500,{error:e?.message?errorText(e,lang):tr(msg('Falha no servidor local.'),lang),...(e instanceof GitError&&e.details?{details:e.details}:{})});}
 });
 let radarProbe;
 server.on('listening',()=>{
  // Also observe terminal operations in open, inactive tabs. This only reads local refs.
  radarProbe=setInterval(()=>{for(const radar of radars.values())radar.schedule({probe:true});},15000);
  radarProbe.unref();
 });
 server.on('close',()=>{clearInterval(radarProbe);runner.dispose();localAI.dispose();for(const radar of radars.values())radar.dispose();for(const monitor of actionMonitors.values())monitor.dispose();});
 return {server,getRepository:()=>active?open.get(active)||null:null,dispose:()=>runner.dispose()};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const port=Number(process.env.BRIAR_DEV_API_PORT??4317);
 const app=await createApp({port});app.server.on('error',e=>{console.error('Servidor Git:',e.message);process.exit(1);});app.server.listen(port,'127.0.0.1',()=>console.log(`GitBriar Git local: http://127.0.0.1:${port} (API somente neste computador)`));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{app.dispose();app.server.close(()=>process.exit(0));});
}
