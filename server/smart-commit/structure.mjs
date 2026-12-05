// Smart Commit · análise estrutural leve, por linguagem, sem parser nativo.
// Reconhece declarações (funções, métodos, classes), imports e comentários linha a linha com expressões
// regulares por linguagem e acha o símbolo que envolve um trecho alterado olhando para cima no arquivo.
// É heurístico: serve para aproximar hunks e explicar agrupamentos, nunca como prova de dependência
// semântica. O formato de saída (Symbol, LineInfo) é o mesmo que um extrator Tree-sitter devolveria, para
// trocar a implementação no futuro sem mexer no classificador nem no planner.

const EXT=new Map(Object.entries({
 js:'javascript',jsx:'javascript',mjs:'javascript',cjs:'javascript',
 ts:'typescript',tsx:'typescript',mts:'typescript',cts:'typescript',
 py:'python',pyi:'python',
 c:'c',h:'c',
 cc:'cpp',cpp:'cpp',cxx:'cpp','c++':'cpp',hh:'cpp',hpp:'cpp',hxx:'cpp',inl:'cpp',ipp:'cpp',
 cs:'csharp',
 gd:'gdscript',
 java:'java',kt:'kotlin',kts:'kotlin',go:'go',rs:'rust',rb:'ruby',php:'php',swift:'swift',
}));
// Linguagens com suporte estrutural completo (declarações, imports, comentários). As outras usam o
// fallback textual: diff, comentários de estilo C e palavras-chave genéricas.
export const STRUCTURED=new Set(['javascript','typescript','python','c','cpp','csharp','gdscript']);
export function languageOf(file){
 const base=file.split('/').pop().toLowerCase();
 const dot=base.lastIndexOf('.');
 if(dot<=0)return null;
 return EXT.get(base.slice(dot+1))||null;
}

