// Modo demonstração · Smart Commit, Conflict Radar e GitHub Actions sobre o repositório em memória.
// O Smart Commit usa o mesmo planejador do servidor (server/smart-commit/planner.mjs: regras, sem IA);
// o Radar usa o merge simulado do DemoRepo; o Actions inventa execuções que andam com o relógio.
import {buildPlan} from '../../server/smart-commit/planner.mjs';
import {analyzeSubjects} from '../../server/smart-commit/history.mjs';
import {AI_DEFAULTS,REPO_DEFAULTS,cleanAISettings,cleanRepoPrefs,effectiveOptions} from '../../server/smart-commit/settings.mjs';
import {languageOf,enclosingSymbol,declarationOf,isComment,isImport,identifiers,stringLiterals,importTargets} from '../../server/smart-commit/structure.mjs';
import {MODELS,RUNTIME_TAG} from '../../server/smart-commit/ai/catalog.mjs';
import {getLang} from '../i18n';
import {DemoRepo,GitError,type Tree} from './repo';
import {diffLines,fileDiff,hash,lines} from './text';

const wait=(ms:number,signal?:AbortSignal)=>new Promise<void>((resolve,reject)=>{const timer=setTimeout(resolve,ms);signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(new DOMException('Aborted','AbortError'));},{once:true});});
const subjectOf=(m:string)=>m.split('\n')[0];

// ================================================================ Smart Commit
type Unit=Record<string,any>&{id:string;type:'hunk'|'file';path:string};
type Session={snapshotId:string;scope:'all'|'staged';head:string|null;units:Unit[];base:Tree;final:Map<string,string|undefined>;applied:Set<string>;committed:Set<string>};

/** Sinais estruturais de um trecho (cópia de structureOf em server/smart-commit/diff.mjs, que lê o disco). */
function structureOf(removed:string[],added:string[],lang:string|null){
  const declRemoved:any[]=[],declAdded:any[]=[];
  for(const l of removed){const d=declarationOf(l,lang);if(d)declRemoved.push(d);}
  for(const l of added){const d=declarationOf(l,lang);if(d)declAdded.push(d);}
  const sig=new Map(declRemoved.map(d=>[d.name,d.signature]));
  const changedSignatures=declAdded.filter(d=>sig.has(d.name)&&sig.get(d.name)!==d.signature).map(d=>d.name);
  const addedNames=new Set(declAdded.map(d=>d.name)),removedNames=new Set(declRemoved.map(d=>d.name));
  const nonEmpty=(a:string[])=>a.filter(l=>l.trim());
  const r=nonEmpty(removed),a=nonEmpty(added);
  const squash=(list:string[])=>list.join('').replace(/\s+/g,'');
  const importLines=[...r,...a].filter(l=>isImport(l,lang)).length;
  return {
    declared:[...addedNames].filter(n=>!removedNames.has(n)),removedDecls:[...removedNames].filter(n=>!addedNames.has(n)),changedSignatures,
    touchedDecls:[...new Set([...addedNames,...removedNames])],
    whitespaceOnly:removed.length+added.length>0&&squash(removed)===squash(added),
    commentOnly:r.length+a.length>0&&[...r,...a].every(l=>isComment(l,lang)),
    importOnly:r.length+a.length>0&&importLines===r.length+a.length,importsChanged:importLines>0,
    imports:[...importTargets(a,lang)],idsAdded:[...identifiers(a)].slice(0,200),idsRemoved:[...identifiers(r)].slice(0,200),strings:[...stringLiterals(a)].slice(0,50),
  };
}
const UNIT_FIELDS=['id','type','path','oldPath','status','lang','oldStart','newStart','removed','added','before','after','additions','deletions','symbol','binary','link','reason','truncated','declared','changedSignatures','class'];

