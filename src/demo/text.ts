// Modo demonstração · texto: diff de linhas, diff unificado (como o git diff) e merge de três vias com
// marcadores de conflito (como o git merge). Tudo em memória, para arquivos pequenos do repositório de exemplo.

export type Hunk={a:number;aLen:number;b:number;bLen:number}; // trecho de a[a..a+aLen) que vira b[b..b+bLen)

export const lines=(text:string)=>text===''?[]:text.replace(/\n$/,'').split('\n');
export const joinLines=(list:string[])=>list.length?list.join('\n')+'\n':'';

/** Trechos diferentes entre a e b (maior subsequência comum, O(n·m): os arquivos da demo são pequenos). */
export function diffLines(a:string[],b:string[]):Hunk[]{
  let start=0;while(start<a.length&&start<b.length&&a[start]===b[start])start++;
  let endA=a.length,endB=b.length;while(endA>start&&endB>start&&a[endA-1]===b[endB-1]){endA--;endB--;}
  const n=endA-start,m=endB-start;
  const lcs=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)lcs[i][j]=a[start+i]===b[start+j]?lcs[i+1][j+1]+1:Math.max(lcs[i+1][j],lcs[i][j+1]);
  const out:Hunk[]=[];let i=0,j=0,cur:Hunk|null=null;
  const flush=()=>{if(cur){out.push(cur);cur=null;}};
  while(i<n||j<m){
    if(i<n&&j<m&&a[start+i]===b[start+j]){flush();i++;j++;continue;}
    if(!cur)cur={a:start+i,aLen:0,b:start+j,bLen:0};
    if(j<m&&(i>=n||lcs[i][j+1]>=lcs[i+1][j])){cur.bLen++;j++;}
    else{cur.aLen++;i++;}
  }
  flush();
  return out;
}

export function countChanges(before:string|undefined,after:string|undefined){
  const h=diffLines(lines(before??''),lines(after??''));
  return {additions:h.reduce((s,x)=>s+x.bLen,0),deletions:h.reduce((s,x)=>s+x.aLen,0)};
}

/** Corpo do diff unificado (cabeçalhos @@ e linhas), com 3 linhas de contexto. */
function unifiedBody(a:string[],b:string[],context=3){
  const hunks=diffLines(a,b);if(!hunks.length)return '';
  const groups:Hunk[][]=[];
  for(const h of hunks){const g=groups[groups.length-1];const last=g?.[g.length-1];if(last&&h.a-(last.a+last.aLen)<=context*2)g.push(h);else groups.push([h]);}
  let out='';
  for(const g of groups){
    const first=g[0],last=g[g.length-1];
    const aStart=Math.max(0,first.a-context),aEnd=Math.min(a.length,last.a+last.aLen+context);
    const bStart=first.b-(first.a-aStart),bEnd=last.b+last.bLen+(aEnd-(last.a+last.aLen));
    const range=(start:number,len:number)=>len===1?`${start+1}`:`${len?start+1:start},${len}`;
    out+=`@@ -${range(aStart,aEnd-aStart)} +${range(bStart,bEnd-bStart)} @@\n`;
    let i=aStart;
    for(const h of g){
      for(;i<h.a;i++)out+=' '+a[i]+'\n';
      for(let k=0;k<h.aLen;k++)out+='-'+a[h.a+k]+'\n';
      for(let k=0;k<h.bLen;k++)out+='+'+b[h.b+k]+'\n';
      i=h.a+h.aLen;
    }
    for(;i<aEnd;i++)out+=' '+a[i]+'\n';
  }
  return out;
}