const CONTROL=new Set(['if','for','while','switch','catch','return','else','do','try','with','elif','except','match','foreach','using','lock','sizeof','typeof','new','delete','throw','case','await','yield','function','constructor_']);
const ID='[A-Za-z_$][\\w$]*';
// Cada padrão devolve {name, kind} ou null. A ordem importa: o primeiro que casa vence.
const DECL={
 javascript:[
  [new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s*\\*?\\s*(${ID})\\s*\\(`),'function'],
  [new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:abstract\\s+)?class\\s+(${ID})`),'class'],
  [new RegExp(`^(?:export\\s+)?(?:const|let|var)\\s+(${ID})\\s*(?::[^=]+)?=\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*(?::[^=]+)?=>|${ID}\\s*=>)`),'function'],
  [new RegExp(`^(?:export\\s+)?(?:declare\\s+)?(?:interface|type|enum)\\s+(${ID})`),'type'],
  [new RegExp(`^(?:(?:public|private|protected|static|async|override|readonly|get|set|abstract)\\s+)*(${ID})\\s*(?:<[^>]*>)?\\s*\\([^;]*\\)\\s*(?::\\s*[^={;]+)?\\s*\\{\\s*$`),'method'],
 ],
 python:[
  [/^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/,'function'],
  [/^class\s+([A-Za-z_]\w*)/,'class'],
 ],
 gdscript:[
  [/^(?:static\s+)?func\s+([A-Za-z_]\w*)\s*\(/,'function'],
  [/^class_name\s+([A-Za-z_]\w*)/,'class'],
  [/^class\s+([A-Za-z_]\w*)/,'class'],
  [/^signal\s+([A-Za-z_]\w*)/,'signal'],
 ],
 c:[
  [/^(?:typedef\s+)?(?:struct|union|enum)\s+([A-Za-z_]\w*)\s*\{?\s*$/,'type'],
  [/^(?:(?:static|inline|extern|const|unsigned|signed|volatile|struct)\s+)*[A-Za-z_][\w\s\*]*?[\s\*]([A-Za-z_]\w*)\s*\([^;]*\)\s*\{?\s*$/,'function'],
 ],
 cpp:[
  [/^(?:template\s*<[^>]*>\s*)?(?:class|struct|union)\s+(?:[A-Z_]+\s+)?([A-Za-z_]\w*)(?:\s*final)?\s*(?::[^{]*)?\{?\s*$/,'class'],
  [/^namespace\s+([A-Za-z_][\w:]*)/,'namespace'],
  [/^enum(?:\s+class)?\s+([A-Za-z_]\w*)/,'type'],
  [/^(?:template\s*<[^>]*>\s*)?(?:(?:static|inline|virtual|explicit|constexpr|extern|friend|const|unsigned|signed)\s+)*(?:[A-Za-z_][\w:<>,\s\*&]*?[\s\*&])?((?:[A-Za-z_]\w*::)*~?[A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const)?\s*(?:noexcept)?\s*(?:override|final)?\s*(?::[^;{]*)?\{?\s*$/,'function'],
 ],
 csharp:[
  [/^(?:(?:public|private|protected|internal|static|sealed|abstract|partial|readonly|unsafe|file)\s+)*(?:class|interface|struct|record|enum)\s+([A-Za-z_]\w*)/,'class'],
  [/^namespace\s+([A-Za-z_][\w.]*)/,'namespace'],
  [/^(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|internal|static|virtual|override|async|sealed|abstract|extern|unsafe|new|partial)\s+)+[\w<>\[\],.?\s]*?\s([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/,'method'],
 ],
};
DECL.typescript=DECL.javascript;
DECL.java=DECL.csharp;DECL.kotlin=[[/^(?:(?:public|private|protected|internal|override|suspend|open|abstract|data|sealed|inline)\s+)*fun\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)\s*\(/,'function'],[/^(?:(?:public|private|internal|open|abstract|data|sealed)\s+)*(?:class|interface|object)\s+([A-Za-z_]\w*)/,'class']];
DECL.go=[[/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/,'function'],[/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/,'type']];
DECL.rust=[[/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/,'function'],[/^(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|impl)\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)/,'type']];
DECL.ruby=[[/^def\s+(?:self\.)?([A-Za-z_]\w*[?!]?)/,'function'],[/^(?:class|module)\s+([A-Z]\w*)/,'class']];
DECL.php=[[/^(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+([A-Za-z_]\w*)\s*\(/,'function'],[/^(?:abstract\s+|final\s+)?(?:class|interface|trait)\s+([A-Za-z_]\w*)/,'class']];
DECL.swift=[[/^(?:(?:public|private|internal|fileprivate|open|static|override|mutating)\s+)*func\s+([A-Za-z_]\w*)/,'function'],[/^(?:(?:public|private|internal|open|final)\s+)*(?:class|struct|enum|protocol|extension)\s+([A-Za-z_]\w*)/,'class']];

const IMPORT={
 javascript:/^\s*(?:import\b|export\s+(?:\*|\{[^}]*\})\s+from\b)|\brequire\(\s*['"]/,
 python:/^\s*(?:import\s+[\w.]+|from\s+[\w.]+\s+import\b)/,
 c:/^\s*#\s*include\b/,
 csharp:/^\s*(?:global\s+)?using\s+(?:static\s+)?[\w.]+(?:\s*=\s*[\w.<>]+)?\s*;/,
 gdscript:/^\s*(?:extends\s+\S|(?:const|var)\s+\w+\s*(?::=|=)\s*preload\(|.*\bpreload\(\s*["'])/,
 java:/^\s*import\s+[\w.*]+\s*;/,kotlin:/^\s*import\s+[\w.*]+/,go:/^\s*(?:import\b|"[\w./-]+"\s*$)/,rust:/^\s*(?:use\s+[\w:{}, *]+;|extern\s+crate\b|mod\s+\w+;)/,
 ruby:/^\s*require(?:_relative)?\s+['"]/,php:/^\s*(?:use\s+[\w\\]+|require(?:_once)?|include(?:_once)?)\b/,swift:/^\s*import\s+\w+/,
};
IMPORT.typescript=IMPORT.javascript;IMPORT.cpp=IMPORT.c;
const HASH_COMMENT=new Set(['python','gdscript','ruby']);
const SLASH_COMMENT=new Set(['javascript','typescript','c','cpp','csharp','java','kotlin','go','rust','php','swift']);

/** Linha de comentário (ou docstring de uma linha) na linguagem. */
export function isComment(line,lang){
 const s=line.trim();
 if(!s)return false;
 if(HASH_COMMENT.has(lang))return s.startsWith('#')||/^("""|''')/.test(s);
 if(SLASH_COMMENT.has(lang)||!lang)return /^(\/\/|\/\*|\*\/|\*(\s|$))/.test(s)||(lang==='php'&&s.startsWith('#'));
 return false;
}
export const isImport=(line,lang)=>!!(lang&&IMPORT[lang]?.test(line));

/** Declaração na linha: {name, kind, signature} ou null. */
export function declarationOf(line,lang){
 const rules=lang&&DECL[lang];if(!rules)return null;
 const s=line.trim();
 if(!s||s.length>400||isComment(s,lang))return null;
 for(const [re,kind] of rules){
  const m=re.exec(s);if(!m)continue;
  const name=m[1];
  if(!name||CONTROL.has(name)||CONTROL.has(name.split('::').pop()))continue;
  return {name,kind,signature:s.replace(/\s+/g,' ').replace(/\s*\{\s*$/,'')};
 }
 return null;
}
const indentOf=line=>{const m=/^[ \t]*/.exec(line)[0];let n=0;for(const c of m)n+=c==='\t'?4:1;return n;};

/**
 * Símbolo que envolve a linha `index` (0-based) de `lines`: a declaração mais próxima acima com recuo
 * menor (Python/GDScript) ou menor ou igual (linguagens com chaves). Olha no máximo 400 linhas para trás.
 */
export function enclosingSymbol(lines,index,lang){
 if(!lang||!DECL[lang]||!lines.length)return null;
 let i=Math.min(index,lines.length-1);
 while(i>=0&&!lines[i].trim())i--;
 if(i<0)return null;
 const target=indentOf(lines[i]);
 const indentBased=lang==='python'||lang==='gdscript';
 const own=declarationOf(lines[i],lang);if(own)return {...own,line:i};
 for(let j=i-1,seen=0;j>=0&&seen<400;j--,seen++){
  const line=lines[j];if(!line.trim())continue;
  const d=declarationOf(line,lang);
  if(!d)continue;
  const ind=indentOf(line);
  if(indentBased?ind<target:ind<=target)return {...d,line:j};
 }
 return null;
}

const KEYWORDS=new Set('this self that true false null none undefined return const let var function class import export from default async await if else for while switch case break continue new delete typeof instanceof void public private protected static readonly interface type enum extends implements super throw catch try finally yield def elif except pass lambda with global nonlocal assert raise func signal extends class_name onready export var include define ifdef ifndef endif pragma struct union namespace using virtual override template typename sizeof auto unsigned signed char short long float double bool string int uint object dynamic event delegate params out ref base lock fixed checked unchecked internal sealed abstract partial value get set where select join let into orderby group equals true then end begin and or not is in of as to'.split(' '));
/** Identificadores relevantes (4+ caracteres, sem palavras-chave) de um conjunto de linhas. */
export function identifiers(lines){
 const out=new Set();
 for(const line of lines){
  const code=line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g,' ');
  for(const m of code.matchAll(/[A-Za-z_$][\w$]{3,}/g)){const w=m[0];if(!KEYWORDS.has(w.toLowerCase()))out.add(w);}
 }
 return out;
}
/** Literais de texto longos (8+ caracteres): ligam código a arquivos de tradução e configuração. */
export function stringLiterals(lines){
 const out=new Set();
 for(const line of lines)for(const m of line.matchAll(/(["'`])((?:\\.|(?!\1).){8,200})\1/g))if(/[A-Za-zÀ-ú]{3}/.test(m[2])&&!/^\s*(https?:|\.{0,2}\/)/.test(m[2]))out.add(m[2]);
 return out;
}
/** Módulos importados por linhas de import (caminho relativo ou nome do pacote). */
export function importTargets(lines,lang){
 const out=new Set();
 for(const line of lines){
  if(!isImport(line,lang))continue;
  for(const m of line.matchAll(/(?:from\s+|require\(\s*|import\s+|preload\(\s*|load\(\s*|#\s*include\s*)["'<]([^"'>]+)["'>]/g))out.add(m[1]);
  const py=/^\s*from\s+([\w.]+)\s+import|^\s*import\s+([\w.]+)/.exec(line);if(py&&(lang==='python'))out.add((py[1]||py[2]).replace(/\./g,'/'));
  const cs=/^\s*using\s+(?:static\s+)?([\w.]+)\s*;/.exec(line);if(cs&&lang==='csharp')out.add(cs[1]);
 }
 return out;
}
