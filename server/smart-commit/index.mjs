// Smart Commit · serviço usado pelo servidor do Briar.
// Por repositório: uma análise por vez (cancelável), um plano ativo (a sessão, com o snapshot que valida a
// execução) e preferências próprias. A análise nunca escreve no repositório; a execução só acontece com o
// plano aprovado na interface (POST /api/smart-commit/execute).
import {createHash} from 'node:crypto';
import {GitError} from '../git.mjs';
import {collectSnapshot} from './diff.mjs';
import {buildPlan} from './planner.mjs';
import {repoHistory} from './history.mjs';
import {executeGroups} from './executor.mjs';
import {effectiveOptions,cleanRepoPrefs,REPO_DEFAULTS} from './settings.mjs';
import {refineWithAI} from './ai/refine.mjs';
import {gitText} from './git-io.mjs';

const UNIT_FIELDS=['id','type','path','oldPath','status','lang','oldStart','newStart','removed','added','before','after','additions','deletions','symbol','binary','link','reason','truncated','declared','changedSignatures','class'];
const MAX_LINES=24000;

/** Alterações que desfazem exatamente o último commit? Devolve {subject} ou null. */
export async function detectRevert(repo,snapshot){
 if(!snapshot.head||!snapshot.files.length||snapshot.files.length>200)return null;
 const parent=(await gitText(repo.root,['rev-parse','--verify','--quiet',snapshot.head+'^'],{allow:[0,1,128]})).trim();
 if(!parent)return null;
 const changed=(await gitText(repo.root,['diff-tree','--no-commit-id','-r','--name-only','-z','--no-renames',snapshot.head])).split('\0').filter(Boolean);
 const paths=new Set(snapshot.files.flatMap(f=>f.oldPath?[f.path,f.oldPath]:[f.path]));
 if(changed.length!==paths.size||changed.some(p=>!paths.has(p)))return null;
 const raw=await gitText(repo.root,['ls-tree','-r','-z','--full-tree',parent,'--',...changed]);
 const before=new Map();for(const row of raw.split('\0')){const m=/^\d+ \w+ ([0-9a-f]+)\t(.*)$/s.exec(row);if(m)before.set(m[2],m[1]);}
 for(const f of snapshot.files){
  if(f.status==='deleted'){if(before.has(f.path))return null;continue;}
  if(before.get(f.path)!==f.newOid)return null;
  if(f.oldPath&&before.has(f.oldPath))return null;
 }
 const subject=(await gitText(repo.root,['log','-1','--format=%s',snapshot.head])).trim();
 return {subject:subject.slice(0,120)};
}
function publicUnits(units,classes={}){
 let budget=MAX_LINES;
 return units.map(u=>{
  const out={};for(const k of UNIT_FIELDS)if(u[k]!==undefined)out[k]=u[k];
  if(!out.class)out.class=classes[u.id]||{type:'chore',confidence:0,kind:'other',signals:[]};
  const lines=u.removed.length+u.added.length;
  if(budget<=0){out.removed=[];out.added=[];out.truncated=true;}
  else if(lines>budget){out.removed=u.removed.slice(0,Math.floor(budget/2));out.added=u.added.slice(0,Math.floor(budget/2));out.truncated=true;}
  budget-=Math.min(lines,Math.max(budget,0));
  return out;
 });
}
const clone=v=>JSON.parse(JSON.stringify(v));

export class SmartCommit{
 constructor({ai,saved={},persist=async()=>{}}={}){
  this.ai=ai;this.persist=persist;
  this.repoPrefs=new Map(Object.entries(saved.repos||{}).map(([root,v])=>[root,cleanRepoPrefs(v)]));
  this.sessions=new Map();this.jobs=new Map();this.cache=new Map();
 }
 state(){return {ai:this.ai.state(),repos:this.repoPrefs.size?Object.fromEntries(this.repoPrefs):undefined};}
 prefs(root){return {...REPO_DEFAULTS,...this.repoPrefs.get(root)};}
 async setPrefs(root,input){const next=cleanRepoPrefs(input,this.prefs(root));this.repoPrefs.set(root,next);this.cache.clear();await this.persist();return next;}
 progress(root){const j=this.jobs.get(root);return j?{running:true,stage:j.stage,done:j.done??null,total:j.total??null,startedAt:j.startedAt}:{running:false};}
 cancel(root){this.jobs.get(root)?.controller.abort(new Error('cancelled'));return {ok:true};}
 discard(root){this.sessions.delete(root);return {ok:true};}
 forget(root){this.cancel(root);this.sessions.delete(root);}

