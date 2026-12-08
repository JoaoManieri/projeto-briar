// Resolução de conflitos · a parte sem tela: ler os trechos em conflito, comparar os dois lados por linha
// ou por palavra, montar o resultado a partir das escolhas e sugerir a saída dos casos simples.
import {msg} from './i18n';

export type Hunk={ours:string[];theirs:string[];base:string[]|null};
export type Segment={type:'text';lines:string[]}|{type:'conflict';hunk:Hunk};

const START=/^<{7}( |$)/,BASE=/^\|{7}( |$)/,END=/^>{7}( |$)/;
/** Há marcadores de conflito no texto? */
export const hasMarkers=(text:string)=>/^(<{7}|>{7}|\|{7})( |$)|^={7}\r?$/m.test(text);

/** Divide o arquivo em trechos comuns e blocos <<<<<<< (||||||| base) ======= >>>>>>>. */
export function parseConflict(text:string):Segment[]{
  const out:Segment[]=[];let common:string[]=[];let block:{ours:string[];base:string[];theirs:string[];hasBase:boolean}|null=null;let part:'ours'|'base'|'theirs'='ours';
  for(const line of text.split('\n')){
    const l=line.replace(/\r$/,'');
    if(!block&&START.test(l)){if(common.length)out.push({type:'text',lines:common});common=[];block={ours:[],base:[],theirs:[],hasBase:false};part='ours';}
    else if(block&&part==='ours'&&BASE.test(l)){part='base';block.hasBase=true;}
    else if(block&&part!=='theirs'&&l==='=======')part='theirs';
    else if(block&&part==='theirs'&&END.test(l)){out.push({type:'conflict',hunk:{ours:block.ours,theirs:block.theirs,base:block.hasBase?block.base:null}});block=null;}
    else if(block)block[part].push(line);
    else common.push(line);
  }
  if(block)return [{type:'text',lines:text.split('\n')}];
  if(common.length)out.push({type:'text',lines:common});
  return trimHunks(out);
}

// Linhas iguais no começo ou no fim dos dois lados saem do conflito: não há o que escolher nelas.
function trimHunks(segs:Segment[]):Segment[]{
  const out:Segment[]=[];
  const text=(lines:string[])=>{if(!lines.length)return;const last=out[out.length-1];if(last?.type==='text')last.lines=[...last.lines,...lines];else out.push({type:'text',lines:[...lines]});};
  for(const s of segs){
    if(s.type==='text'){text(s.lines);continue;}
    const {ours,theirs,base}=s.hunk;
    let a=0;while(a<ours.length&&a<theirs.length&&ours[a]===theirs[a])a++;
    let z=0;while(z<ours.length-a&&z<theirs.length-a&&ours[ours.length-1-z]===theirs[theirs.length-1-z])z++;
    const o=ours.slice(a,ours.length-z),th=theirs.slice(a,theirs.length-z);
    let b=base;
    if(b&&a&&same(b.slice(0,a),ours.slice(0,a)))b=b.slice(a);
    if(b&&z&&b.length>=z&&same(b.slice(b.length-z),ours.slice(ours.length-z)))b=b.slice(0,b.length-z);
    text(ours.slice(0,a));
    if(same(o,th))text(o);
    else out.push({type:'conflict',hunk:{ours:o,theirs:th,base:b}});
    text(ours.slice(ours.length-z));
  }
  return out;
}
const same=(a:string[],b:string[])=>a.length===b.length&&a.every((x,i)=>x===b[i]);

/** O arquivo inteiro escolhendo sempre o mesmo lado (para comparar duas leituras do mesmo conflito). */
export function whole(segs:Segment[],side:'ours'|'theirs'){return segs.flatMap(s=>s.type==='text'?s.lines:s.hunk[side]).join('\n');}

/**
 * Qual leitura usar: o arquivo do disco ou o merge refeito com a base (diff3). O diff3 só vale quando
 * dá o mesmo arquivo com "tudo meu" e com "tudo recebido", ou seja, ninguém mexeu no arquivo depois.
 */
export function readConflict(file:string,diff3:string|null):{segments:Segment[];withBase:boolean}{
  const fromFile=parseConflict(file);
  if(diff3&&hasMarkers(diff3)){
    const fromBase=parseConflict(diff3);
    if(fromBase.some(s=>s.type==='conflict')&&whole(fromBase,'ours')===whole(fromFile,'ours')&&whole(fromBase,'theirs')===whole(fromFile,'theirs'))return {segments:fromBase,withBase:true};
  }
  return {segments:fromFile,withBase:fromFile.some(s=>s.type==='conflict'&&s.hunk.base!==null)};
}