export class DemoSmartCommit{
  sessions=new Map<string,Session>();jobs=new Map<string,{stage:string;startedAt:string;controller:AbortController}>();
  repoPrefs=new Map<string,Record<string,unknown>>();ai={...AI_DEFAULTS} as Record<string,any>;
  prefs(root:string){return {...REPO_DEFAULTS,...this.repoPrefs.get(root)};}
  setPrefs(root:string,input:unknown){const next=cleanRepoPrefs(input,this.prefs(root));this.repoPrefs.set(root,next);return next;}
  progress(root:string){const j=this.jobs.get(root);return j?{running:true,stage:j.stage,done:null,total:null,startedAt:j.startedAt}:{running:false};}
  cancel(root:string){this.jobs.get(root)?.controller.abort();return {ok:true};}
  discard(root:string){this.sessions.delete(root);return {ok:true};}

  /** Estilo do repositório e arquivos que mudam juntos, no formato de repoHistory (server/smart-commit/history.mjs). */
  private history(repo:DemoRepo){
    const list=[...repo.reach(repo.head)].map(id=>repo.commits.get(id)!).filter(c=>c.parents.length<2).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
    const count=new Map<string,number>(),pair=new Map<string,number>();
    for(const c of list){
      const parent=c.parents[0]?repo.commits.get(c.parents[0])!.tree:new Map();
      const files=[...new Set([...parent.keys(),...c.tree.keys()])].filter(p=>parent.get(p)!==c.tree.get(p));
      for(const f of files)count.set(f,(count.get(f)||0)+1);
      for(let i=0;i<files.length;i++)for(let j=i+1;j<files.length;j++){const k=files[i]<files[j]?files[i]+'\0'+files[j]:files[j]+'\0'+files[i];pair.set(k,(pair.get(k)||0)+1);}
    }
    return {style:analyzeSubjects(list.map(c=>subjectOf(c.message))),count,pair,commits:list.length};
  }
  private snapshot(repo:DemoRepo,scope:'all'|'staged'){
    if(repo.merging)throw new GitError('Conclua ou aborte o merge em andamento antes de usar o Smart Commit.',409);
    if(repo.conflicts.size)throw new GitError('Resolva os conflitos antes de usar o Smart Commit.',409);
    const base=repo.headTree(),target=scope==='staged'?repo.index:repo.work;
    const status=new Map(repo.files().map(f=>[f.path,f]));
    const paths=[...new Set([...base.keys(),...target.keys()])].filter(p=>base.get(p)!==target.get(p)&&(scope==='staged'||status.has(p))).sort();
    const units:Unit[]=[],files=[],final=new Map<string,string|undefined>();
    for(const path of paths){
      const before=base.get(path),after=target.get(path),lang=languageOf(path);final.set(path,after);
      const f=status.get(path);const origin={staged:!!f?.staged,unstaged:!!f?.unstaged&&!f?.untracked,untracked:!!f?.untracked};
      if(before!==undefined&&after!==undefined){
        const O=lines(before),N=lines(after);
        diffLines(O,N).forEach((h,index)=>{
          const removed=O.slice(h.a,h.a+h.aLen),added=N.slice(h.b,h.b+h.bLen),st=structureOf(removed,added,lang);
          const symbol=st.declared.length?{name:st.declared[0],kind:'function'}:h.bLen?enclosingSymbol(N,h.b,lang)||enclosingSymbol(O,Math.max(0,h.a-1),lang):enclosingSymbol(O,h.a,lang);
          units.push({id:'u'+hash(`${path}\0${index}\0${removed.join('\n')}\0${added.join('\n')}`,12),type:'hunk',path,lang,index,oldIdx:h.a,oldLen:h.aLen,newIdx:h.b,newLen:h.bLen,
            oldStart:h.a+1,newStart:h.b+1,removed,added,truncated:false,additions:added.length,deletions:removed.length,
            before:O.slice(Math.max(0,h.a-3),h.a),after:O.slice(h.a+h.aLen,h.a+h.aLen+3),symbol:symbol?{name:symbol.name,kind:symbol.kind}:null,...st});
        });
        files.push({path,status:'modified',splittable:true,reason:null,origin,binary:false,lang});
      }else{
        const status=before===undefined?'added':'deleted',removed=lines(before??''),added=lines(after??'');
        units.push({id:'u'+hash(`${path}\0file\0${status}\0${after??''}`,12),type:'file',path,lang,status,reason:status,binary:false,link:null,
          removed:removed.slice(0,80),added:added.slice(0,80),truncated:removed.length>80||added.length>80,additions:added.length,deletions:removed.length,
          oldStart:1,newStart:1,before:[],after:[],symbol:null,...structureOf(removed,added,lang)});
        files.push({path,status,splittable:false,reason:status,origin,binary:false,lang});
      }
    }
    const snapshotId=hash(JSON.stringify([scope,repo.head,[...final]]),20);
    return {snapshotId,base,units,files,final};
  }
  async analyze(repo:DemoRepo,{scope:wanted,regenerate:_}:{scope?:string;regenerate?:boolean}={},signal?:AbortSignal){
    const root=repo.root;
    this.jobs.get(root)?.controller.abort();
    const controller=new AbortController(),abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
    const job={stage:'snapshot',startedAt:new Date().toISOString(),controller};this.jobs.set(root,job);
    try{
      const prefs=this.prefs(root);
      const scope=(['all','staged'].includes(wanted as string)?wanted:prefs.scope??this.ai.scope) as 'all'|'staged';
      await wait(350,controller.signal);
      const snap=this.snapshot(repo,scope);
      const base={snapshotId:snap.snapshotId,scope,head:repo.head,files:snap.files,notes:[]};
      if(!snap.units.length){this.sessions.delete(root);return {...base,empty:true,units:[],plan:null,engine:{kind:'deterministic',model:null,fallback:[]}};}
      job.stage='history';await wait(300,controller.signal);
      const history=this.history(repo);
      const o=effectiveOptions(this.ai as any,prefs,history,getLang());
      job.stage='plan';await wait(350,controller.signal);
      const plan=buildPlan(snap.units,{...o,revert:null});
      this.sessions.set(root,{snapshotId:snap.snapshotId,scope,head:repo.head,units:snap.units,base:snap.base,final:snap.final,applied:new Set(),committed:new Set()});
      const units=snap.units.map(u=>{const out:Record<string,unknown>={};for(const k of UNIT_FIELDS)if(u[k]!==undefined)out[k]=u[k];out.class??=plan.classes?.[u.id]||{type:'chore',confidence:0,kind:'other',signals:[]};return out;});
      return {...base,units,plan,engine:{kind:'deterministic',model:null,fallback:[]},
        options:{lang:o.lang,style:o.style,grouping:o.grouping,testsWithCode:o.testsWithCode},
        history:{sample:history.style.sample,conventional:history.style.conventional,language:history.style.language,scopes:Object.entries(history.style.scopes as Record<string,number>).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([s])=>s)},
        revert:null};
    }finally{signal?.removeEventListener('abort',abort);if(this.jobs.get(root)===job)this.jobs.delete(root);}
  }
  /** Conteúdo de um arquivo com só alguns trechos aplicados (os outros continuam como no HEAD do snapshot). */
  private contentWith(s:Session,path:string){
    const fileUnit=s.units.find(u=>u.path===path&&u.type==='file');
    if(fileUnit)return s.applied.has(fileUnit.id)?s.final.get(path):s.base.get(path);
    const O=lines(s.base.get(path)??''),N=lines(s.final.get(path)??''),out:string[]=[];let pos=0;
    for(const u of s.units.filter(x=>x.path===path&&x.type==='hunk').sort((a,b)=>a.oldIdx-b.oldIdx)){
      out.push(...O.slice(pos,u.oldIdx));
      out.push(...(s.applied.has(u.id)?N.slice(u.newIdx,u.newIdx+u.newLen):O.slice(u.oldIdx,u.oldIdx+u.oldLen)));
      pos=u.oldIdx+u.oldLen;
    }
    out.push(...O.slice(pos));
    return out.length?out.join('\n')+'\n':'';
  }
  execute(repo:DemoRepo,{snapshotId,groups}:{snapshotId?:string;groups?:{id:string;subject:string;body?:string;units:string[]}[]}={}){
    const s=this.sessions.get(repo.root);
    if(!s||s.snapshotId!==snapshotId||repo.head!==s.head)throw new GitError('O plano não está mais ativo. Analise as alterações de novo.',409);
    if(!Array.isArray(groups)||!groups.length)throw new GitError('Selecione pelo menos um commit do plano.');
    const done=[];
    for(const g of groups){
      const ids=g.units.filter(id=>s.units.some(u=>u.id===id)&&!s.committed.has(id));
      if(!ids.length||!g.subject?.trim())continue;
      for(const id of ids)s.applied.add(id);
      const tree=new Map(repo.headTree());
      for(const path of new Set(ids.map(id=>s.units.find(u=>u.id===id)!.path))){const v=this.contentWith(s,path);if(v===undefined)tree.delete(path);else tree.set(path,v);}
      const message=g.subject.trim()+(g.body?.trim()?'\n\n'+g.body.trim():'');
      const c=repo.addCommit({parents:[repo.head!],author:repo.me.name,email:repo.me.email,date:new Date().toISOString(),message,tree});
      repo.heads.set(repo.branch!,c.sha);
      if(s.scope==='all')for(const path of new Set(ids.map(id=>s.units.find(u=>u.id===id)!.path))){const v=tree.get(path);if(v===undefined)repo.index.delete(path);else repo.index.set(path,v);}
      repo.record(`git commit-tree … -m ${JSON.stringify(subjectOf(message))}`,`[${repo.branch} ${c.sha.slice(0,7)}] ${subjectOf(message)}`);
      for(const id of ids)s.committed.add(id);
      done.push({id:g.id,sha:c.sha,subject:subjectOf(message)});
    }
    s.head=repo.head;
    const remaining=s.units.filter(u=>!s.committed.has(u.id)).map(u=>u.id);
    if(!remaining.length)this.sessions.delete(repo.root);
    return {done,failed:null,warnings:[],head:repo.head,remaining,committed:[...s.committed]};
  }
  // IA local: o catálogo real, nada instalado além das regras (a demonstração não baixa modelos).
  aiView(){
    return {hardware:null,settings:this.ai,active:this.ai.model,recommendation:null,loaded:null,benchmarking:[],
      models:(MODELS as any[]).map(m=>({id:m.id,name:m.name,provider:m.provider,params:m.params,format:m.format,quant:m.quant,size:m.size,memory:m.memory,context:m.context,capabilities:m.capabilities,license:m.license,licenseUrl:m.licenseUrl||null,
        status:m.status,unavailable:m.unavailable||null,source:m.source||null,description:m.description||null,path:null,architecture:m.architecture||null,compatibility:m.compatibility||null,
        installed:m.provider==='none',download:null,hardware:'ok',benchmark:null,active:this.ai.model===m.id})),
      runtime:{tag:RUNTIME_TAG,installed:false,info:null,variants:[],recommended:null,download:null,supported:false}};
  }
  setAISettings(input:unknown){this.ai={...cleanAISettings(input,this.ai as any),model:this.ai.model};return this.aiView();}
}

