import {createHash} from 'node:crypto';
import {stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {GitError} from './git.mjs';
import {localGit,mergeConfigPattern,oid,simulateMerge} from './merge-tree.mjs';

export const PAIR_LIMIT=40;
const CACHE_LIMIT=120;
const LOG_LIMIT=50;
const VALID_MODES=['incoming','current','locals','remotes','pairs'];
export const RADAR_DEFAULT=Object.freeze({mode:'incoming',target:null,remotes:[],pairs:[],automatic:true,notifications:true});
const validRef=ref=>typeof ref==='string'&&ref.length<=1024&&/^refs\/(heads|remotes)\/.+/.test(ref)
 && !/[\x00-\x20\x7f~^:?*\[\\]/.test(ref)&&!ref.includes('..')&&!ref.includes('@{')&&!ref.endsWith('.')
 && ref.split('/').every(part=>part&&!part.startsWith('.')&&!part.endsWith('.lock'));
const validPair=p=>p&&validRef(p.source)&&validRef(p.target)&&p.source!==p.target;
const pairKey=(source,target)=>JSON.stringify([source,target]);
const digest=value=>createHash('sha256').update(value).digest('hex');
const usable=state=>['clean','conflict','fast-forward','integrated','unrelated'].includes(state);

export function cleanRadarSettings(input,{strict=false}={}){
  const p=input??{};
  const remotes=p.remotes,pairs=p.pairs;
  if(strict&&(!VALID_MODES.includes(p.mode)||!(p.target===null||validRef(p.target))||
     !Array.isArray(remotes)||remotes.length>PAIR_LIMIT||!remotes.every(r=>validRef(r)&&r.startsWith('refs/remotes/'))||
     !Array.isArray(pairs)||pairs.length>PAIR_LIMIT||!pairs.every(validPair)||
     typeof p.automatic!=='boolean'||typeof p.notifications!=='boolean')){
    throw new GitError('Configuração do Conflict Radar inválida.',400);
  }
  return {
    mode:VALID_MODES.includes(p.mode)?p.mode:RADAR_DEFAULT.mode,
    target:validRef(p.target)?p.target:null,
    remotes:Array.isArray(remotes)?[...new Set(remotes.slice(0,PAIR_LIMIT).filter(r=>validRef(r)&&r.startsWith('refs/remotes/')))]:[],
    pairs:Array.isArray(pairs)?[...new Map(pairs.slice(0,PAIR_LIMIT).filter(validPair).map(({source,target})=>[pairKey(source,target),{source,target}])).values()]:[],
    automatic:typeof p.automatic==='boolean'?p.automatic:RADAR_DEFAULT.automatic,
    notifications:typeof p.notifications==='boolean'?p.notifications:RADAR_DEFAULT.notifications,
  };
}

function defaultTarget(branches,aliases){
  const known=new Set(branches.map(b=>b.ref));
  for(const [alias,remoteRef] of aliases.sort(([a],[b])=>Number(b==='refs/remotes/origin/HEAD')-Number(a==='refs/remotes/origin/HEAD'))){
    const prefix=alias.slice(0,-'HEAD'.length);
    if(!remoteRef.startsWith(prefix))continue;
    const local='refs/heads/'+remoteRef.slice(prefix.length);
    if(known.has(local))return local;
    if(known.has(remoteRef))return remoteRef;
  }
  for(const name of ['main','master','develop','trunk'])if(known.has('refs/heads/'+name))return 'refs/heads/'+name;
  for(const name of ['main','master','develop','trunk']){
    const branch=branches.find(b=>b.ref.startsWith('refs/remotes/')&&b.ref.endsWith('/'+name));
    if(branch)return branch.ref;
  }
  return branches[0]?.ref??null;
}

async function fileStamp(file){
  try{
    const {ino,mtimeNs,ctimeNs,size}=await stat(file,{bigint:true});
    return [file,ino,mtimeNs,ctimeNs,size].join(':');
  }catch(e){
    if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e;
    return file;
  }
}

async function snapshot(repo,settings,signal){
  const git=(args,options)=>repo.git(args,{env:localGit,signal,timeout:8000,...options});
  const [raw,head,config,gitPaths,globalAttr,systemAttr]=await Promise.all([
    git(['for-each-ref','--format=%(refname)%00%(objectname)%00%(symref)','refs/heads/','refs/remotes/','refs/replace/']),
    git(['symbolic-ref','--quiet','HEAD'],{allow:[0,1]}),
    git(['config','--null','--get-regexp',mergeConfigPattern],{allow:[0,1]}),
    git(['rev-parse','--git-path','shallow','--git-path','info/grafts','--git-path','info/attributes']),
    git(['var','GIT_ATTR_GLOBAL'],{allow:[0,1,129]}),
    git(['var','GIT_ATTR_SYSTEM'],{allow:[0,1,129]}),
  ]);
  const branches=[],aliases=[],replacements=[];
  for(const line of raw.trimEnd().split('\n')){
    const [ref,sha,symbolic]=line.split('\0');
    if(!oid(sha))continue;
    if(ref.startsWith('refs/replace/'))replacements.push(line);
    else if(!symbolic)branches.push({ref,sha});
    else if(ref.endsWith('/HEAD'))aliases.push([ref,symbolic]);
  }
  const automaticTarget=defaultTarget(branches,aliases);
  const known=new Map(branches.map(b=>[b.ref,b.sha]));
  const current=head.trim();
  const {mode}=settings;
  const incoming=mode==='incoming';
  let target=settings.target??automaticTarget;
  if(incoming)target=known.has(current)?current:null;
  else if(mode==='pairs')target=null;
  let pairs=[],issue=null;
  if(mode==='pairs')pairs=settings.pairs;
  else if(target){
    let sources=settings.remotes;
    // Git sorts full ref names, so incoming mode checks local branches before remote-tracking refs.
    if(incoming)sources=branches.map(b=>b.ref);
    else if(mode==='current')sources=known.has(current)?[current]:[];
    else if(mode==='locals')sources=branches.filter(b=>b.ref.startsWith('refs/heads/')).map(b=>b.ref);
    if(mode==='locals'&&sources.includes(current)){
      sources.splice(sources.indexOf(current),1);
      sources.unshift(current);
    }
    pairs=sources.filter(source=>source!==target).map(source=>({source,target}));
  }
  if(!branches.length)issue=current?'empty':'detached';
  else if(!pairs.length)issue=(incoming||mode==='current')&&!current?'detached':'no-pair';
  const omitted=Math.max(0,pairs.length-PAIR_LIMIT);
  const jobs=pairs.slice(0,PAIR_LIMIT).map(({source,target})=>({
    id:digest(pairKey(source,target)),source,target,sourceSha:known.get(source)??null,targetSha:known.get(target)??null,
  }));
  // A config or local repository metadata change invalidates even results for unchanged tip SHAs.
  const userAttr=globalAttr.trim()||path.join(process.env.XDG_CONFIG_HOME||path.join(homedir(),'.config'),'git','attributes');
  const system=systemAttr.trim()||path.resolve('/etc/gitattributes');
  const stamps=await Promise.all([...gitPaths.trimEnd().split('\n'),userAttr,system].map(file=>fileStamp(path.resolve(repo.root,file))));
  const context=digest(JSON.stringify([config,stamps,replacements]));
  const revision=digest(JSON.stringify([context,jobs,omitted,issue]));
  return {automaticTarget,target,jobs,omitted,issue,config,context,revision};
}

export class RadarQueue {
  constructor(limit=2){this.limit=limit;this.running=0;this.waiting=[];}
  run(signal,work){
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      const cancel=()=>{
        const index=this.waiting.indexOf(start);
        if(index>=0)this.waiting.splice(index,1);
        reject(signal.reason);
      };
      const start=()=>{
        signal.removeEventListener('abort',cancel);
        this.running++;
        Promise.resolve().then(work).then(resolve,reject).finally(()=>{
          this.running--;
          this.waiting.shift()?.();
        });
      };
      if(this.running<this.limit)start();
      else{
        this.waiting.push(start);
        signal.addEventListener('abort',cancel,{once:true});
      }
    });
  }
}

