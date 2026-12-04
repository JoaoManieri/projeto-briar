import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,realpath,rm,symlink,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {locateInExplorer} from '../server/explorer.mjs';
import {GitRepository} from '../server/git.mjs';
import {createApp} from '../server/index.mjs';

async function fixture(t){
  const tmp=await mkdtemp(path.join(os.tmpdir(),'briar-explorer-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  return realpath(tmp);
}
function recorder({canSelect=true}={}){
  const requests=[];
  const open=async(target,{select})=>{
    requests.push({target,select});
    return canSelect&&select;
  };
  return {open,requests};
}

test('explorer reveals current files and opens a surviving folder for historical files',async t=>{
  const root=await fixture(t);
  const folder=path.join(root,'pastas e espaços');
  const file=path.join(folder,'arquivo.txt');
  await mkdir(folder);
  await writeFile(file,'hello');
  const {open,requests}=recorder();

  assert.deepEqual(await locateInExplorer(root,{action:'root'},open),{fallback:false});
  assert.deepEqual(await locateInExplorer(root,{action:'parent',path:'pastas e espaços/arquivo.txt'},open),{fallback:false});
  assert.deepEqual(await locateInExplorer(root,{action:'reveal',path:'pastas e espaços/arquivo.txt'},open),{fallback:false});
  assert.deepEqual(await locateInExplorer(root,{action:'reveal',path:'pastas e espaços/antiga/arquivo.txt'},open),{fallback:true});
  assert.deepEqual(requests,[
    {target:root,select:false},{target:folder,select:false},{target:file,select:true},{target:folder,select:false},
  ]);

  const folderOnly=recorder({canSelect:false});
  assert.deepEqual(await locateInExplorer(root,{action:'reveal',path:'pastas e espaços/arquivo.txt'},folderOnly.open),{fallback:true});
});

test('explorer rejects paths outside the repository and opens link entries without following them',async t=>{
  const tmp=await fixture(t);
  const root=path.join(tmp,'repo'),outside=path.join(tmp,'repo-other');
  await mkdir(root);await mkdir(outside);
  await writeFile(path.join(outside,'private.txt'),'private');
  await symlink(outside,path.join(root,'linked folder'),process.platform==='win32'?'junction':'dir');
  const {open,requests}=recorder();

  for(const file of ['../repo-other/private.txt','safe/../../private.txt','//tmp/file','a//b','.',path.join(outside,'private.txt')]){
    await assert.rejects(locateInExplorer(root,{action:'reveal',path:file},open),{status:400});
  }
  await assert.rejects(locateInExplorer(root,{action:'launch',path:'linked folder'},open),{status:400});
  await assert.rejects(locateInExplorer(root,{action:'parent',path:'linked folder/private.txt'},open),{status:403});
  await assert.rejects(locateInExplorer(root,{action:'reveal',path:'linked folder/missing/private.txt'},open),{status:403});
  assert.deepEqual(requests,[]);

  assert.deepEqual(await locateInExplorer(root,{action:'reveal',path:'linked folder'},open),{fallback:false});
  assert.deepEqual(requests,[{target:path.join(root,'linked folder'),select:true}]);
});

test('explorer API uses the selected repository tab and rejects cross-origin requests',async t=>{
  const tmp=await fixture(t);
  const a=path.join(tmp,'one'),b=path.join(tmp,'two');
  for(const root of [a,b]){
    await mkdir(root);
    await new GitRepository(root).git(['init','-b','main']);
    await writeFile(path.join(root,'same.txt'),root);
  }
  const {open,requests}=recorder();
  const port=14334;
  const app=await createApp({repoPath:a,persist:false,port,fileManager:open});
  await new Promise(resolve=>app.server.listen(port,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.server.close(resolve)));
  const base=`http://127.0.0.1:${port}`;
  const call=(route,body,repo,origin=base)=>fetch(base+'/api/'+route,{method:'POST',
    headers:{'X-Pindorama-Client':'local','Content-Type':'application/json','Origin':origin,
      ...(repo?{'X-Briar-Repo':encodeURIComponent(repo)}:{})},body:JSON.stringify(body)});
  assert.equal((await call('workspace/open',{path:b})).status,200);
  const reveal={action:'reveal',path:'same.txt'};
  assert.equal((await call('explorer',reveal,a,'https://example.invalid')).status,403);
  assert.equal((await call('explorer',reveal,tmp)).status,404);
  assert.equal((await call('explorer',reveal,a)).status,200);
  assert.deepEqual(requests,[{target:path.join(a,'same.txt'),select:true}]);
});
