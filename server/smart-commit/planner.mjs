// Smart Commit · Commit Planner.
// Monta um grafo de relações entre as unidades (hunks e arquivos) e junta em grupos as que estão ligadas
// com força suficiente. Arestas fortes (hunks vizinhos, mesmo símbolo, arquivo e acompanhante, manifesto e
// lockfile, ciclos de dependência) nunca são separadas. Relações por uso de símbolo e import são
// "suspeitas": vêm de análise textual, não de compilação. O resultado é um plano validável: grupos com ids
// de unidades, tipo, escopo, mensagem, justificativa, dependências, ordem e incerteza.
import {classifyUnit,groupType,groupConfidence,fileKind,companionOf,TYPES} from './classify.mjs';
import {subjectFor,bodyFor,formatSubject,GENERIC_DIRS} from './messages.mjs';
import {cochange} from './history.mjs';

export const PLAN_DEFAULTS={grouping:true,testsWithCode:false,maxGroups:8,lang:'en',style:'conventional',tense:'imperative',capitalize:false,body:'auto'};
const THRESHOLD=.6;
const TYPE_ORDER=['revert','build','chore','ci','refactor','perf','fix','feat','test','docs','style'];
const dirOf=p=>p.includes('/')?p.slice(0,p.lastIndexOf('/')):'';
const stemOf=p=>p.split('/').pop().replace(/\.(test|spec)(?=\.)/,'').replace(/^test_/,'').replace(/_test(?=\.)/,'').replace(/(Tests?)(?=\.cs$)/,'').replace(/\.[^.]+$/,'').toLowerCase();

class Union{
 constructor(n){this.p=Array.from({length:n},(_,i)=>i);}
 find(i){while(this.p[i]!==i){this.p[i]=this.p[this.p[i]];i=this.p[i];}return i;}
 join(a,b){a=this.find(a);b=this.find(b);if(a!==b)this.p[b]=a;return a!==b;}
}