// ---- Comparação ----
export type Piece={kind:'same';text:string}|{kind:'choice';ours:string;theirs:string};
export type Grain='line'|'word';
const WORD=/\n|[ \t]+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
function tokens(lines:string[],grain:Grain){
  if(!lines.length)return [];
  return grain==='line'?lines.map(l=>l+'\n'):(lines.join('\n')+'\n').match(WORD)||[];
}
// Maior subsequência comum (programação dinâmica, depois de tirar começo e fim iguais). null = grande demais.
function lcsPairs(a:string[],b:string[],limit=3_000_000):[number,number][]|null{
  let s=0;while(s<a.length&&s<b.length&&a[s]===b[s])s++;
  let e=0;while(e<a.length-s&&e<b.length-s&&a[a.length-1-e]===b[b.length-1-e])e++;
  const A=a.slice(s,a.length-e),B=b.slice(s,b.length-e),n=A.length,m=B.length;
  if(n*m>limit)return null;
  const dp=new Uint32Array((n+1)*(m+1)),w=m+1;
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i*w+j]=A[i]===B[j]?dp[(i+1)*w+j+1]+1:Math.max(dp[(i+1)*w+j],dp[i*w+j+1]);
  const pairs:[number,number][]=[];
  for(let i=0;i<s;i++)pairs.push([i,i]);
  let i=0,j=0;
  while(i<n&&j<m){if(A[i]===B[j]){pairs.push([s+i,s+j]);i++;j++;}else if(dp[(i+1)*w+j]>=dp[i*w+j+1])i++;else j++;}
  for(let k=0;k<e;k++)pairs.push([a.length-e+k,b.length-e+k]);
  return pairs;
}

/**
 * Os dois lados de um trecho como sequência de partes iguais e de escolhas (o que só um lado tem, ou o
 * que cada lado tem de diferente no mesmo lugar). Por palavra, espaços soltos entre duas escolhas entram
 * na escolha, para não picar demais. null quando o trecho é grande demais para comparar.
 */
export function pieces(ours:string[],theirs:string[],grain:Grain):Piece[]|null{
  if(grain==='line')return diffPieces(tokens(ours,'line'),tokens(theirs,'line'),false);
  // Por palavra: primeiro por linha; cada região diferente só é picada em palavras quando os dois lados
  // se parecem (a mesma linha editada). Blocos reescritos ficam inteiros, para escolher um ou outro.
  const lines=diffPieces(tokens(ours,'line'),tokens(theirs,'line'),false);
  if(!lines)return null;
  const out:Piece[]=[];
  for(const p of lines){
    if(p.kind==='same'||!p.ours||!p.theirs){out.push(p);continue;}
    const a=(p.ours.match(WORD)||[]),b=(p.theirs.match(WORD)||[]);
    const pairs=lcsPairs(a,b,2_000_000);
    const words=pairs&&2*pairs.filter(([x])=>!/^\s+$/.test(a[x])).length/Math.max(1,a.filter(x=>!/^\s+$/.test(x)).length+b.filter(x=>!/^\s+$/.test(x)).length);
    // Mesmo número de linhas (linhas editadas uma a uma) aceita menos semelhança que blocos de tamanhos diferentes.
    const pairedLines=p.ours.split('\n').length===p.theirs.split('\n').length;
    const fine=words!==null&&words>=(pairedLines?.4:.6)?diffPieces(a,b,true):null;
    out.push(...(fine||[p]));
  }
  // Junta partes vizinhas do mesmo tipo que a divisão por região separou.
  return out.reduce<Piece[]>((acc,p)=>{const last=acc[acc.length-1];
    if(p.kind==='same'&&last?.kind==='same')last.text+=p.text;
    else if(p.kind==='choice'&&last?.kind==='choice'){last.ours+=p.ours;last.theirs+=p.theirs;}
    else acc.push({...p});return acc;},[]);
}
function diffPieces(a:string[],b:string[],word:boolean):Piece[]|null{
  const pairs=lcsPairs(a,b,word?2_000_000:3_000_000);
  if(!pairs)return null;
  const out:Piece[]=[];
  const push=(p:Piece)=>{const last=out[out.length-1];
    if(p.kind==='same'&&last?.kind==='same')last.text+=p.text;
    else if(p.kind==='choice'&&last?.kind==='choice'){last.ours+=p.ours;last.theirs+=p.theirs;}
    else out.push({...p});};
  let i=0,j=0;
  for(const [x,y] of [...pairs,[a.length,b.length] as [number,number]]){
    if(x>i||y>j)push({kind:'choice',ours:a.slice(i,x).join(''),theirs:b.slice(j,y).join('')});
    if(x<a.length&&y<b.length)push({kind:'same',text:a[x]});
    i=x+1;j=y+1;
  }
  if(word){
    // "a b" igual entre duas escolhas vira parte da escolha: [x] [y] em vez de [x] · [y].
    for(let k=1;k<out.length-1;k++){
      const p=out[k];
      if(p.kind==='same'&&/^[ \t]{1,2}$/.test(p.text)&&out[k-1].kind==='choice'&&out[k+1].kind==='choice'){
        const l=out[k-1] as Extract<Piece,{kind:'choice'}>,r=out[k+1] as Extract<Piece,{kind:'choice'}>;
        l.ours+=p.text+r.ours;l.theirs+=p.text+r.theirs;out.splice(k,2);k--;
      }
    }
  }
  return out;
}

