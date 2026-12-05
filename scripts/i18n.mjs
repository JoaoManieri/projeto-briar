// Conferência das traduções (locales/*.json), pela árvore do código (compilador do TypeScript):
//   node scripts/i18n.mjs          textos de t(), tx(), msg() e new GitError() sem inglês ou espanhol,
//                                  com {variáveis} ou <tags> diferentes entre os idiomas, ou traduzidos
//                                  de dois jeitos em arquivos diferentes
//   node scripts/i18n.mjs --scan   textos que parecem português fora dessas funções (o que faltou envolver)
// O teste tests/i18n.test.mjs roda a primeira parte.
import {readFileSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const MARKERS=new Set(['t','tx','msg']);
// Arquivos de código com texto para a pessoa; i18n.ts tem os nomes dos idiomas, que não se traduzem.
export function sourceFiles(){
 const list=[];
 // server/ inclui as subpastas (server/smart-commit, server/smart-commit/ai).
 const walk=(dir,re,deep)=>{for(const e of readdirSync(path.join(root,dir),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
  if(e.isDirectory()){if(deep)walk(path.join(dir,e.name),re,deep);}
  else if(re.test(e.name)&&e.name!=='i18n.ts')list.push(path.join(dir,e.name));
 }};
 for(const [dir,re,deep] of [['src',/\.tsx?$/,false],['server',/\.mjs$/,true],['electron',/\.(mjs|cjs)$/,false]])walk(dir,re,deep);
 return list;
}
export function loadLocales(){
 const dir=path.join(root,'locales'),files={};
 for(const f of readdirSync(dir).filter(f=>f.endsWith('.json')).sort())files[f]=JSON.parse(readFileSync(path.join(dir,f),'utf8'));
 return files;
}
const parse=file=>ts.createSourceFile(file,readFileSync(path.join(root,file),'utf8'),ts.ScriptTarget.Latest,true,file.endsWith('x')?ts.ScriptKind.TSX:file.endsWith('.ts')?ts.ScriptKind.TS:ts.ScriptKind.JS);
const literal=n=>n&&(ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n))?n.text:null;
const calleeName=n=>ts.isIdentifier(n.expression)?n.expression.text:null;
// Primeiro argumento literal de t/tx/msg(...) e de new GitError(...).
function isKeyArg(node){
 const p=node.parent;
 if(!p||p.arguments?.[0]!==node)return false;
 if(ts.isCallExpression(p))return MARKERS.has(calleeName(p));
 if(ts.isNewExpression(p))return calleeName(p)==='GitError';
 return false;
}
export function collectKeys(){
 const keys=new Map(); // texto → [arquivo:linha]
 for(const file of sourceFiles()){
  const sf=parse(file);
  const visit=n=>{const text=literal(n);if(text!==null&&isKeyArg(n)){const at=`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line+1}`;keys.set(text,[...(keys.get(text)||[]),at]);}ts.forEachChild(n,visit);};
  visit(sf);
 }
 return keys;
}
const tokens=s=>[...String(s).matchAll(/\{\w+\}|<\/?[a-z][a-z0-9]*>/g)].map(m=>m[0]).sort().join(' ');
export function check(){
 const files=loadLocales(),dict={},problems=[];
 for(const [f,entries] of Object.entries(files))for(const [k,v] of Object.entries(entries)){
  if(!Array.isArray(v)||v.length!==2||v.some(x=>typeof x!=='string'||!x.trim())){problems.push(`${f}: "${k}" precisa ser ["inglês", "espanhol"]`);continue;}
  if(dict[k]&&(dict[k][0]!==v[0]||dict[k][1]!==v[1]))problems.push(`${f}: "${k}" traduzido de outro jeito em ${dict[k].file}`);
  dict[k]=Object.assign([...v],{file:f});
  const want=tokens(k);
  v.forEach((x,i)=>{if(tokens(x)!==want)problems.push(`${f}: "${k}" → ${['inglês','espanhol'][i]} com variáveis/tags diferentes: ${tokens(x)||'(nenhuma)'} ≠ ${want||'(nenhuma)'}`);});
 }
 const keys=collectKeys();
 for(const [k,where] of keys)if(!dict[k])problems.push(`sem tradução: "${k}" (${where[0]}${where.length>1?` e mais ${where.length-1}`:''})`);
 const unused=Object.keys(dict).filter(k=>!keys.has(k));
 return {problems,unused,keys:keys.size,entries:Object.keys(dict).length};
}
// Parece português: acento/ç, ou palavras comuns com espaço. Ignora o que não aparece para a pessoa.
const PT=/[à-úÀ-ÚçÇ]|\b(não|nao|para|com|uma|um|você|arquivo|arquivos|clique|abrir|fechar|nenhum|nenhuma|ainda|esta|este|essa|esse|aqui|antes|depois|quando|sem|mais|seu|sua|ao|aos|das|dos|pelo|pela|branch atual|faça|use|tente)\b/i;
function skip(n){
 for(let p=n.parent;p;p=p.parent){
  if(ts.isImportDeclaration(p)||ts.isExportDeclaration(p))return true;
  if(ts.isCallExpression(p)&&ts.isPropertyAccessExpression(p.expression)&&ts.isIdentifier(p.expression.expression)&&p.expression.expression.text==='console')return true;
  if(ts.isCallExpression(p)&&MARKERS.has(calleeName(p)))return p.arguments[0]===n||p.arguments[0]===n.parent;
  if(ts.isNewExpression(p)&&calleeName(p)==='GitError')return true;
 }
 return false;
}
export function scan(){
 const out=[];
 for(const file of sourceFiles()){
  const sf=parse(file);
  const report=(n,text)=>{if(text&&/[A-Za-zÀ-ú]{2}/.test(text)&&PT.test(text)&&!skip(n))out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line+1}  ${text.trim().replace(/\s+/g,' ').slice(0,110)}`);};
  const visit=n=>{
   if(ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n)){if(!isKeyArg(n)&&!(ts.isPropertyAssignment(n.parent)&&n.parent.name===n))report(n,n.text);}
   else if(ts.isTemplateExpression(n)){if(!isKeyArg(n))report(n,[n.head.text,...n.templateSpans.map(s=>s.literal.text)].join(' … '));}
   else if(n.kind===ts.SyntaxKind.JsxText)report(n,n.text);
   ts.forEachChild(n,visit);
  };
  visit(sf);
 }
 return out;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.includes('--scan')){const s=scan();console.log(s.join('\n')||'Nada em português fora de t()/tx()/msg().');console.log(`\n${s.length} trecho(s).`);process.exitCode=s.length?1:0;}
 else{const r=check();console.log(r.problems.join('\n')||'Traduções completas.');console.log(`\n${r.keys} textos no código, ${r.entries} no dicionário${r.unused.length?`, ${r.unused.length} sem uso: ${r.unused.slice(0,8).map(k=>JSON.stringify(k)).join(', ')}${r.unused.length>8?'…':''}`:''}.`);process.exitCode=r.problems.length?1:0;}
}