 /** Analisa as alterações do repositório. uiLang: idioma da interface (para lang=auto sem histórico). */
 async analyze(repo,{regenerate=false,uiLang='en',scope}={},outerSignal){
  const root=repo.root;
  this.jobs.get(root)?.controller.abort(new Error('superseded'));
  const controller=new AbortController();
  const abort=()=>controller.abort(outerSignal.reason);outerSignal?.addEventListener('abort',abort,{once:true});
  const job={controller,stage:'snapshot',startedAt:new Date().toISOString()};
  this.jobs.set(root,job);
  const signal=controller.signal;
  try{
   const prefs=this.prefs(root);
   const settings=this.ai.settings;
   const snapshot=await collectSnapshot(repo,{scope:['all','staged'].includes(scope)?scope:prefs.scope??settings.scope,signal});
   const base={snapshotId:snapshot.id,scope:snapshot.scope,head:snapshot.head,files:snapshot.files.map(({path,oldPath,status,splittable,reason,origin,binary,lang})=>({path,oldPath,status,splittable,reason,origin,binary,lang})),notes:snapshot.notes};
   if(!snapshot.units.length){this.sessions.delete(root);return {...base,empty:true,units:[],plan:null,engine:{kind:'deterministic',model:null,fallback:[]}};}
   job.stage='history';
   const history=await repoHistory(repo,{signal}).catch(()=>null);
   const o=effectiveOptions(settings,prefs,history,uiLang);
   const revert=await detectRevert(repo,snapshot).catch(()=>null);
   const modelId=settings.model;
   const key=createHash('sha256').update(JSON.stringify([snapshot.id,modelId,{...o,history:history?.style?.sample||0},settings.context,settings.maxTokens,settings.temperature,!!revert])).digest('hex');
   let plan,engine;
   const hit=!regenerate&&this.cache.get(key);
   if(hit){({plan,engine}=clone(hit));engine.cached=true;}
   else{
    job.stage='plan';
    const det=buildPlan(snapshot.units,{...o,revert});
    plan=det;engine={kind:'deterministic',model:null,fallback:[]};
    if(modelId!=='deterministic'){
     job.stage='loading-model';
     let session=null;
     try{
      session=await this.ai.open(modelId,{signal});
      const r=await refineWithAI(det,session,o,{...settings,context:Math.min(settings.context,session.server?.o?.context||settings.context)},{signal,progress:p=>Object.assign(job,p)});
      plan=r.plan;engine={...r.engine,model:session.model,loadMs:session.loadMs};
     }catch(e){
      if(signal.aborted)throw e;
      engine={kind:'deterministic',model:{id:modelId,name:this.ai.find(modelId)?.name||modelId},fallback:[`model-error:${e.code||'error'}`],detail:String(e.message||'').slice(0,300)};
     }finally{session?.release();}
    }
    const stored={plan:{...plan},engine};
    this.cache.set(key,clone(stored));
    if(this.cache.size>24)this.cache.delete(this.cache.keys().next().value);
   }
   this.sessions.set(root,{snapshot,head:snapshot.head,indexFingerprint:snapshot.indexFingerprint,committed:new Set()});
   return {...base,units:publicUnits(snapshot.units,plan.classes),plan,engine,
    options:{lang:o.lang,style:o.style,grouping:o.grouping,testsWithCode:o.testsWithCode},
    history:history?{sample:history.style.sample,conventional:history.style.conventional,language:history.style.language,scopes:Object.entries(history.style.scopes).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([s])=>s)}:null,
    revert};
  }finally{
   outerSignal?.removeEventListener('abort',abort);
   if(this.jobs.get(root)===job)this.jobs.delete(root);
  }
 }

 /** Executa os commits aprovados. groups: [{id, subject, body, units:[ids]}] na ordem desejada. */
 async execute(repo,{snapshotId,groups}={},signal){
  const session=this.sessions.get(repo.root);
  if(!session||session.snapshot.id!==snapshotId)throw new GitError('O plano não está mais ativo. Analise as alterações de novo.',409);
  const result=await executeGroups(repo,session,groups,{signal});
  const remaining=session.snapshot.units.filter(u=>!session.committed.has(u.id)).map(u=>u.id);
  if(!remaining.length)this.sessions.delete(repo.root);
  this.cache.clear();
  return {...result,remaining,committed:[...session.committed]};
 }
}
