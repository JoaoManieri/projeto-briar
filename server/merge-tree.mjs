import {GitError} from './git.mjs';

export const oid = value => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
export const localGit = Object.freeze({
  GIT_NO_LAZY_FETCH:'1', GIT_ALLOW_PROTOCOL:'', GIT_OPTIONAL_LOCKS:'0',
});
export const mergeConfigPattern = '^(merge|diff|filter)[.]|^core[.](attributesfile|autocrlf|eol|ignorecase)$';
const configEntries = config => config.split('\0').filter(Boolean).map(entry => entry.split('\n',1)[0]);
const fileLimit = 200;

function outputError(){
  return new GitError('O Git devolveu uma previsão de merge inválida.',409);
}

// With -z, Git emits the tree, the paths from unmerged stages, a separator and
// structured notices. Exit status remains authoritative even with no stage paths.
function parseMergeTree({code,stdout}){
  const fields=stdout.split('\0');
  if(!oid(fields[0].trim()))throw outputError();
  if(code===0)return {state:'clean',files:[],fileCount:0};
  if(fields.length<2||fields.at(-1)!=='')throw outputError();

  const paths=new Map(), notices=[];
  let i=1;
  while(i<fields.length&&fields[i])paths.set(fields[i++],{types:new Set(),related:new Set()});
  for(i++;i<fields.length-1;){
    const count=Number(fields[i++]);
    if(!Number.isSafeInteger(count)||count<0||i+count+2>=fields.length)throw outputError();
    const group=fields.slice(i,i+=count), type=fields[i++];
    i++; // Human-readable message, intentionally not parsed.
    if(type.startsWith('CONFLICT'))notices.push({group,type});
  }

  if(!paths.size){
    for(const {group} of notices)for(const path of group)paths.set(path,{types:new Set(),related:new Set()});
  }
  for(const {group,type} of notices){
    for(const path of group){
      const file=paths.get(path);
      if(!file)continue;
      file.types.add(type);
      for(const related of group.slice(0,12))if(related!==path&&file.related.size<12)file.related.add(related);
    }
  }
  const files=Array.from(paths,([path,{types,related}])=>({path,types:[...types].sort(),related:[...related]})).slice(0,fileLimit);
  return {state:'conflict',files,fileCount:paths.size};
}

export async function simulateMerge(repo,source,target,{signal,config}={}){
  if(!oid(source)||!oid(target))throw new GitError('Commit de origem ou destino inválido.',400);
  // Use the destination's committed attributes on Git versions that support GIT_ATTR_SOURCE.
  const env={...localGit,GIT_ATTR_SOURCE:target};
  const git=(args,options)=>repo.git(args,{env,signal,timeout:15000,maxBuffer:1024*1024,...options});
  const empty={files:[],fileCount:0};
  const counts=(await git(['rev-list','--left-right','--count',`${target}...${source}`])).trim();
  if(!/^\d+\s+\d+$/.test(counts))throw outputError();
  const [outgoing,incoming]=counts.split(/\s+/).map(Number);
  if(!incoming)return {...empty,state:'integrated',incoming,outgoing,bases:[source]};
  if(!outgoing)return {...empty,state:'fast-forward',incoming,outgoing,bases:[target]};
  const base=await git(['merge-base','--all',target,source],{allow:[0,1],result:true});
  if(base.code===1&&!base.stdout.trim()&&!base.stderr.trim())return {...empty,state:'unrelated',incoming,outgoing,bases:[]};
  const bases=base.stdout.trim().split('\n');
  if(!bases.every(oid))throw outputError();

  config??=await git(['config','--null','--get-regexp',mergeConfigPattern],{allow:[0,1]});
  // External merge drivers and conversion filters can run arbitrary programs. Background
  // previews must remain read-only even when a repository is configured to use them.
  const keys=configEntries(config);
  const renormalize=keys.includes('merge.renormalize')&&
    (await git(['config','--type=bool','--get','merge.renormalize'])).trim()==='true';
  if(keys.some(key=>/^merge[.].+[.]driver$/.test(key))||
     (renormalize&&keys.some(key=>/^filter[.].+[.](clean|smudge|process)$/.test(key)))){
    const error=new GitError('A previsão foi desativada porque o Git tem drivers de merge ou filtros externos configurados.',409);
    error.reason='external-driver';
    throw error;
  }

  const result=await git(['merge-tree','--write-tree','--name-only','-z','--messages',target,source],{allow:[0,1,129],result:true});
  if(result.code===129){
    const error=new GitError('Esta versão do Git não oferece a previsão de merge necessária.',409);
    error.reason='unsupported';
    throw error;
  }
  return {incoming,outgoing,bases:bases.slice(0,20),...parseMergeTree(result)};
}
