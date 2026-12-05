// Smart Commit · personalização pelo histórico do repositório (estatística, sem treinar modelo).
// Lê os últimos commits (só assunto e arquivos) para descobrir idioma, estilo (Conventional Commits ou
// não), escopos frequentes, tamanho típico, capitalização, tempo verbal e arquivos que costumam mudar
// juntos. O resultado fica em cache pelo HEAD.
import {gitText} from './git-io.mjs';

const CONVENTIONAL=/^(\w+)(\(([^)]+)\))?(!)?:\s+(.+)$/;
const WORDS={
 pt:new Set('de da do das dos para com não nao em uma um que na no nas nos ao pela pelo adiciona adicionar adicionado adicionada corrige corrigir corrigido corrigida atualiza atualizar atualizado atualizada remove remover removido cria criar criado melhora melhorar ajusta ajustar ajustado arquivo arquivos tela botão botao configuração configuracoes mensagem versão novo nova'.split(' ')),
 es:new Set('de del para con en una un que la el los las al por añade añadir añadido agrega agregar corrige corregir corregido actualiza actualizar actualizado elimina eliminar crea crear mejora mejorar ajusta ajustar archivo pantalla botón versión nuevo nueva'.split(' ')),
 en:new Set('the to for with in and of on a an add adds added fix fixes fixed update updates updated remove removes removed create created improve improved refactor use support handle allow make change changes new file files when from'.split(' ')),
};
const PAST={en:/^(added|fixed|updated|removed|created|improved|changed|refactored|moved|renamed)\b/i,pt:/^(adicionad[oa]s?|corrigid[oa]s?|atualizad[oa]s?|removid[oa]s?|criad[oa]s?|melhorad[oa]s?|ajustad[oa]s?|alterad[oa]s?)\b/i,es:/^(añadid[oa]s?|agregad[oa]s?|corregid[oa]s?|actualizad[oa]s?|eliminad[oa]s?|cread[oa]s?|mejorad[oa]s?)\b/i};
const INFINITIVE={pt:/^(adicionar|corrigir|atualizar|remover|criar|melhorar|ajustar|alterar|implementar|refatorar)\b/i,es:/^(añadir|agregar|corregir|actualizar|eliminar|crear|mejorar|ajustar|implementar|refactorizar)\b/i};

/** Estatística de uma lista de assuntos de commit. */
export function analyzeSubjects(subjects){
 const list=subjects.map(s=>s.trim()).filter(s=>s&&!/^(Merge|Revert ")/.test(s));
 const n=list.length;
 const stats={sample:n,conventional:0,language:null,languages:{pt:0,en:0,es:0},types:{},scopes:{},avgLength:0,capitalized:0,tense:'imperative',scopeRatio:0,examples:{}};
 if(!n)return stats;
 let conv=0,withScope=0,len=0,cap=0,past=0,inf=0;
 for(const s of list){
  const m=CONVENTIONAL.exec(s);let text=s;
  if(m){conv++;const type=m[1].toLowerCase();stats.types[type]=(stats.types[type]||0)+1;if(m[3]){withScope++;for(const sc of m[3].split(/[,/]/).map(x=>x.trim().toLowerCase()).filter(Boolean))stats.scopes[sc]=(stats.scopes[sc]||0)+1;}text=m[5];(stats.examples[type]??=[]).length<4&&stats.examples[type].push(s);}
  len+=s.length;
  if(/^[A-ZÀ-Ú]/.test(text))cap++;
  const words=text.toLowerCase().split(/[^a-zà-úñç]+/).filter(Boolean);
  for(const lang of ['pt','en','es'])for(const w of words)if(WORDS[lang].has(w))stats.languages[lang]++;
  if(/[ãõçêâ]|ção\b|ões\b/i.test(text))stats.languages.pt+=2;
  if(/ñ|ción\b|ciones\b/i.test(text))stats.languages.es+=2;
 }
 const best=Object.entries(stats.languages).sort((a,b)=>b[1]-a[1]);
 stats.language=best[0][1]>=Math.max(3,n*.3)?best[0][0]:null;
 for(const s of list){const text=(CONVENTIONAL.exec(s)?.[5]||s);if(stats.language&&PAST[stats.language]?.test(text))past++;if(stats.language&&INFINITIVE[stats.language]?.test(text))inf++;}
 stats.conventional=Math.round(conv/n*100)/100;
 stats.scopeRatio=conv?Math.round(withScope/conv*100)/100:0;
 stats.avgLength=Math.round(len/n);
 stats.capitalized=Math.round(cap/n*100)/100;
 stats.tense=past>n*.3?'past':inf>n*.3?'infinitive':'imperative';
 return stats;
}

const cache=new Map(); // root → {head, value}
/** Estilo do repositório + pares de arquivos que mudam juntos. */
export async function repoHistory(repo,{signal,limit=400}={}){
 const head=await repo.head();
 if(!head)return {style:analyzeSubjects([]),cochange:new Map(),commits:0};
 const hit=cache.get(repo.root);if(hit?.head===head)return hit.value;
 const [subjects,names]=await Promise.all([
  gitText(repo.root,['log','-n',String(limit),'--no-merges','--format=%s%x00','HEAD'],{signal}),
  gitText(repo.root,['log','-n','300','--no-merges','--name-only','--format=%x1e','HEAD'],{signal}),
 ]);
 const commits=names.split('\x1e').map(block=>block.split('\n').map(s=>s.trim()).filter(Boolean)).filter(files=>files.length&&files.length<=40);
 const count=new Map(),pair=new Map();
 for(const files of commits){
  for(const f of files)count.set(f,(count.get(f)||0)+1);
  if(files.length>12)continue;
  for(let i=0;i<files.length;i++)for(let j=i+1;j<files.length;j++){const k=files[i]<files[j]?files[i]+'\0'+files[j]:files[j]+'\0'+files[i];pair.set(k,(pair.get(k)||0)+1);}
 }
 const value={style:analyzeSubjects(subjects.split('\0')),count,pair,commits:commits.length};
 cache.set(repo.root,{head,value});
 return value;
}
/** Força de "mudam juntos" entre dois arquivos (Jaccard dos commits), 0 a 1, ou 0 com pouco histórico. */
export function cochange(history,a,b){
 if(!history?.pair)return 0;
 const k=a<b?a+'\0'+b:b+'\0'+a;const both=history.pair.get(k)||0;
 if(both<3)return 0;
 const ca=history.count.get(a)||0,cb=history.count.get(b)||0;
 return both/Math.max(1,ca+cb-both);
}
