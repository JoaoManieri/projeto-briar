// Smart Commit · mensagens determinísticas (sem IA), em inglês, português ou espanhol, no estilo
// Conventional Commits ou convencional, com o tempo verbal e a capitalização mais usados no repositório.
const VERBS={
 en:{imperative:{add:'add',update:'update',fix:'fix',refactor:'refactor',remove:'remove',improve:'improve',format:'format',rename:'rename',bump:'bump',revert:'revert'},
     past:{add:'added',update:'updated',fix:'fixed',refactor:'refactored',remove:'removed',improve:'improved',format:'formatted',rename:'renamed',bump:'bumped',revert:'reverted'}},
 pt:{imperative:{add:'adiciona',update:'atualiza',fix:'corrige',refactor:'refatora',remove:'remove',improve:'melhora',format:'formata',rename:'renomeia',bump:'atualiza',revert:'reverte'},
     infinitive:{add:'adicionar',update:'atualizar',fix:'corrigir',refactor:'refatorar',remove:'remover',improve:'melhorar',format:'formatar',rename:'renomear',bump:'atualizar',revert:'reverter'},
     past:{add:'adicionado',update:'atualizado',fix:'corrigido',refactor:'refatorado',remove:'removido',improve:'melhorado',format:'formatado',rename:'renomeado',bump:'atualizado',revert:'revertido'}},
 es:{imperative:{add:'añade',update:'actualiza',fix:'corrige',refactor:'refactoriza',remove:'elimina',improve:'mejora',format:'formatea',rename:'renombra',bump:'actualiza',revert:'revierte'},
     infinitive:{add:'añadir',update:'actualizar',fix:'corregir',refactor:'refactorizar',remove:'eliminar',improve:'mejorar',format:'formatear',rename:'renombrar',bump:'actualizar',revert:'revertir'},
     past:{add:'añadido',update:'actualizado',fix:'corregido',refactor:'refactorizado',remove:'eliminado',improve:'mejorado',format:'formateado',rename:'renombrado',bump:'actualizado',revert:'revertido'}},
};
const PHRASES={
 en:{perf:'{improve} {x} performance',testsAdd:'{add} tests for {x}',testsUpdate:'{update} {x} tests',deps:'{update} dependencies',dep:'{bump} {dep} to {ver}',build:'{update} build configuration',ci:'{update} {x} workflow',rename:'{rename} {from} to {to}',revert:'{revert} "{subject}"',and:'and',body:'Changes:'},
 pt:{perf:'{improve} o desempenho de {x}',testsAdd:'{add} testes de {x}',testsUpdate:'{update} testes de {x}',deps:'{update} dependências',dep:'{bump} {dep} para {ver}',build:'{update} configuração de build',ci:'{update} workflow {x}',rename:'{rename} {from} para {to}',revert:'{revert} "{subject}"',and:'e',body:'Alterações:'},
 es:{perf:'{improve} el rendimiento de {x}',testsAdd:'{add} pruebas de {x}',testsUpdate:'{update} pruebas de {x}',deps:'{update} dependencias',dep:'{bump} {dep} a {ver}',build:'{update} configuración de build',ci:'{update} workflow {x}',rename:'{rename} {from} a {to}',revert:'{revert} "{subject}"',and:'y',body:'Cambios:'},
};
const fill=(s,v)=>s.replace(/\{(\w+)\}/g,(m,k)=>k in v?String(v[k]):m);
const base=p=>p.split('/').pop();
const stem=p=>base(p).replace(/\.(test|spec)(?=\.)/,'').replace(/^test_/,'').replace(/_test(?=\.)/,'').replace(/\.[^.]+$/,'');

