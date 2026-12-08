import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import {lstat,realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import {GitError} from './git.mjs';

const exec=promisify(execFile);
const missing=error=>error.code==='ENOENT'||error.code==='ENOTDIR';

function relativeFile(name){
  const parts=typeof name==='string'?name.split('/'):[];
  if(!parts.length||name.length>8192||name.includes('\0')||
     parts.some(part=>!part||part==='.'||part==='..'||
       (process.platform==='win32'&&(/[\\:]/.test(part)||/[. ]$/.test(part))))){
    throw new GitError('Caminho de arquivo inválido.');
  }
  return parts;
}

async function existingFolder(root,requested){
  for(let folder=requested;;folder=path.dirname(folder)){
    try{
      const actual=await realpath(folder);
      const relative=path.relative(root,actual);
      if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)){
        throw new GitError('A pasta está fora do repositório.',403);
      }
      if((await stat(actual)).isDirectory())return {folder:actual,fallback:folder!==requested};
    }catch(error){
      if(!missing(error))throw error;
    }
    if(folder===root)throw new GitError('A pasta do repositório não está disponível.',404);
  }
}

// Electron supplies its native shell methods. The browser development server uses
// the host desktop's file manager and falls back to the folder if it cannot select a file.
export async function systemFileManager(target,{select}){
  if(process.platform==='win32'){
    const executable=path.join(process.env.SystemRoot||'C:\\Windows','explorer.exe');
    const quoted='"'+target.replace(/\\+$/,slashes=>slashes+slashes)+'"';
    const argument=select?'/select,'+quoted:quoted;
    const child=spawn(executable,[argument],{detached:true,stdio:'ignore',windowsVerbatimArguments:true});
    await once(child,'spawn');
    child.unref();
    return select;
  }
  if(process.platform==='darwin'){
    await exec('/usr/bin/open',select?['-R',target]:[target],{timeout:5000});
    return select;
  }
  const method=select?'ShowItems':'ShowFolders';
  const uri=JSON.stringify(pathToFileURL(target).href);
  try{
    await exec('gdbus',['call','--session','--dest','org.freedesktop.FileManager1',
      '--object-path','/org/freedesktop/FileManager1','--method','org.freedesktop.FileManager1.'+method,
      '['+uri+']',''],{timeout:3000});
    return select;
  }catch{
    await exec('xdg-open',[select?path.dirname(target):target],{timeout:5000});
    return false;
  }
}

export async function locateInExplorer(root,input,open=systemFileManager){
  const action=input?.action;
  if(!['root','parent','reveal'].includes(action))throw new GitError('Ação de localização inválida.');
  const parts=action==='root'?[]:relativeFile(input.path);
  const name=parts.pop();
  const requested=path.join(root,...parts);
  const {folder,fallback}=await existingFolder(root,requested);
  let target=folder,select=false;
  if(action==='reveal'&&!fallback){
    const entry=path.join(folder,name);
    try{
      // Reveal the link itself instead of following a symlink's destination.
      const item=await lstat(entry);
      select=item.isFile()||item.isDirectory()||item.isSymbolicLink();
      if(select)target=entry;
    }catch(error){
      if(!missing(error))throw error;
    }
  }
  try{
    const selected=await open(target,{select});
    return {fallback:fallback||(action==='reveal'&&!selected)};
  }catch{
    throw new GitError('Não foi possível abrir o explorador de arquivos.',409);
  }
}

// Abre um arquivo no aplicativo padrão do sistema (resolução de conflito em editor externo). O Electron
// usa shell.openPath; o servidor de desenvolvimento no navegador usa o comando do sistema.
export async function systemOpenFile(target){
  if(process.platform==='win32'){
    const child=spawn(path.join(process.env.SystemRoot||'C:\\Windows','explorer.exe'),[target],{detached:true,stdio:'ignore'});
    await once(child,'spawn');child.unref();return;
  }
  if(process.platform==='darwin'){await exec('/usr/bin/open',[target],{timeout:5000});return;}
  const child=spawn('xdg-open',[target],{detached:true,stdio:'ignore'});
  await once(child,'spawn');child.unref();
}
