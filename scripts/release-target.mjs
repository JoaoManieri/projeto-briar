// Automatic releases advance the version; a manual release can rebuild an existing immutable tag.
import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const command=(file,args)=>execFileSync(file,args,{cwd:root,encoding:'utf8'}).trim();
export function releaseTarget(tag='',{git=args=>command('git',args),next=()=>command(process.execPath,[fileURLToPath(new URL('./next-version.mjs',import.meta.url))])}={}){
 const requested=String(tag).trim();
 if(requested&&!/^v\d+\.\d+\.\d+$/.test(requested))throw new Error('Use an existing release tag in vX.Y.Z format.');
 const ref=requested?`refs/tags/${requested}`:'HEAD';
 let sha;
 try{sha=git(['rev-parse','--verify',`${ref}^{commit}`]);}
 catch{throw new Error(requested?`Release tag ${requested} does not exist or does not point to a commit.`:'Cannot resolve the release commit.');}
 if(!/^[a-f0-9]{40,64}$/.test(sha))throw new Error('Invalid release commit SHA.');
 const version=requested?requested.slice(1):next();
 if(!/^\d+\.\d+\.\d+$/.test(version))throw new Error('Invalid release version.');
 return {version,sha};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const target=releaseTarget(process.env.BRIAR_RELEASE_TAG||'');
  if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,`version=${target.version}\nsha=${target.sha}\n`);
  console.log(JSON.stringify(target));
 }catch(error){console.error(error.message);process.exitCode=1;}
}