/** Diff de um arquivo no formato do git (before/after undefined = arquivo não existe daquele lado). */
export function fileDiff(path:string,before:string|undefined,after:string|undefined){
  if(before===after)return '';
  const head=`diff --git a/${path} b/${path}\n`+(before===undefined?'new file mode 100644\n':after===undefined?'deleted file mode 100644\n':'')+
    `index ${shortHash(before??'')}..${shortHash(after??'')}${before!==undefined&&after!==undefined?' 100644':''}\n`+
    `--- ${before===undefined?'/dev/null':'a/'+path}\n+++ ${after===undefined?'/dev/null':'b/'+path}\n`;
  return head+unifiedBody(lines(before??''),lines(after??''));
}

/**
 * Merge de três vias de um arquivo. Trechos alterados só de um lado entram; alterações iguais dos dois
 * lados entram uma vez; alterações diferentes no mesmo lugar viram bloco de conflito com marcadores.
 */
// withBase: o bloco também traz a base (||||||| base), como o git merge-file --diff3.
export function merge3(base:string,ours:string,theirs:string,labels:{ours:string;theirs:string},withBase=false):{text:string;conflict:boolean}{
  if(ours===theirs)return {text:ours,conflict:false};
  if(base===ours)return {text:theirs,conflict:false};
  if(base===theirs)return {text:ours,conflict:false};
  const B=lines(base),O=lines(ours),T=lines(theirs);
  const ho=diffLines(B,O).map(h=>({...h,side:0})),ht=diffLines(B,T).map(h=>({...h,side:1}));
  const all=[...ho,...ht].sort((x,y)=>x.a-y.a||x.side-y.side);
  // Agrupa trechos que se sobrepõem (ou se tocam) na base.
  const clusters:{lo:number;hi:number;items:typeof all}[]=[];
  for(const h of all){
    const c=clusters[clusters.length-1];
    if(c&&h.a<=c.hi){c.hi=Math.max(c.hi,h.a+h.aLen);c.items.push(h);}
    else clusters.push({lo:h.a,hi:h.a+h.aLen,items:[h]});
  }
  // Posição no lado S que corresponde ao início de base[pos] (considerando os trechos de S antes de pos).
  const delta=(list:Hunk[],pos:number)=>list.filter(h=>h.a+h.aLen<=pos).reduce((s,h)=>s+h.bLen-h.aLen,0);
  const sideText=(src:string[],list:Hunk[],lo:number,hi:number)=>{
    const inside=list.filter(h=>h.a>=lo&&h.a+h.aLen<=hi);
    const start=lo+delta(list.filter(h=>!inside.includes(h)),lo);
    const len=hi-lo+inside.reduce((s,h)=>s+h.bLen-h.aLen,0);
    return src.slice(start,start+len);
  };
  const out:string[]=[];let pos=0,conflict=false;
  for(const c of clusters){
    out.push(...B.slice(pos,c.lo));
    const fromO=c.items.some(h=>h.side===0),fromT=c.items.some(h=>h.side===1);
    const o=fromO?sideText(O,ho,c.lo,c.hi):B.slice(c.lo,c.hi),th=fromT?sideText(T,ht,c.lo,c.hi):B.slice(c.lo,c.hi);
    if(!fromT)out.push(...o);
    else if(!fromO)out.push(...th);
    else if(o.join('\n')===th.join('\n'))out.push(...o);
    else{conflict=true;out.push(`<<<<<<< ${labels.ours}`,...o,...(withBase?['||||||| base',...B.slice(c.lo,c.hi)]:[]),'=======',...th,`>>>>>>> ${labels.theirs}`);}
    pos=c.hi;
  }
  out.push(...B.slice(pos));
  return {text:joinLines(out),conflict};
}

// ---- Hashes (não criptográficos: só identificadores estáveis para a demonstração) ----
function fnv(text:string,seed:number){let h=seed>>>0;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619)>>>0;}return h;}
export function hash(text:string,size=40){let out='';for(let i=0;out.length<size;i++)out+=fnv(text,2166136261^Math.imul(i+1,0x9e3779b1)).toString(16).padStart(8,'0');return out.slice(0,size);}
export const shortHash=(text:string)=>hash(text,7);