function boundedPut(map,key,value,limit){
  map.delete(key);
  map.set(key,value);
  if(map.size>limit)map.delete(map.keys().next().value);
}

export class ConflictRadar {
  constructor(repo,settings,queue,{debounce=220}={}){
    this.repo=repo;
    this.settings=cleanRadarSettings(settings);
    this.queue=queue;
    this.debounce=debounce;
    this.cache=new Map();
    this.known=new Map();
    this.notices=[];
    this.serial=0;
    this.rows=[];
    this.running=false;
  }
  view(){
    return {
      settings:this.settings,automaticTarget:this.automaticTarget??null,target:this.target??null,limit:PAIR_LIMIT,
      analyses:this.rows.map(({files,...row})=>row),omitted:this.omitted??0,issue:this.issue??null,busy:this.running,
      lastChecked:this.lastChecked??null,error:this.error??null,notices:this.notices,
    };
  }
  configure(settings){
    const {mode,target,remotes,pairs}=this.settings;
    const changed=JSON.stringify({mode,target,remotes,pairs})!==JSON.stringify({
      mode:settings.mode,target:settings.target,remotes:settings.remotes,pairs:settings.pairs,
    });
    const reenabled=settings.automatic&&!this.settings.automatic;
    this.settings=settings;
    if(!settings.notifications)this.notices=[];
    if(changed){
      this.rows=[];
      this.target=null;
      this.revision=null;
      this.lastChecked=null;
    }
    if(changed||!settings.automatic){
      this.cancel();
      this.rows=this.rows.map(row=>row.state==='pending'?{...row,state:'stale'}:row);
    }
    if(reenabled||changed)this.schedule({inventory:!settings.automatic});
  }
  cancel(){
    clearTimeout(this.timer);
    this.controller?.abort();
    this.controller=null;
    this.running=false;
  }
  dispose(){this.cancel();this.disposed=true;}
  schedule({manual=false,probe=false,inventory=false}={}){
    if(this.disposed)return;
    if(!manual&&!inventory&&!this.settings.automatic){
      if(!probe&&!this.controller)this.rows=this.rows.map(row=>usable(row.state)?{...row,state:'stale'}:row);
      return;
    }
    if(probe&&this.controller)return;
    this.cancel();
    const controller=new AbortController();
    this.controller=controller;
    if(!probe&&!inventory)this.running=true;
    this.timer=setTimeout(()=>{
      this.check(controller.signal,{probe,inventory}).catch(()=>{
        if(controller.signal.aborted)return;
        this.error='git';
        this.rows=this.rows.map(row=>({...row,state:'stale'}));
        this.lastChecked=new Date().toISOString();
      }).finally(()=>{
        if(this.controller!==controller)return;
        this.controller=null;
        this.running=false;
      });
    },this.debounce);
  }
  async check(signal,{probe,inventory}){
    const run=work=>this.queue.run(signal,work);
    const start=await run(()=>snapshot(this.repo,this.settings,signal));
    signal.throwIfAborted();
    this.error=null;
    this.automaticTarget=start.automaticTarget;
    this.target=start.target;
    this.issue=start.issue;
    this.omitted=start.omitted;
    if(inventory)return;
    if(probe&&this.revision===start.revision&&!this.rows.some(row=>row.state==='stale'))return;

    this.running=true;
    const previous=new Map(this.rows.map(row=>[row.id,row]));
    this.rows=start.jobs.map(job=>{
      if(!job.sourceSha||!job.targetSha)return {...job,state:'unavailable',reason:'missing-ref'};
      const old=previous.get(job.id);
      if(old?.sourceSha===job.sourceSha&&old?.targetSha===job.targetSha&&this.context===start.context&&usable(old.state))return old;
      return {...job,state:old?.checkedAt?'stale':'pending',checkedAt:old?.checkedAt};
    });

    const rows=[];
    for(const job of start.jobs){
      signal.throwIfAborted();
      if(!job.sourceSha||!job.targetSha){
        rows.push({...job,state:'unavailable',reason:'missing-ref'});
        continue;
      }
      const key=pairKey(job.sourceSha,job.targetSha)+start.context;
      let analysis=this.cache.get(key);
      if(!analysis){
        try{
          analysis=await run(()=>simulateMerge(this.repo,job.sourceSha,job.targetSha,{signal,config:start.config}));
        }catch(error){
          signal.throwIfAborted();
          const reason=error.reason??'git';
          rows.push({...job,state:reason==='unsupported'||reason==='external-driver'?'unavailable':'error',reason,checkedAt:new Date().toISOString()});
          continue;
        }
        signal.throwIfAborted();
        analysis={...analysis,checkedAt:new Date().toISOString(),revision:digest(key)};
      }
      boundedPut(this.cache,key,analysis,CACHE_LIMIT);
      rows.push({...job,...analysis});
    }
    const end=await run(()=>snapshot(this.repo,this.settings,signal));
    signal.throwIfAborted();
    if(end.revision!==start.revision){
      this.rows=this.rows.map(row=>usable(row.state)?{...row,state:'stale'}:row);
      this.schedule({manual:!this.settings.automatic});
      return;
    }

    const lastChecked=new Date().toISOString();
    for(const row of rows){
      if(!usable(row.state))continue;
      const signature=row.state==='conflict'?digest(JSON.stringify([row.fileCount,row.files.map(f=>[f.path,f.types,f.related])])):null;
      if(signature&&this.settings.notifications&&this.known.has(row.id)&&this.known.get(row.id)!==signature){
        this.notices.push({seq:++this.serial,source:row.source,target:row.target,count:row.fileCount,date:lastChecked});
        if(this.notices.length>20)this.notices.shift();
      }
      boundedPut(this.known,row.id,signature,200);
    }
    this.context=start.context;
    this.revision=end.revision;
    this.rows=rows;
    this.lastChecked=lastChecked;
    this.automaticTarget=end.automaticTarget;
  }
  analysis(input){
    if(!input||typeof input.id!=='string'||!/^[a-f0-9]{64}$/.test(input.id)||
       typeof input.revision!=='string'||!/^[a-f0-9]{64}$/.test(input.revision)){
      throw new GitError('Análise do Conflict Radar inválida.',400);
    }
    const row=this.rows.find(row=>row.id===input.id&&row.revision===input.revision&&usable(row.state));
    if(!row)throw new GitError('A análise mudou. Atualize o Conflict Radar.',409);
    return row;
  }
  async inspect(input,signal){
    const row=this.analysis(input);
    if(input.kind==='files')return {files:row.files};
    const run=async()=>{
      this.analysis(input); // The request may have waited for another repository.
      const env={...localGit,GIT_ATTR_SOURCE:row.targetSha};
      const git=args=>this.repo.git(args,{env,signal,timeout:10000,maxBuffer:1024*1024});
      const list=async(a,b,limit,paths=[])=>{
        const raw=await git(['log',`--max-count=${limit}`,'--format=%H%x00%an%x00%aI%x00%s%x00',`${a}..${b}`,'--',...paths]);
        const fields=raw.split('\0'),commits=[];
        for(let i=0;i+4<fields.length;i+=4)commits.push({sha:fields[i].trim(),author:fields[i+1],date:fields[i+2],subject:fields[i+3]});
        return commits;
      };
      if(input.kind==='commits'){
        const source=await list(row.targetSha,row.sourceSha,LOG_LIMIT);
        const target=await list(row.sourceSha,row.targetSha,LOG_LIMIT);
        return {source,target};
      }
      if(!['compare','file','base-source','base-target'].includes(input.kind)){
        throw new GitError('Tipo de comparação do Conflict Radar inválido.',400);
      }
      const file=input.kind==='compare'?null:row.files.find(f=>f.path===input.path);
      if(input.kind!=='compare'&&!file)throw new GitError('Arquivo fora desta análise do Conflict Radar.',400);
      const fromBase=input.kind.startsWith('base-');
      if(fromBase&&row.bases.length!==1)throw new GitError('A comparação precisa de uma única base comum.',409);
      const from=fromBase?row.bases[0]:row.targetSha;
      const to=input.kind==='base-target'?row.targetSha:row.sourceSha;
      const paths=file?[file.path,...file.related]:[];
      const patch=await git(['diff','--no-ext-diff','--no-textconv','--no-color',file?'--find-renames':'--no-renames',from,to,'--',...paths]);
      const diff={diff:patch.slice(0,250000),truncated:patch.length>250000};
      if(input.kind!=='file')return diff;
      const source=await list(row.targetSha,row.sourceSha,8,paths);
      const target=await list(row.sourceSha,row.targetSha,8,paths);
      return {...diff,source,target};
    };
    return this.queue.run(signal,run);
  }
}