/** Arestas entre unidades: [{a, b, w, kind, dir?, detail}] (dir: b depende de a). */
export function relationGraph(units,{history,testsWithCode=false}={}){
 const edges=[];
 const add=(a,b,w,kind,detail,dir=false)=>{if(a!==b)edges.push({a,b,w,kind,detail,dir});};
 const byFile=new Map();
 units.forEach((u,i)=>{const list=byFile.get(u.path)||[];list.push(i);byFile.set(u.path,list);});
 // Mesmo arquivo: vizinhança, mesmo símbolo, mesmo tipo.
 for(const list of byFile.values()){
  const sorted=[...list].sort((x,y)=>(units[x].oldIdx??0)-(units[y].oldIdx??0));
  for(let i=0;i<sorted.length;i++)for(let j=i+1;j<sorted.length;j++){
   const a=units[sorted[i]],b=units[sorted[j]];
   const gap=(b.oldIdx??0)-((a.oldIdx??0)+(a.oldLen??0));
   if(gap<=3)add(sorted[i],sorted[j],.9,'adjacent',{file:a.path});
   else if(importUse(a,b)||importUse(b,a))add(sorted[i],sorted[j],.8,'import-use',{file:a.path});
   else if(a.symbol&&b.symbol&&a.symbol.name===b.symbol.name)add(sorted[i],sorted[j],.85,'same-symbol',{symbol:a.symbol.name});
   else if(gap<=12&&a.class.type===b.class.type)add(sorted[i],sorted[j],.65,'near',{file:a.path});
   else add(sorted[i],sorted[j],a.class.type===b.class.type?.5:.3,'same-file',{file:a.path});
  }
 }
 // Índices auxiliares para relações entre arquivos.
 const declares=new Map(); // símbolo → unidades que o declaram ou mudam a assinatura
 units.forEach((u,i)=>{for(const s of [...u.declared,...u.changedSignatures,...u.removedDecls])if(s.length>=4){const l=declares.get(s)||[];l.push(i);declares.set(s,l);}});
 const strings=new Map();
 units.forEach((u,i)=>{for(const s of u.strings){const l=strings.get(s)||[];l.push(i);strings.set(s,l);}});
 const byStem=new Map();
 units.forEach((u,i)=>{const k=stemOf(u.path);const l=byStem.get(k)||[];l.push(i);byStem.set(k,l);});
 units.forEach((u,i)=>{
  // Usa um símbolo declarado/alterado em outra unidade (dependência suspeita: i depende de j).
  // Testes (quando ficam separados) e documentação só registram a dependência: não puxam o código junto.
  const loose=(u.class.kind==='test'&&!testsWithCode)||u.class.kind==='docs'||u.class.type==='docs';
  for(const id of u.idsAdded){const l=declares.get(id);if(l)for(const j of l)if(units[j].path!==u.path)add(j,i,loose?.35:.75,'uses-symbol',{symbol:id},true);}
  // Importa o arquivo de outra unidade.
  for(const target of u.imports){
   // Só caminhos que parecem arquivos do projeto (relativos, res://, ou com pasta); pacotes ficam de fora.
   if(!/^(\.|res:\/\/|[\w@-]+\/)/.test(target))continue;
   const clean=target.replace(/^res:\/\//,'').replace(/^(\.\.?\/)+/,'').replace(/\.[cm]?[jt]sx?$|\.py$|\.gd$|\.h(pp)?$/,'');
   if(clean.length<3)continue;
   units.forEach((v,j)=>{
    if(j===i||v.path===u.path||!(v.status==='added'||v.status==='renamed'||v.declared.length||v.changedSignatures.length||v.removedDecls.length))return;
    const p=v.path.replace(/\.[^./]+$/,'');
    if(p===clean||p.endsWith('/'+clean))add(j,i,loose?.35:.7,'imports',{file:v.path},true);
   });
  }
  // Texto compartilhado (chave de tradução, mensagem de erro, nome de configuração).
  for(const s of u.strings){const l=strings.get(s);if(l&&l.length<=6)for(const j of l)if(j>i&&units[j].path!==u.path)add(i,j,.65,'shared-string',{});}
  // Acompanhantes (Godot .import/.uid) e lockfile ↔ manifesto: inseparáveis.
  const main=companionOf(u.path);
  if(main)units.forEach((v,j)=>{if(v.path===main)add(j,i,1,'companion',{file:main});});
  if(u.class.kind==='lock'){const dir=dirOf(u.path);units.forEach((v,j)=>{if(j!==i&&dirOf(v.path)===dir&&v.class.kind==='build'&&v.class.signals.includes('deps-changed'))add(j,i,1,'lockfile',{file:v.path});});}
 });
 // Cabeçalho ↔ implementação (C/C++) e teste ↔ código pelo nome do arquivo.
 for(const list of byStem.values()){
  if(list.length<2||list.length>20)continue;
  for(let x=0;x<list.length;x++)for(let y=x+1;y<list.length;y++){
   const i=list[x],j=list[y],a=units[i],b=units[j];if(a.path===b.path)continue;
   const header=/\.(h|hh|hpp|hxx)$/i,source=/\.(c|cc|cpp|cxx)$/i;
   if((header.test(a.path)&&source.test(b.path))||(header.test(b.path)&&source.test(a.path))){
    const shared=a.touchedDecls.filter(s=>b.touchedDecls.includes(s)||b.symbol?.name?.endsWith(s));
    add(i,j,shared.length?.8:.55,'header-source',{file:a.path});
   }
   const ta=a.class.kind==='test',tb=b.class.kind==='test';
   if(ta!==tb){const [impl,test]=ta?[j,i]:[i,j];add(impl,test,testsWithCode?.7:.3,'test-of',{file:units[impl].path});}
  }
 }
 // Histórico: arquivos que costumam mudar juntos.
 if(history){
  const files=[...byFile.keys()];
  for(let x=0;x<files.length;x++)for(let y=x+1;y<files.length;y++){
   const c=cochange(history,files[x],files[y]);
   if(c>=.25)add(byFile.get(files[x])[0],byFile.get(files[y])[0],Math.min(.62,.25+.4*c),'cochange',{a:files[x],b:files[y]});
  }
 }
 // Mesmo escopo e mesmo tipo: relação fraca, usada só na consolidação.
 const scoped=new Map();
 units.forEach((u,i)=>{const k=u.class.type+'\0'+scopeKey(u.path);const l=scoped.get(k)||[];l.push(i);scoped.set(k,l);});
 for(const l of scoped.values())if(l.length<=60)for(let x=0;x<l.length;x++)for(let y=x+1;y<l.length;y++)if(units[l[x]].path!==units[l[y]].path)add(l[x],l[y],.45,'same-scope',{scope:scopeKey(units[l[x]].path),type:units[l[x]].class.type});
 return edges;
}
// Um trecho de import traz nomes que o outro trecho do mesmo arquivo passa a usar.
function importUse(a,b){if(!a.importsChanged||!a.idsAdded.length)return false;const names=new Set(a.idsAdded);return b.idsAdded.some(x=>names.has(x));}
function scopeKey(p){const segs=dirOf(p).split('/').filter(s=>s&&!GENERIC_DIRS.has(s.toLowerCase()));return segs[0]||'';}

/** Escopo de um grupo, respeitando os escopos que o repositório já usa. */
export function scopeFor(units,type,history){
 const style=history?.style;
 if(style&&style.sample>=10&&style.conventional>=.5&&style.scopeRatio<.15)return null;
 const paths=units.map(u=>u.path);
 const known=style?.scopes||{};
 if(Object.keys(known).length){
  const words=new Set();
  for(const p of paths){for(const s of p.toLowerCase().split('/'))words.add(s.replace(/\.[^.]+$/,''));words.add(stemOf(p));}
  let best=null,bestN=0;
  for(const [s,n] of Object.entries(known))if(n>bestN&&n>=2&&[...words].some(w=>w===s||(s.length>=4&&w.includes(s))||(w.length>=4&&s.includes(w)))){best=s;bestN=n;}
  if(best)return best;
  if(type==='build'&&units.some(u=>u.class.signals.includes('deps-changed'))&&known.deps)return 'deps';
 }
 if(['docs','ci','revert'].includes(type))return null;
 const dirs=paths.map(p=>dirOf(p).split('/').filter(s=>s&&!GENERIC_DIRS.has(s.toLowerCase())));
 let i=0;while(dirs.every(d=>d[i]&&d[i]===dirs[0][i]))i++;
 let scope=i?dirs[0][i-1]:null;
 if(!scope){
  const count=new Map();for(const d of dirs)if(d[0])count.set(d[0],(count.get(d[0])||0)+1);
  const top=[...count.entries()].sort((a,b)=>b[1]-a[1])[0];
  if(top&&top[1]>=paths.length*.6)scope=top[0];
 }
 if(!scope&&new Set(paths).size===1&&fileKind(paths[0])==='code')scope=stemOf(paths[0]);
 scope=scope?.toLowerCase().replace(/[^a-z0-9._/-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,24)||null;
 return scope||null;
}

/**
 * Plano determinístico. units: unidades do snapshot (com class já calculada ou não).
 * options: PLAN_DEFAULTS + {history, revert:{subject}}.
 */
export function buildPlan(rawUnits,options={}){
 const o={...PLAN_DEFAULTS,...options};
 const units=rawUnits.map(u=>u.class?u:{...u,class:classifyUnit(u)});
 if(o.revert)for(const u of units)u.class={...u.class,type:'revert',confidence:.9,signals:[...u.class.signals,'revert']};
 const n=units.length;
 const uf=new Union(n);
 const edges=n>1?relationGraph(units,o):[];
 const why=Array.from({length:n},()=>[]);
 if(!o.grouping||o.revert)for(let i=1;i<n;i++)uf.join(0,i);
 else{
  for(const e of edges)if(e.w>=THRESHOLD&&uf.join(e.a,e.b)){why[e.a].push(e);why[e.b].push(e);}
 }
 // Componentes → grupos.
 let groups=new Map();
 for(let i=0;i<n;i++){const r=uf.find(i);if(!groups.has(r))groups.set(r,[]);groups.get(r).push(i);}
 const typeOf=list=>groupType(list.map(i=>units[i]));
 const cross=(A,B)=>{const sa=new Set(A),sb=new Set(B);let w=0,best=null;for(const e of edges)if((sa.has(e.a)&&sb.has(e.b))||(sa.has(e.b)&&sb.has(e.a))){if(e.w>w){w=e.w;best=e;}}return {w,edge:best};};
 const ambiguous=new Set();
 if(o.grouping&&!o.revert&&groups.size>1){
  // 1) Tipos "de apoio" do mesmo tipo (e escopo, para testes) viram um grupo só.
  const merge=(ka,kb)=>{groups.get(ka).push(...groups.get(kb));groups.delete(kb);};
  const supportKey=list=>{const t=typeOf(list);if(['docs','ci','style','build'].includes(t))return t;if(t==='test')return 'test\0'+(o.testsWithCode?'':scopeKey(units[list[0]].path));return null;};
  const seen=new Map();
  for(const [k,list] of [...groups]){const s=supportKey(list);if(!s)continue;if(seen.has(s))merge(seen.get(s),k);else seen.set(s,k);}
  // 2) Unidade solta com classificação fraca vai para o grupo mais ligado a ela (fica marcada ambígua).
  for(const [k,list] of [...groups]){
   if(!groups.has(k)||list.length!==1)continue;
   const u=units[list[0]];if(u.class.confidence>=.5&&!['companion','asset','i18n','config'].includes(u.class.kind))continue;
   let bestK=null,bestW=0;
   for(const [k2,l2] of groups)if(k2!==k){const {w}=cross(list,l2);if(w>bestW){bestW=w;bestK=k2;}}
   if(bestK!==null&&bestW>=.4){merge(bestK,k);ambiguous.add(list[0]);}
  }
  // 3) Mesmo tipo e relação razoável (mesmo escopo, histórico): junta.
  let changed=true;
  while(changed){
   changed=false;
   const keys=[...groups.keys()];
   outer:for(let x=0;x<keys.length;x++)for(let y=x+1;y<keys.length;y++){
    const A=groups.get(keys[x]),B=groups.get(keys[y]);
    if(typeOf(A)!==typeOf(B))continue;
    const {w}=cross(A,B);
    if(w>=.45){merge(keys[x],keys[y]);changed=true;break outer;}
   }
  }
 }
 // Dependências entre grupos (arestas dirigidas) e ciclos: grupos em ciclo se juntam.
 const groupOf=()=>{const m=new Map();for(const [k,l] of groups)for(const i of l)m.set(i,k);return m;};
 const mergeCycles=()=>{
  for(let guard=0;guard<50;guard++){
   const g=groupOf();const deps=new Map();
   for(const e of edges)if(e.dir){const ga=g.get(e.a),gb=g.get(e.b);if(ga!==gb){if(!deps.has(gb))deps.set(gb,new Set());deps.get(gb).add(ga);}}
   const cycle=findCycle([...groups.keys()],deps);
   if(!cycle)return deps;
   const [first,...rest]=cycle;for(const k of rest){if(groups.has(k)&&k!==first){groups.get(first).push(...groups.get(k));groups.delete(k);}}
   for(const i of groups.get(first))why[i].push({kind:'merged-cycle'});
  }
  return new Map();
 };
 let deps=mergeCycles();
 // Limite de grupos: junta os mais relacionados (preferindo o mesmo tipo) até caber.
 while(groups.size>Math.max(1,o.maxGroups)){
  const keys=[...groups.keys()];let best=null,bestScore=-1;
  for(let x=0;x<keys.length;x++)for(let y=x+1;y<keys.length;y++){
   const A=groups.get(keys[x]),B=groups.get(keys[y]);
   const score=cross(A,B).w+(typeOf(A)===typeOf(B)?.5:0)-(A.length+B.length)/1000;
   if(score>bestScore){bestScore=score;best=[keys[x],keys[y]];}
  }
  groups.get(best[0]).push(...groups.get(best[1]));groups.delete(best[1]);
  for(const i of groups.get(best[0]))why[i].push({kind:'merged-limit'});
  deps=mergeCycles();
 }
 const plan=finalizePlan(units,edges,groups,o,{why,ambiguous});
 // Contexto interno para a IA refinar o plano (não vai para a interface).
 Object.defineProperty(plan,'context',{value:{units,edges,lists:new Map(plan.groups.map(g=>[g.id,g.units.map(id=>units.findIndex(u=>u.id===id))])),ambiguous},enumerable:false});
 return plan;
}
/** Arestas fortes: unidades ligadas assim nunca podem ficar em commits diferentes. */
export const HARD_KINDS=new Set(['adjacent','companion','lockfile','import-use']);
/**
 * Fecha um agrupamento (Map chave → índices das unidades): tipo, escopo, mensagem, justificativa,
 * dependências, ordem e incerteza. Usado pelo agrupamento determinístico e para validar o da IA.
 * extra: {why, ambiguous, order:[chaves na ordem preferida], overrides: Map chave → {type, scope, subject, body, note, uncertainty}}.
 */
export function finalizePlan(units,edges,groups,o,{why=units.map(()=>[]),ambiguous=new Set(),order:preferred=null,overrides=new Map()}={}){
 o={...PLAN_DEFAULTS,...o};
 const n=units.length;
 const typeOf=list=>groupType(list.map(i=>units[i]));
 const groupOf=()=>{const m=new Map();for(const [k,l] of groups)for(const i of l)m.set(i,k);return m;};
 const built=[...groups.entries()].map(([k,list])=>{
  const us=[...list].sort((a,b)=>a-b).map(i=>units[i]);
  const ov=overrides.get(k)||{};
  const type=ov.type||typeOf(list);
  const scope=ov.scope!==undefined?ov.scope:scopeFor(us,type,o.history);
  const confidence=groupConfidence(us,type);
  const rationale=[];
  const push=r=>{if(rationale.length<5&&!rationale.some(x=>x.code===r.code&&JSON.stringify(x.vars)===JSON.stringify(r.vars)))rationale.push(r);};
  if(ov.note)push({code:'ai',vars:{text:ov.note}});
  if(!o.grouping)push({code:'grouping-disabled',vars:{}});
  if(o.revert)push({code:'revert',vars:{subject:o.revert.subject}});
  for(const i of list)for(const e of why[i]||[])push({code:e.kind,vars:e.detail||{}});
  if(!ov.note){
   // Sem justificativa registrada (ex.: agrupamento da IA): explica pelas arestas internas mais fortes.
   if(!rationale.length&&list.length>1){const inside=new Set(list);for(const e of [...edges].sort((a,b)=>b.w-a.w))if(inside.has(e.a)&&inside.has(e.b)&&e.w>=.45)push({code:e.kind,vars:e.detail||{}});}
   if(list.length===1)push({code:'single-unit',vars:{type}});
   else if(!rationale.length)push({code:'same-type',vars:{type}});
  }
  const files=new Set(us.map(u=>u.path));
  return {key:k,list,units:us,type,scope,confidence,rationale,files,ov};
 });
 const fileGroups=new Map();for(const g of built)for(const f of g.files){fileGroups.set(f,(fileGroups.get(f)||0)+1);}
 const g2=groupOf();const depEdges=[];
 for(const e of edges)if(e.dir){const ga=g2.get(e.a),gb=g2.get(e.b);if(ga!==gb&&!depEdges.some(d=>d.from===ga&&d.to===gb))depEdges.push({from:ga,to:gb,kind:e.kind,detail:e.detail});}
 const order=topoOrder(built,depEdges,preferred);
 const idOf=new Map(order.map((g,i)=>[g.key,'g'+(i+1)]));
 const subjectOpts={lang:o.lang,style:o.style,tense:o.tense,capitalize:o.capitalize};
 const result=order.map((g,i)=>{
  const id=idOf.get(g.key);
  const split=[...g.files].some(f=>fileGroups.get(f)>1);
  if(split)g.rationale.push({code:'split-file',vars:{file:[...g.files].find(f=>fileGroups.get(f)>1)}});
  const dependsOn=[...new Set(depEdges.filter(d=>d.to===g.key).map(d=>idOf.get(d.from)))];
  const amb=g.list.filter(i=>ambiguous.has(i)||units[i].class.confidence<.4).map(i=>units[i].id);
  let uncertainty=g.confidence<.45||amb.length>g.list.length/2?'high':g.confidence<.65||split||dependsOn.length||amb.length?'medium':'low';
  if(g.ov.uncertainty&&['low','medium','high'].indexOf(g.ov.uncertainty)>['low','medium','high'].indexOf(uncertainty))uncertainty=g.ov.uncertainty;
  // Testes herdam o escopo do código que testam.
  if(g.type==='test'&&!g.scope&&g.ov.scope===undefined){const dep=depEdges.find(d=>d.to===g.key);const src=dep&&built.find(x=>x.key===dep.from);if(src?.scope)g.scope=src.scope;}
  const subject=g.ov.subject||(g.ov.rawSubject?formatSubject(g.type,g.scope,g.ov.rawSubject,subjectOpts):subjectFor({type:g.type,scope:g.scope,units:g.units,revert:o.revert?.subject},subjectOpts));
  const body=g.ov.body!==undefined?g.ov.body:o.body==='never'?'':o.body==='always'||g.files.size>1?bodyFor(g.units,{lang:o.lang}):'';
  return {id,name:nameOf(g),type:g.type,scope:g.scope,subject,body,units:g.units.map(u=>u.id),rationale:g.rationale,dependsOn,order:i+1,uncertainty,confidence:g.confidence,ambiguous:amb,splitFile:split,selected:true,source:g.ov.source||'rules'};
 });
 const dependencies=depEdges.map(d=>({from:idOf.get(d.from),to:idOf.get(d.to),kind:d.kind,detail:d.detail,confidence:'suspected'}));
 return {
  summary:{files:new Set(units.map(u=>u.path)).size,units:n,additions:units.reduce((s,u)=>s+u.additions,0),deletions:units.reduce((s,u)=>s+u.deletions,0),groups:result.length},
  groups:result,excluded:[],dependencies,
  classes:Object.fromEntries(units.map(u=>[u.id,u.class])),
 };
}
function nameOf(g){
 const files=[...g.files];
 if(g.scope)return g.scope;
 if(files.length===1)return files[0].split('/').pop();
 return g.type;
}
function findCycle(keys,deps){
 const state=new Map(),stack=[];
 const visit=k=>{
  state.set(k,1);stack.push(k);
  for(const d of deps.get(k)||[]){
   if(state.get(d)===1)return stack.slice(stack.indexOf(d));
   if(!state.get(d)){const c=visit(d);if(c)return c;}
  }
  stack.pop();state.set(k,2);return null;
 };
 for(const k of keys)if(!state.get(k)){const c=visit(k);if(c)return c;}
 return null;
}
function topoOrder(groups,deps,preferred=null){
 const rank=g=>preferred?.includes(g.key)?preferred.indexOf(g.key):TYPE_ORDER.indexOf(g.type)*1e6-g.list.length;
 const left=[...groups].sort((a,b)=>rank(a)-rank(b));const out=[];
 while(left.length){
  const i=left.findIndex(g=>!deps.some(d=>d.to===g.key&&left.some(x=>x.key===d.from)));
  out.push(...left.splice(i<0?0:i,1));
 }
 return out;
}
export {TYPES};
