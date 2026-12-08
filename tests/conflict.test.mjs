import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import {GitRepository} from '../server/git.mjs';
import {conflictView,writeConflict,suggestResolution,parseResolution,resolutionPrompt,mergeTools,runMergeTool,openInEditor} from '../server/conflict.mjs';
const exec=promisify(execFile);
Object.assign(process.env,{GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.autocrlf',GIT_CONFIG_VALUE_0:'false'});
const git=async(p,...args)=>(await exec('git',['-C',p,...args],{encoding:'utf8'})).stdout.trim();

// src/conflict-merge.ts é TypeScript: transpila e importa (o msg() de i18n vira identidade).
const source=(await readFile(new URL('../src/conflict-merge.ts',import.meta.url),'utf8')).replace("import {msg} from './i18n';",'const msg=(s:string)=>s;');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const M=await import('data:text/javascript,'+encodeURIComponent(outputText));

// Merge com conflito em app.js: base → main muda o timeout, feature renomeia a variável.
async function conflicted(){
 const parent=await mkdtemp(path.join(os.tmpdir(),'briar-conflict-')),root=path.join(parent,'work');await mkdir(root);
 await git(root,'init','-b','main');await git(root,'config','user.name','T');await git(root,'config','user.email','t@example.invalid');
 await writeFile(path.join(root,'app.js'),'a\nconst timeout = 1000;\nz\n');await git(root,'add','.');await git(root,'commit','-m','base');
 await git(root,'checkout','-b','feature');await writeFile(path.join(root,'app.js'),'a\nconst timeoutMs = 1000;\nz\n');await git(root,'commit','-am','rename');
 await git(root,'checkout','main');await writeFile(path.join(root,'app.js'),'a\nconst timeout = 3000;\nz\n');await git(root,'commit','-am','value');
 await exec('git',['-C',root,'merge','feature']).catch(()=>{});
 return {root,repo:await GitRepository.open(root)};
}

test('conflictView: arquivo do disco, diff3 com a base e IA/ferramentas',async()=>{
 const {root,repo}=await conflicted();
 const v=await conflictView(repo,'app.js',{ai:{ready:async()=>false}});
 assert.match(v.text,/^<<<<<<< HEAD$/m);
 assert.match(v.diff3,/^\|{7} base$/m);
 assert.equal(v.ai,false);assert.equal(v.deleted,null);assert.ok(Array.isArray(v.tools.available));
 // A tela usa o diff3 porque dá o mesmo arquivo com "tudo meu" e "tudo recebido".
 const r=M.readConflict(v.text,v.diff3);
 assert.equal(r.withBase,true);
 assert.deepEqual(r.segments.find(s=>s.type==='conflict').hunk,{ours:['const timeout = 3000;'],theirs:['const timeoutMs = 1000;'],base:['const timeout = 1000;']});
 // Arquivo mexido à mão depois do merge: fica a leitura do disco, sem base.
 const edited=v.text.replace('const timeout = 3000;','const timeout = 4000;');
 assert.equal(M.readConflict(edited,v.diff3).withBase,false);
 await assert.rejects(()=>conflictView(repo,'nao-existe.js'),/não está mais em conflito/);
 // Gravar o progresso mantém o conflito (marcadores permitidos) e não prepara o arquivo.
 await writeConflict(repo,{path:'app.js',content:'parcial\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> feature\n'});
 assert.equal(await readFile(path.join(root,'app.js'),'utf8'),'parcial\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> feature\n');
 assert.equal((await repo.files()).find(f=>f.path==='app.js').conflicted,true);
 await repo.resolve({path:'app.js',side:'content',content:'a\nconst timeoutMs = 3000;\nz\n'});
 assert.equal((await repo.files()).find(f=>f.path==='app.js')?.conflicted??false,false);
});

test('IA local: sugestão validada, sem marcadores, e aviso quando não há modelo',async()=>{
 const seen=[];
 const ai=answer=>({ready:async()=>true,settings:{context:4096,maxTokens:320,timeoutSeconds:30},open:async()=>({model:{name:'Fake'},chat:async o=>{seen.push(o);return {text:typeof answer==='function'?answer():answer};},release(){}})});
 const input={path:'src/app.js',ours:['const timeout = 3000;'],theirs:['const timeoutMs = 1000;'],base:['const timeout = 1000;'],before:['a'],after:['z']};
 const r=await suggestResolution(ai(JSON.stringify({resolution:'const timeoutMs = 3000;\n',explanation:'Nome da recebida, valor da sua.',confidence:'high'})),input,{lang:'pt'});
 assert.deepEqual(r.lines,['const timeoutMs = 3000;']);assert.equal(r.confidence,'high');assert.equal(r.model,'Fake');
 // O conteúdo do repositório vai dentro do bloco de dados, com o schema de saída.
 const user=seen[0].messages[1].content;
 assert.match(user,/<data-[0-9a-f]+>[\s\S]*const timeoutMs = 1000;[\s\S]*<\/data-[0-9a-f]+>/);assert.ok(seen[0].schema);
 await assert.rejects(()=>suggestResolution(ai(JSON.stringify({resolution:'<<<<<<< x\na\n=======\nb\n>>>>>>> y',explanation:'',confidence:'low'})),input),/marcadores/);
 await assert.rejects(()=>suggestResolution(ai('não é json'),input),/resposta válida/);
 await assert.rejects(()=>suggestResolution({ready:async()=>false,settings:{}},input),e=>e.details?.code==='ai-missing');
 await assert.rejects(()=>suggestResolution(ai('{}'),{...input,ours:'texto'}),/inválido/);
 // Resposta em bloco de código e trecho vazio (o trecho sai do arquivo).
 assert.deepEqual(parseResolution('{"resolution":"```js\\nx()\\n```","explanation":"e","confidence":"medium"}').lines,['x()']);
 assert.deepEqual(parseResolution('{"resolution":"","explanation":"e","confidence":"medium"}').lines,[]);
 assert.equal(resolutionPrompt({file:'a.js',base:null,ours:['x'.repeat(5000)],theirs:['y'],lang:'en'},1000),null);
});

test('ferramentas externas: mergetool configurado e editor do sistema',async()=>{
 const {root,repo}=await conflicted();
 await git(root,'config','merge.tool','briarfake');
 await git(root,'config','mergetool.briarfake.cmd','cp "$REMOTE" "$MERGED"');
 await git(root,'config','mergetool.briarfake.trustExitCode','true');
 const tools=await mergeTools(repo);
 assert.equal(tools.configured,'briarfake');assert.ok(tools.available.includes('briarfake'));
 await assert.rejects(()=>runMergeTool(repo,{path:'app.js',tool:'nao-existe'}),/Nenhuma ferramenta/);
 let opened=null;
 await openInEditor(repo,{path:'app.js'},async p=>{opened=p;});
 assert.equal(path.basename(opened),'app.js');
 await assert.rejects(()=>openInEditor(repo,{path:'app.js'},async()=>{throw new Error('x');}),/editor do sistema/);
 const r=await runMergeTool(repo,{path:'app.js',tool:'briarfake'});
 assert.deepEqual(r,{tool:'briarfake',resolved:true,markers:false});
 assert.equal(await readFile(path.join(root,'app.js'),'utf8'),'a\nconst timeoutMs = 1000;\nz\n');
});

test('montagem por palavra e por linha, sugestões e arquivo final',()=>{
 const w=M.pieces(['const timeout = 3000; // ms'],['const timeoutMs = 5000;'],'word');
 assert.deepEqual(w.filter(p=>p.kind==='choice').map(p=>[p.ours,p.theirs]),[['timeout','timeoutMs'],['3000','5000'],[' // ms','']]);
 const choices=w.filter(p=>p.kind==='choice');
 assert.equal(M.compose(w,'word',choices.map(p=>M.emptyState(p,'word'))),null);
 const st=[M.fillState(choices[0],'word','theirs'),M.fillState(choices[1],'word','ours'),M.fillState(choices[2],'word','ours')];
 assert.deepEqual(M.compose(w,'word',st),['const timeoutMs = 3000; // ms']);
 // Por linha: escolhe linhas soltas dos dois lados, e a ordem pode inverter.
 const l=M.pieces(['import a','import b'],['import a','import c','import d'],'line');
 const s={ours:[true],theirs:[false,true],first:'ours',set:true};
 assert.deepEqual(M.compose(l,'line',[s]),['import a','import b','import d']);
 assert.deepEqual(M.compose(l,'line',[{...s,first:'theirs'}]),['import a','import d','import b']);
 assert.deepEqual(M.compose(M.pieces(['x'],['y'],'line'),'line',[{ours:[false],theirs:[false],first:'ours',set:true}]),[]);
 // Começo e fim iguais saem do conflito.
 const segs=M.parseConflict('<<<<<<< HEAD\nsame\nmine\nend\n=======\nsame\ntheirs\nend\n>>>>>>> b\n');
 assert.deepEqual(segs.map(x=>x.type),['text','conflict','text']);
 assert.deepEqual(segs[1].hunk,{ours:['mine'],theirs:['theirs'],base:null});
 // Sugestões: só um lado mudou, espaços, um lado contém o outro, os dois só acrescentaram.
 assert.deepEqual(M.suggest({ours:['a'],theirs:['b'],base:['a']}),{how:'theirs',reason:'Só a versão recebida mudou este trecho.',safe:true});
 assert.equal(M.suggest({ours:['  a'],theirs:['a',''],base:null}).how,'ours');
 // Espaço no meio da linha (pode ser dentro de aspas): sugere, mas não é seguro.
 assert.deepEqual(M.suggest({ours:['x = a + b'],theirs:['x = a  + b'],base:null}),{how:'ours',reason:'Os dois lados só diferem em espaços ou linhas em branco.',safe:false});
 assert.deepEqual(M.suggest({ours:['x','y'],theirs:['y'],base:null}),{how:'ours',reason:'A sua versão já contém tudo o que a recebida tem aqui.',safe:true});
 // Recebida apagou uma linha da base que a sua manteve: a sugestão não é segura.
 assert.equal(M.suggest({ours:['a','b','c'],theirs:['a','c'],base:['a','b']}).safe,false);
 assert.deepEqual(M.suggest({ours:['a'],theirs:['b'],base:[]}),{how:'both',reason:'Os dois lados só acrescentaram linhas neste ponto.',safe:false});
 assert.equal(M.suggest({ours:['a'],theirs:['b'],base:['c']}),null);
 // Arquivo final: resolvidos aplicados, pendentes voltam com marcadores.
 const file=M.parseConflict('x\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> f\ny\n<<<<<<< HEAD\nc\n=======\nd\n>>>>>>> f\n');
 assert.equal(M.buildFile(file,[['a','b'],undefined],{ours:'main',theirs:'f'}),'x\na\nb\ny\n<<<<<<< main\nc\n=======\nd\n>>>>>>> f\n');
 assert.equal(M.hasMarkers(M.buildFile(file,[['a'],['d']],{ours:'m',theirs:'f'})),false);
});
