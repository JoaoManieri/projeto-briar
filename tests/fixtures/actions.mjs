// Official REST response shapes, with no real account, token, or GitHub requests.
export const sha='a'.repeat(40),otherSha='b'.repeat(40),prSha='c'.repeat(40);
export function run(overrides={}){
 return {id:101,run_attempt:1,name:'CI',head_branch:'main',head_sha:sha,event:'push',status:'completed',conclusion:'failure',created_at:'2026-12-04T12:00:00Z',run_started_at:'2026-12-04T12:00:03Z',updated_at:'2026-12-04T12:01:05Z',html_url:'https://github.com/fixture/briar/actions/runs/101',...overrides};
}
export function jobs(attempt=1){return {jobs:[{id:501,name:`Build (attempt ${attempt})`,status:'completed',conclusion:'failure',html_url:'https://github.com/fixture/briar/actions/runs/101/job/501',run_attempt:attempt,steps:[{number:1,name:'Checkout',status:'completed',conclusion:'success'},{number:2,name:'npm test',status:'completed',conclusion:'failure'}]}]};}
export function response(data,{status=200,headers={}}={}){return new Response(status===304?null:JSON.stringify(data),{status,headers:{'content-type':'application/json',...headers}});}
export function repository(name='local',remotes={origin:'https://github.com/fixture/briar.git',upstream:'git@github.com:upstream/briar.git'}){
 return {root:`/fixture/${name}`,async git(args){
  if(args[0]==='remote'&&args.length===1)return Object.keys(remotes).join('\n');
  if(args[0]==='remote')return remotes[args.at(-1)]||'';
  if(args[0]==='branch')return 'main';
  if(args.at(-1)==='branch.main.remote')return 'origin';
  if(args.at(-1)==='branch.main.merge')return 'refs/heads/main';
  return '';
 },async refs(){return {branches:Object.keys(remotes).map(remote=>({remote:true,name:remote+'/main',sha}))};}};
}