// ---- Montagem ----
/** Escolha de uma parte: o que fica de cada lado (por linha, no modo por linhas) e qual lado vem antes. */
export type ChoiceState={ours:boolean[];theirs:boolean[];first:'ours'|'theirs';set:boolean};
const altLines=(text:string)=>text?text.replace(/\n$/,'').split('\n'):[];
/** Quantas opções cada lado tem numa escolha: linhas no modo por linhas, o trecho inteiro por palavra. */
export function slots(p:Extract<Piece,{kind:'choice'}>,grain:Grain){return grain==='line'?{ours:altLines(p.ours).length,theirs:altLines(p.theirs).length}:{ours:p.ours?1:0,theirs:p.theirs?1:0};}
export function emptyState(p:Extract<Piece,{kind:'choice'}>,grain:Grain):ChoiceState{const n=slots(p,grain);return {ours:Array(n.ours).fill(false),theirs:Array(n.theirs).fill(false),first:'ours',set:false};}
export function fillState(p:Extract<Piece,{kind:'choice'}>,grain:Grain,side:'ours'|'theirs'):ChoiceState{
  const n=slots(p,grain);
  // O lado escolhido sem nada nesta parte (só o outro lado tem texto aqui) = a parte some.
  return {ours:Array(n.ours).fill(side==='ours'),theirs:Array(n.theirs).fill(side==='theirs'),first:side,set:true};
}
function pickText(p:Extract<Piece,{kind:'choice'}>,grain:Grain,st:ChoiceState){
  const part=(side:'ours'|'theirs')=>{
    if(grain==='word')return st[side][0]?p[side]:'';
    const ls=altLines(p[side]).filter((_,i)=>st[side][i]);
    return ls.length?ls.join('\n')+'\n':'';
  };
  return st.first==='ours'?part('ours')+part('theirs'):part('theirs')+part('ours');
}
/** As linhas do resultado, ou null enquanto alguma escolha estiver em aberto. */
export function compose(list:Piece[],grain:Grain,states:ChoiceState[]):string[]|null{
  let text='',k=0;
  for(const p of list){
    if(p.kind==='same'){text+=p.text;continue;}
    const st=states[k++];if(!st?.set)return null;
    text+=pickText(p,grain,st);
  }
  // Cada linha termina em \n nas partes; texto vazio = nenhuma linha.
  if(text==='')return [];
  return (text.endsWith('\n')?text.slice(0,-1):text).split('\n');
}

// ---- Sugestões ----
export type Quick='ours'|'theirs'|'both'|'both-rev';
export type Suggestion={how:Quick;reason:string;safe:boolean};
const norm=(ls:string[])=>ls.map(l=>l.trim()).filter(Boolean).join('\n');
function subsequence(small:string[],big:string[]){let i=0;for(const l of big)if(i<small.length&&l===small[i])i++;return i===small.length;}
/**
 * O caso simples de um trecho, quando há um. safe: a saída não perde nada de nenhum dos lados e pode ser
 * aplicada de uma vez para vários trechos; as outras aparecem só como sugestão no trecho.
 */
export function suggest(h:Hunk):Suggestion|null{
  const {ours,theirs,base}=h;
  if(norm(ours)===norm(theirs))return {how:'ours',reason:msg('Os dois lados só diferem em espaços ou linhas em branco.'),safe:true};
  // Espaço no meio da linha pode estar dentro de um texto entre aspas: sugere, mas não aplica sozinho.
  if(norm(ours).replace(/\s+/g,' ')===norm(theirs).replace(/\s+/g,' '))return {how:'ours',reason:msg('Os dois lados só diferem em espaços ou linhas em branco.'),safe:false};
  if(base){
    if(same(ours,base))return {how:'theirs',reason:msg('Só a versão recebida mudou este trecho.'),safe:true};
    if(same(theirs,base))return {how:'ours',reason:msg('Só a sua versão mudou este trecho.'),safe:true};
  }
  const kept=(side:string[])=>!base||subsequence(base,side);
  if(theirs.length&&subsequence(theirs,ours))return {how:'ours',reason:msg('A sua versão já contém tudo o que a recebida tem aqui.'),safe:kept(theirs)};
  if(ours.length&&subsequence(ours,theirs))return {how:'theirs',reason:msg('A versão recebida já contém tudo o que a sua tem aqui.'),safe:kept(ours)};
  if(base&&!base.length&&ours.length&&theirs.length)return {how:'both',reason:msg('Os dois lados só acrescentaram linhas neste ponto.'),safe:false};
  return null;
}
export function quickLines(h:Hunk,how:Quick){return how==='ours'?h.ours:how==='theirs'?h.theirs:how==='both'?[...h.ours,...h.theirs]:[...h.theirs,...h.ours];}

/** O arquivo com os trechos resolvidos aplicados; os que faltam voltam com marcadores. */
export function buildFile(segs:Segment[],results:(string[]|undefined)[],labels:{ours:string;theirs:string}){
  const out:string[]=[];let k=0;
  for(const s of segs){
    if(s.type==='text'){out.push(...s.lines);continue;}
    const r=results[k++];
    if(r)out.push(...r);
    else out.push(`<<<<<<< ${labels.ours}`,...s.hunk.ours,'=======',...s.hunk.theirs,`>>>>>>> ${labels.theirs}`);
  }
  return out.join('\n');
}
