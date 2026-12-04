// Configurações do Git para a tela de configurações: listar, gravar e apagar chaves do arquivo global
// (~/.gitconfig) ou do repositório (.git/config), e o nome/e-mail dos commits em cada um.
// Tudo passa pelo próprio `git config`, sem editar os arquivos à mão.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import {GitError} from './git.mjs';
import {checkIdentity} from './setup.mjs';
import {msg} from './i18n.mjs';
const exec=promisify(execFile);

// Chave como o Git aceita: seção[.subseção].variável. A subseção (nome de remoto, de branch, URL) pode
// ter quase tudo; seção e variável, só letras, números e hífen.
const KEY=/^[A-Za-z0-9][A-Za-z0-9-]*(\.[^\0\r\n]+)?\.[A-Za-z][A-Za-z0-9-]*$/;
export const validKey=k=>typeof k==='string'&&k.length<=300&&KEY.test(k);

// run(args, allow): roda `git config --global|--local …` e devolve a saída; allow = códigos de saída aceitos.
function runner(scope,repo){
 if(scope==='local'){
  if(!repo)throw new GitError('Abra um repositório para mexer nas configurações dele.');
  return (args,allow=[0])=>repo.git(['config','--local',...args],{allow});
 }
 if(scope!=='global')throw new GitError('Escopo de configuração inválido.');
 return async(args,allow=[0])=>{
  try{return (await exec('git',['config','--global',...args],{encoding:'utf8',timeout:15000,windowsHide:true,cwd:os.tmpdir()})).stdout;}
  catch(e){if(allow.includes(e.code))return e.stdout||'';throw new GitError(String(e.stderr||e.message||msg('O Git falhou.')).trim().slice(0,2000));}
 };
}

// Entradas na ordem do arquivo. multi: a chave aparece mais de uma vez (ex.: credential.helper),
// e aí não dá para trocar o valor com um só `git config chave valor`.
export async function listConfig(scope,repo){
 const raw=await runner(scope,repo)(['--list','-z'],[0,128]); // 128: o arquivo ainda não existe
 const entries=[];
 for(const item of raw.split('\0')){if(!item)continue;const i=item.indexOf('\n');entries.push(i<0?{key:item,value:''}:{key:item.slice(0,i),value:item.slice(i+1)});}
 const count=new Map();for(const e of entries)count.set(e.key,(count.get(e.key)||0)+1);
 return entries.map(e=>({...e,multi:count.get(e.key)>1}));
}

export async function setConfig(scope,repo,key,value){
 if(!validKey(key))throw new GitError('Nome de configuração inválido. Use o formato seção.nome, como pull.rebase.');
 if(typeof value!=='string'||value.length>4000||value.includes('\0'))throw new GitError('Valor inválido.');
 if((await listConfig(scope,repo)).some(e=>e.key===key.toLowerCase()&&e.multi))throw new GitError('{key} tem vários valores. Apague a chave e crie de novo, ou edite o arquivo de configuração.',400,{key});
 await runner(scope,repo)(['--',key,value]);
 return listConfig(scope,repo);
}

// Apaga todos os valores da chave; chave que não existe não é erro (código 5).
export async function unsetConfig(scope,repo,key){
 if(!validKey(key))throw new GitError('Nome de configuração inválido.');
 await runner(scope,repo)(['--unset-all','--',key],[0,5]);
 return listConfig(scope,repo);
}

// Nome e e-mail num escopo. clear (só no repositório): volta a valer o global.
export async function setScopedIdentity(scope,repo,{name,email,clear}={}){
 const run=runner(scope,repo);
 if(clear){
  if(scope!=='local')throw new GitError('O nome e o e-mail globais não podem ficar vazios.');
  await run(['--unset-all','--','user.name'],[0,5]);await run(['--unset-all','--','user.email'],[0,5]);
 }else{
  const id=checkIdentity({name,email});
  await run(['--','user.name',id.name]);await run(['--','user.email',id.email]);
 }
 return listConfig(scope,repo);
}