// ================================================================ Conflict Radar
type RadarSettings={mode:'incoming'|'current'|'locals'|'remotes'|'pairs';target:string|null;remotes:string[];pairs:{source:string;target:string}[];automatic:boolean;notifications:boolean};
const RADAR_DEFAULT:RadarSettings={mode:'incoming',target:null,remotes:[],pairs:[],automatic:true,notifications:true};
type RadarRow={id:string;source:string;target:string;sourceSha:string|null;targetSha:string|null;state:string;reason?:string;checkedAt:string;revision:string;incoming:number;outgoing:number;fileCount:number;bases:string[];files:{path:string;types:string[];related:string[]}[]};

export class DemoRadar{
  settings:RadarSettings={...RADAR_DEFAULT};known=new Map<string,string|null>();notices:{seq:number;source:string;target:string;count:number;date:string}[]=[];seq=0;
  rows:RadarRow[]=[];checked=new Map<string,string>();lastChecked:string|null=null;
  constructor(public repo:DemoRepo){}
  configure(input:any){
    const modes=['incoming','current','locals','remotes','pairs'];
    if(!input||!modes.includes(input.mode)||typeof input.automatic!=='boolean'||typeof input.notifications!=='boolean'||!Array.isArray(input.remotes)||!Array.isArray(input.pairs))throw new GitError('Configuração do Conflict Radar inválida.',400);
    this.settings={mode:input.mode,target:typeof input.target==='string'?input.target:null,remotes:input.remotes.filter((r:unknown)=>typeof r==='string'),pairs:input.pairs.filter((p:any)=>typeof p?.source==='string'&&typeof p?.target==='string'),automatic:input.automatic,notifications:input.notifications};
    if(!this.settings.notifications)this.notices=[];
    return this.view();
  }
  private refs(){
    const r=this.repo;
    return [...[...r.heads].map(([n,sha])=>({ref:'refs/heads/'+n,sha})),...[...r.remoteRefs].map(([n,sha])=>({ref:`refs/remotes/${r.remote}/${n}`,sha}))].sort((a,b)=>a.ref.localeCompare(b.ref));
  }
  private compute(){
    const r=this.repo,branches=this.refs(),known=new Map(branches.map(b=>[b.ref,b.sha]));
    const current=r.branch?'refs/heads/'+r.branch:'';
    const automaticTarget=['main','master','develop','trunk'].map(n=>'refs/heads/'+n).find(x=>known.has(x))??branches[0]?.ref??null;
    const {mode}=this.settings;
    let target=mode==='incoming'?(known.has(current)?current:null):mode==='pairs'?null:this.settings.target??automaticTarget;
    let pairs:{source:string;target:string}[]=[];
    if(mode==='pairs')pairs=this.settings.pairs;
    else if(target){
      let sources=mode==='incoming'?branches.map(b=>b.ref):mode==='current'?(known.has(current)?[current]:[]):mode==='locals'?branches.filter(b=>b.ref.startsWith('refs/heads/')).map(b=>b.ref):this.settings.remotes;
      if(mode==='locals'&&sources.includes(current))sources=[current,...sources.filter(x=>x!==current)];
      pairs=sources.filter(s=>s!==target).map(source=>({source,target:target!}));
    }
    const issue=!branches.length?'empty':!pairs.length?'no-pair':null;
    const now=new Date().toISOString();
    const rows:RadarRow[]=pairs.slice(0,40).map(({source,target})=>{
      const sourceSha=known.get(source)??null,targetSha=known.get(target)??null,id=hash(source+'\0'+target,64),revision=hash(`${sourceSha}\0${targetSha}`,64);
      const base={id,source,target,sourceSha,targetSha,revision,incoming:0,outgoing:0,fileCount:0,bases:[] as string[],files:[] as RadarRow['files']};
      if(!sourceSha||!targetSha)return {...base,state:'unavailable',reason:'missing-ref',checkedAt:now};
      const checkedAt=this.checked.get(revision)??now;this.checked.set(revision,checkedAt);
      const incoming=r.count(targetSha,sourceSha),outgoing=r.count(sourceSha,targetSha);
      if(!incoming)return {...base,state:'integrated',incoming,outgoing,bases:[sourceSha],checkedAt};
      if(!outgoing)return {...base,state:'fast-forward',incoming,outgoing,bases:[targetSha],checkedAt};
      const sim=r.simulate(targetSha,sourceSha);
      if(!sim.bases.length)return {...base,state:'unrelated',incoming,outgoing,checkedAt};
      const files=[...sim.conflicts].map(([path,c])=>({path,types:[c.ours===undefined||c.theirs===undefined?'CONFLICT (modify/delete)':'CONFLICT (contents)'],related:[]}));
      return {...base,state:files.length?'conflict':'clean',incoming,outgoing,bases:sim.bases,fileCount:files.length,files,checkedAt};
    });
    for(const row of rows){
      const signature=row.state==='conflict'?JSON.stringify(row.files.map(f=>f.path)):null;
      if(signature&&this.settings.notifications&&this.known.has(row.id)&&this.known.get(row.id)!==signature){this.notices.push({seq:++this.seq,source:row.source,target:row.target,count:row.fileCount,date:now});this.notices=this.notices.slice(-20);}
      this.known.set(row.id,signature);
    }
    if(JSON.stringify(rows.map(x=>x.revision))!==JSON.stringify(this.rows.map(x=>x.revision))||!this.lastChecked)this.lastChecked=now;
    this.rows=rows;
    return {automaticTarget,target,issue,omitted:Math.max(0,pairs.length-40)};
  }
  view(){
    const c=this.compute();
    return {settings:this.settings,automaticTarget:c.automaticTarget,target:c.target,limit:40,analyses:this.rows.map(({files:_,...row})=>row),omitted:c.omitted,issue:c.issue,busy:false,lastChecked:this.lastChecked,error:null,notices:this.notices};
  }
  inspect(input:any){
    this.compute();
    const row=this.rows.find(x=>x.id===input?.id&&x.revision===input?.revision);
    if(!row)throw new GitError('A análise mudou. Atualize o Conflict Radar.',409);
    if(input.kind==='files')return {files:row.files};
    const r=this.repo;
    const list=(a:string,b:string,limit:number,paths?:string[])=>{
      const ra=r.reach(a);
      return [...r.reach(b)].filter(id=>!ra.has(id)).map(id=>r.commits.get(id)!).filter(c=>!paths||(()=>{const p=c.parents[0]?r.commits.get(c.parents[0])!.tree:new Map();return paths.some(x=>p.get(x)!==c.tree.get(x));})())
        .sort((x,y)=>Date.parse(y.date)-Date.parse(x.date)).slice(0,limit).map(c=>({sha:c.sha,author:c.author,date:c.date,subject:subjectOf(c.message)}));
    };
    if(input.kind==='commits')return {source:list(row.targetSha!,row.sourceSha!,50),target:list(row.sourceSha!,row.targetSha!,50)};
    if(!['compare','file','base-source','base-target'].includes(input.kind))throw new GitError('Tipo de comparação do Conflict Radar inválido.',400);
    const file=input.kind==='compare'?null:row.files.find(f=>f.path===input.path);
    if(input.kind!=='compare'&&!file)throw new GitError('Arquivo fora desta análise do Conflict Radar.',400);
    const fromBase=input.kind.startsWith('base-');
    if(fromBase&&row.bases.length!==1)throw new GitError('A comparação precisa de uma única base comum.',409);
    const from=r.commits.get(fromBase?row.bases[0]:row.targetSha!)!.tree,to=r.commits.get(input.kind==='base-target'?row.targetSha!:row.sourceSha!)!.tree;
    const paths=file?[file.path]:[...new Set([...from.keys(),...to.keys()])].sort();
    const diff=paths.map(p=>fileDiff(p,from.get(p),to.get(p))).join('');
    if(input.kind!=='file')return {diff,truncated:false};
    return {diff,truncated:false,source:list(row.targetSha!,row.sourceSha!,8,paths),target:list(row.sourceSha!,row.targetSha!,8,paths)};
  }
}