/** Assunto de um commit no idioma/estilo pedidos. ctx = {type, scope, units, revert?}. */
export function subjectFor({type,scope,units,revert},{lang='en',style='conventional',tense='imperative',capitalize=false}={}){
 const L=VERBS[lang]?lang:'en';
 const verbs=VERBS[L][tense]||VERBS[L].imperative;
 const P=PHRASES[L],V={...verbs};
 const x=objectOf(units,scope,P.and);
 let text;
 const dep=depBump(units);
 const renamed=units.length===1&&units[0].status==='renamed'?units[0]:null;
 if(type==='revert'&&revert)text=fill(P.revert,{...V,subject:revert});
 else if(renamed&&type==='refactor')text=fill(P.rename,{...V,from:base(renamed.oldPath),to:base(renamed.path)});
 else if(type==='build'&&dep)text=fill(P.dep,{...V,...dep});
 else if(type==='build'&&units.some(u=>u.class.signals.includes('deps-changed')||u.class.signals.includes('lockfile')))text=fill(P.deps,V);
 else if(type==='build'&&!units.some(u=>u.class.kind==='build'||u.class.kind==='lock'))text=`${V.update} ${x}`;
 else if(type==='build')text=fill(P.build,V);
 else if(type==='ci')text=fill(P.ci,{...V,x:stem(units.find(u=>u.class.kind==='ci')?.path||x)});
 else if(type==='perf')text=fill(P.perf,{...V,x});
 else if(type==='test')text=fill(units.some(u=>u.status==='added'||u.declared.length)?P.testsAdd:P.testsUpdate,{...V,x:testObject(units,scope,P.and)});
 else if(type==='style')text=`${V.format} ${x}`;
 else if(type==='fix')text=`${V.fix} ${x}`;
 else if(type==='refactor')text=units.every(u=>u.status==='deleted')?`${V.remove} ${x}`:`${V.refactor} ${x}`;
 else if(type==='feat')text=units.some(u=>u.declared.length||u.status==='added')?`${V.add} ${x}`:`${V.update} ${x}`;
 else if(type==='docs')text=units.every(u=>u.status==='added')?`${V.add} ${x}`:`${V.update} ${x}`;
 else text=units.every(u=>u.status==='deleted')?`${V.remove} ${x}`:units.every(u=>u.status==='added')?`${V.add} ${x}`:`${V.update} ${x}`;
 return formatSubject(type,scope,text,{style,capitalize});
}
export function formatSubject(type,scope,text,{style='conventional',capitalize=false}={}){
 const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
 let body=text.trim().replace(/\s+/g,' ').replace(/\.$/,'');
 if(style!=='conventional'||capitalize)body=cap(body);
 const prefix=style==='conventional'?`${type}${scope?`(${scope})`:''}: `:'';
 const max=72-prefix.length;
 if(body.length>max)body=body.slice(0,max-1).replace(/\s+\S*$/,'')+'…';
 return prefix+body;
}
/** Corpo opcional: lista curta de arquivos e símbolos. */
export function bodyFor(units,{lang='en'}={}){
 const P=PHRASES[VERBS[lang]?lang:'en'];
 const byFile=new Map();
 for(const u of units){const e=byFile.get(u.path)||{path:u.status==='renamed'?`${u.oldPath} → ${u.path}`:u.path,symbols:new Set()};for(const s of [...u.declared,...(u.symbol?[u.symbol.name]:[])])e.symbols.add(s);byFile.set(u.path,e);}
 if(byFile.size<2)return '';
 const lines=[...byFile.values()].slice(0,8).map(e=>`- ${e.path}${e.symbols.size?` (${[...e.symbols].slice(0,3).join(', ')})`:''}`);
 if(byFile.size>8)lines.push(`- … +${byFile.size-8}`);
 return `${P.body}\n${lines.join('\n')}`;
}

function objectOf(units,scope,and){
 const declared=[...new Set(units.flatMap(u=>u.declared))];
 if(declared.length===1)return declared[0];
 if(declared.length===2)return `${declared[0]} ${and} ${declared[1]}`;
 const weight=new Map();
 for(const u of units){const k=u.symbol?.name;if(k)weight.set(k,(weight.get(k)||0)+u.additions+u.deletions);}
 const top=[...weight.entries()].sort((a,b)=>b[1]-a[1]);
 const files=[...new Set(units.map(u=>u.path))];
 if(top.length===1||(top.length&&top[0][1]>=(top[1]?.[1]||0)*3&&files.length===1))return top[0][0];
 if(files.length===1){const f=files[0];return /^(README|CHANGELOG|LICENSE)/i.test(base(f))?base(f):stem(f);}
 if(files.length===2&&stem(files[0])!==stem(files[1]))return `${stem(files[0])} ${and} ${stem(files[1])}`;
 if(files.length>=2&&new Set(files.map(stem)).size===1)return stem(files[0]);
 return scope||commonDir(files)||stem(files[0]);
}
function testObject(units,scope,and){
 const stems=[...new Set(units.map(u=>stem(u.path)))];
 if(stems.length===1)return stems[0];
 if(stems.length===2)return `${stems[0]} ${and} ${stems[1]}`;
 return scope||commonDir(units.map(u=>u.path))||stems[0];
}
function commonDir(files){
 const parts=files.map(f=>f.split('/').slice(0,-1));
 let i=0;while(parts.every(p=>p[i]&&p[i]===parts[0][i]))i++;
 const dir=parts[0].slice(0,i);
 return dir.filter(s=>!GENERIC_DIRS.has(s.toLowerCase())).pop()||null;
}
// Pastas que não dizem nada como escopo.
export const GENERIC_DIRS=new Set(['src','source','lib','libs','app','apps','pkg','packages','internal','cmd','main','java','kotlin','scripts','include','inc','code','modules','components','core','common','shared','utils','util','public','assets','res','resources','test','tests','spec','__tests__','docs','doc']);
/** Troca de versão de uma dependência só (package.json, requirements, Cargo.toml…). */
export function depBump(units){
 const found=[];
 for(const u of units){
  if(!/(package\.json|requirements[^/]*\.txt|Cargo\.toml|pyproject\.toml|go\.mod|composer\.json)$/.test(u.path))continue;
  const parse=l=>/^\s*"?([@\w./-]+)"?\s*(?:[:=]=?|\s)\s*"?([~^<>=]*\s*[\w.\-+]+)"?,?\s*$/.exec(l);
  const old=new Map(u.removed.map(parse).filter(Boolean).map(m=>[m[1],m[2]]));
  for(const m of u.added.map(parse).filter(Boolean))if(old.has(m[1])&&old.get(m[1])!==m[2]&&m[1]!=='version')found.push({dep:m[1],ver:m[2].replace(/^[~^=\s]+/,'')});
 }
 return found.length===1?found[0]:null;
}
