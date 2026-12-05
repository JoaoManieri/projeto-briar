import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {GitError} from '../server/git.mjs';
import {GitInstaller} from '../server/setup.mjs';
import {DeviceLogin} from '../server/github.mjs';
import {createApp} from '../server/index.mjs';
const exec=promisify(execFile);
// Config global isolado: o ~/.gitconfig de quem roda os testes nunca é tocado.
const home=await mkdtemp(path.join(os.tmpdir(),'briar-i18n-home-'));
Object.assign(process.env,{GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.autocrlf',GIT_CONFIG_VALUE_0:'false',GIT_CONFIG_GLOBAL:path.join(home,'gitconfig'),GIT_CONFIG_NOSYSTEM:'1'});
const git=async(p,...args)=>(await exec('git',['-C',p,...args],{encoding:'utf8'})).stdout.trim();
async function fixture(){const root=await mkdtemp(path.join(os.tmpdir(),'briar-i18n-repo-'));await git(root,'init','-b','main');await git(root,'config','user.name','T');await git(root,'config','user.email','t@example.invalid');await writeFile(path.join(root,'a.txt'),'a\n');await git(root,'add','.');await git(root,'commit','-m','a');return root;}

// O servidor responde no idioma do cabeçalho X-Briar-Lang: erros, mensagens das ações (com variáveis),
// avisos no lugar do diff e o erro de abertura das abas salvas. Sem cabeçalho (ou pt), nada muda.
test('API no idioma da interface: erros, mensagens das ações e avisos do diff',async()=>{
 const root=await fixture();const port=14339;
 const app=await createApp({port,persist:false,repoPath:root,oauth:{clientId:''}});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
 const base=`http://127.0.0.1:${port}`;
 const call=async(route,body,lang,extra={})=>{const r=await fetch(base+'/api/'+route,{method:body===undefined?'GET':'POST',headers:{'X-Pindorama-Client':'local','Origin':base,'Content-Type':'application/json',...(lang?{'X-Briar-Lang':lang}:{}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json()};};
 try{
  // Erro de texto fixo, nos três idiomas.
  let r=await call('git-config/set',{scope:'global',key:'semponto',value:'x'},'en');
  assert.equal(r.status,400);assert.equal(r.data.error,'Invalid setting name. Use the section.name format, like pull.rebase.');
  r=await call('git-config/set',{scope:'global',key:'semponto',value:'x'},'es');
  assert.equal(r.data.error,'Nombre de configuración no válido. Usa el formato sección.nombre, como pull.rebase.');
  r=await call('git-config/set',{scope:'global',key:'semponto',value:'x'});
  assert.equal(r.data.error,'Nome de configuração inválido. Use o formato seção.nome, como pull.rebase.');
  // Erro com variável: o modelo é traduzido e o nome da branch entra como está.
  r=await call('branch',{name:'main'},'en');
  assert.equal(r.status,400);assert.equal(r.data.error,'The branch main already exists.');
  // Recusa antes das rotas (cabeçalho do cliente local ausente).
  r=await call('workspace',undefined,'es',{'X-Pindorama-Client':'outro'});
  assert.equal(r.status,403);assert.equal(r.data.error,'Usa la interfaz local de GitBriar.');
  // Mensagem de ação com variáveis.
  await call('branch',{name:'feature',checkout:false},'en');
  r=await call('switch',{branch:'feature'},'en');
  assert.equal(r.status,200);assert.equal(r.data.output.message,'Now on feature.');
  assert.equal(r.data.output.branch,'feature');assert.equal(r.data.output.template,undefined);
  r=await call('switch',{branch:'feature'},'es');assert.equal(r.data.output.message,'Ya estás en feature.');
  r=await call('switch',{branch:'main'});assert.equal(r.data.output.message,'Agora em main.');
  // Aviso no lugar do diff (arquivo novo) e saída do Git sem tradução.
  await writeFile(path.join(root,'novo.txt'),'oi\n');
  r=await call('diff',{path:'novo.txt'},'en');assert.equal(r.data.diff,'New file: novo.txt\n\noi\n');
  await writeFile(path.join(root,'a.txt'),'b\n');
  r=await call('diff',{path:'a.txt'},'en');assert.match(r.data.diff,/^diff --git/);assert.match(r.data.diff,/\+b/);
 }finally{await new Promise(r=>app.server.close(r));}
});

test('aba salva que não abre: o erro sai no idioma de cada pedido',async()=>{
 const missing=path.join(os.tmpdir(),'briar-i18n-nao-existe-'+Date.now());const port=14341;
 const app=await createApp({port,persist:false,repoPath:missing,oauth:{clientId:''}});await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
 const get=async lang=>(await fetch(`http://127.0.0.1:${port}/api/workspace`,{headers:{'X-Pindorama-Client':'local','X-Briar-Lang':lang}})).json();
 try{
  assert.equal((await get('en')).initialError,`${missing}: The folder doesn't exist or can't be read.`);
  assert.equal((await get('pt')).initialError,`${missing}: A pasta não existe ou não pode ser lida.`);
 }finally{await new Promise(r=>app.server.close(r));}
});

test('fases e erros guardados em português saem traduzidos na hora de mostrar',()=>{
 const installer=new GitInstaller();
 installer.state={running:false,phase:'Git {version} instalado.',vars:{version:'2.47.1'},percent:100,error:new GitError('A instalação falhou. Tente pelo terminal: {command}',400,{command:'sudo apt install git'}),done:true};
 assert.deepEqual(installer.view('es'),{running:false,phase:'Git 2.47.1 instalado.',percent:100,error:'La instalación falló. Intenta desde la terminal: sudo apt install git',done:true});
 assert.equal(installer.view('en').phase,'Git 2.47.1 installed.');
 assert.equal(installer.view().error,'A instalação falhou. Tente pelo terminal: sudo apt install git');
 const login=new DeviceLogin(()=>{},{clientId:'cid'});
 login.flow={state:'error',code:'ABCD-1234',url:'https://github.com/login/device',expiresAt:0,error:new GitError('O GitHub recusou o login: {reason}',400,{reason:'bad_verification_code'})};
 // o motivo vem do GitHub e entra como veio; só a frase em volta é traduzida
 assert.equal(login.view('en').error,'GitHub refused the sign-in: bad_verification_code');
 assert.equal(login.view().error,'O GitHub recusou o login: bad_verification_code');
});