// ================================================================ GitHub Actions
type Run={repository:string;id:number;attempt:number;workflow:string;branch:string;sha:string;event:string;status:string;conclusion:string|null;created:string;started:string|null;updated:string;url:string|null;actor:string|null};
type Plan={id:number;branch:string;sha:string;start:number;actor:string;fail?:boolean;live?:boolean};
// Jobs em paralelo; cada passo com a duração em segundos. O passo marcado com fail quebra nas execuções com falha.
const JOBS=[
  {id:1,name:'lint',steps:[['Set up job',2],['Checkout',2],['Setup Node',4],['npm ci',9],['npm run lint',6],['Complete job',1]]},
  {id:2,name:'test',steps:[['Set up job',2],['Checkout',2],['Setup Node',4],['npm ci',9],['npm test',14,'fail'],['Complete job',1]]},
  {id:3,name:'build',steps:[['Set up job',2],['Checkout',2],['Setup Node',4],['npm ci',9],['npm run build',11],['Complete job',1]]},
] as {id:number;name:string;steps:[string,number,string?][]}[];
const QUEUE=4;
const iso=(ms:number)=>new Date(ms).toISOString();

export class DemoActions{
  plans:Plan[]=[];seq=0;notices:{seq:number;run:Run}[]=[];announced=new Set<number>();watches:{repository:string;remote:string;ref:string;sha:string;until:number;waiting:boolean}[]=[];
  settings={remote:'origin',notifications:true};filter:string|null=null;
  constructor(public repo:DemoRepo,public repository:string){
    // Histórico: uma execução por commit que chegou ao remoto (os mais recentes de cada branch).
    let id=8100;
    const seen=new Set<string>();
    for(const [branch,tip] of [...repo.server].sort(([a],[b])=>a==='main'?-1:b==='main'?1:a.localeCompare(b))){
      let sha:string|undefined=tip;
      for(let i=0;sha&&i<(branch==='main'?7:2);i++){
        const c:{author:string;date:string;parents:string[]}=repo.commits.get(sha)!;
        if(!seen.has(sha)){seen.add(sha);this.plans.push({id:id++,branch,sha,start:Date.parse(c.date)+40000,actor:c.author.split(' ')[0].toLowerCase(),fail:branch==='feature/dark-mode'&&i===0});}
        sha=c.parents[0];
      }
    }
    this.plans.sort((a,b)=>a.start-b.start);this.plans.forEach((p,i)=>p.id=8100+i);this.seq=8100+this.plans.length;
  }
  pushed({remote,ref,sha}:{remote:string;ref:string;sha:string}){
    if(!ref.startsWith('refs/heads/'))return;
    const branch=ref.slice(11);
    this.plans.push({id:this.seq++,branch,sha,start:Date.now(),actor:this.repo.me.name.split(' ')[0].toLowerCase(),live:true});
    this.watches=[...this.watches.filter(w=>w.sha!==sha),{repository:this.repository,remote,ref,sha,until:Date.now()+120000,waiting:false}].slice(-30);
  }
  private duration(job:typeof JOBS[number],fail?:boolean){let s=0;for(const [,d,f] of job.steps){s+=d;if(fail&&f)break;}return s*1000;}
  private run(p:Plan,now=Date.now()):Run{
    const begin=p.start+QUEUE*1000,total=Math.max(...JOBS.map(j=>this.duration(j,p.fail)));
    const status=now<begin?'queued':now<begin+total?'in_progress':'completed';
    return {repository:this.repository,id:p.id,attempt:1,workflow:'CI',branch:p.branch,sha:p.sha,event:'push',status,conclusion:status==='completed'?(p.fail?'failure':'success'):null,
      created:iso(p.start),started:now<begin?null:iso(begin),updated:iso(Math.min(now,begin+total)),url:null,actor:p.actor};
  }
  private context='';
  view({branch,current:reset=false}:{branch?:string;current?:boolean}={}){
    const now=Date.now(),current=this.repo.branch&&this.repo.remoteRefs.has(this.repo.upstream.get(this.repo.branch)??'')?this.repo.upstream.get(this.repo.branch)!:null;
    // Como no servidor: ao abrir, ao pedir a branch atual ou quando ela muda, o filtro volta para ela.
    if(this.filter===null||reset||this.context!==String(current)){this.filter=current??'';this.context=String(current);}
    if(branch!==undefined)this.filter=branch;
    const runs=this.plans.filter(p=>p.start<=now).map(p=>this.run(p,now));
    for(const p of this.plans)if(p.live&&!this.announced.has(p.id)){const r=this.run(p,now);if(r.status==='completed'&&this.settings.notifications){this.announced.add(p.id);this.notices.push({seq:p.id,run:r});this.notices=this.notices.slice(-20);}}
    const listed=runs.filter(r=>!this.filter||r.branch===this.filter).sort((a,b)=>Date.parse(b.created)-Date.parse(a.created)).slice(0,50).map(r=>`${r.repository}/${r.id}/${r.attempt}`);
    return {remotes:[{name:this.repo.remote,repository:this.repository,pushRepository:this.repository}],repository:this.repository,provider:'github',hasWorkflows:true,hasPipelines:true,deploys:[],branch:current,filter:this.filter,page:1,more:false,
      settings:this.settings,runs,watches:this.watches.map(w=>({...w,waiting:w.waiting&&now<w.until})),notices:this.notices,listed,checked:iso(now),
      following:runs.some(r=>r.status!=='completed'),busy:false,error:null};
  }
  configure(input:any){
    if(input?.remote!==undefined&&input.remote!==this.repo.remote)throw new GitError('Remoto GitHub inválido.');
    if(typeof input?.notifications==='boolean'){this.settings.notifications=input.notifications;if(!input.notifications)this.notices=[];}
    return this.view();
  }
  private plan(input:any){const p=this.plans.find(x=>x.id===Number(input?.id));if(!p||input?.repository!==this.repository||Number(input?.attempt)!==1)throw new GitError('Execução fora do cache. Atualize o painel.',404);return p;}
  jobs(input:any){
    const p=this.plan(input),now=Date.now(),begin=p.start+QUEUE*1000;
    return {more:false,jobs:JOBS.map(job=>{
      let at=begin;let stopped=false;
      const steps=job.steps.map(([name,d,f],i)=>{
        if(stopped)return {number:i+1,name,status:'completed',conclusion:'skipped',started:null,completed:null};
        const start=at,end=at+d*1000;at=end;
        const failed=!!(p.fail&&f);if(failed)stopped=true;
        const status=now<start?'queued':now<end?'in_progress':'completed';
        return {number:i+1,name,status,conclusion:status==='completed'?(failed?'failure':'success'):null,started:now<start?null:iso(start),completed:status==='completed'?iso(end):null};
      });
      const end=begin+this.duration(job,p.fail),status=now<begin?'queued':now<end?'in_progress':'completed';
      return {id:p.id*10+job.id,name:job.name,status,conclusion:status==='completed'?(p.fail&&job.name==='test'?'failure':'success'):null,url:null,started:now<begin?null:iso(begin),completed:status==='completed'?iso(end):null,steps};
    })};
  }
  jobLog(input:any){
    const p=this.plan(input),job=JOBS.find(j=>p.id*10+j.id===Number(input?.job));
    if(!job)throw new GitError('Esse job não pertence à execução.',404);
    if(Date.now()<p.start+QUEUE*1000+this.duration(job,p.fail))return {lines:[],pending:true};
    if(p.fail&&job.name==='test')return {pending:false,lines:[' FAIL  tests/theme.test.ts > header > uses the line color in dark mode','AssertionError: expected \'#e3e0d4\' to be \'var(--line)\'',' ❯ tests/theme.test.ts:14:32','',' Test Files  1 failed | 2 passed (3)','      Tests  1 failed | 6 passed (7)','Error: Process completed with exit code 1.']};
    return {pending:false,lines:[`> pomar@1.0.0 ${job.name==='test'?'test':job.name==='lint'?'lint':'build'}`,job.name==='test'?' Test Files  3 passed (3)':job.name==='lint'?'✔ No problems found':'✓ built in 1.84s',job.name==='test'?'      Tests  7 passed (7)':'',`Finished ${job.name}.`].filter(Boolean)};
  }
}
