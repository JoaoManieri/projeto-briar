// Modo demonstração · um repositório Git inteiro em memória: commits, branches, remoto, tags, índice,
// working tree, stashes e merge com conflito. Os métodos espelham server/git.mjs (mesmas validações,
// mesmas mensagens e o mesmo formato de resposta), para a interface real funcionar sem o servidor local.
// O "servidor remoto" também é simulado: fetch traz o que ele tem, push manda para ele.
import {t} from '../i18n';
import {orderCommits} from '../history';
import {countChanges,fileDiff,hash,merge3} from './text';

export type Tree=Map<string,string>;
export type Commit={sha:string;parents:string[];author:string;email:string;date:string;message:string;tree:Tree};
type StashEntry={sha:string;base:string;date:string;branch:string|null;message:string;index:Tree;work:Tree;paths:string[];untracked:string[]};
type Conflict={base?:string;ours?:string;theirs?:string};
export type Person={name:string;email:string};

/** Erro com o texto em português (a chave da tradução) já traduzido para o idioma da interface. */
export class GitError extends Error{
  status:number;
  constructor(message:string,status=400,vars?:Record<string,string|number>){super(t(message,vars));this.status=status;}
  /** Saída crua do Git (em inglês, como no servidor real): não passa pelo dicionário. */
  static raw(output:string,status=409){return new GitError(output,status);}
}
const reply=(message:string,extra:Record<string,unknown>={})=>({...extra,message});
const short=(sha:string)=>sha.slice(0,7);
const subject=(m:string)=>m.split('\n')[0];
const clone=(tree:Tree)=>new Map(tree);
const validSha=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
// Nome de ref aceito pelo git check-ref-format (o essencial).
const validRefName=(name:string)=>!!name&&!/(^[./-])|([./]$)|\.\.|[\s~^:?*[\\\0]|@\{|\/\/|\.lock$|^@$/.test(name);

export class DemoRepo{
  root:string;name:string;remote:string;url:string;
  commits=new Map<string,Commit>();
  heads=new Map<string,string>();
  remoteRefs=new Map<string,string>();   // o que este clone sabe do remoto (origin/*)
  server=new Map<string,string>();       // o que o remoto tem de verdade (chega no fetch)
  serverTags=new Set<string>();
  upstream=new Map<string,string>();     // branch local → branch no remoto
  tags=new Map<string,{sha:string;message?:string}>();
  branch:string|null=null;
  index:Tree=new Map();work:Tree=new Map();
  merging:{message:string;source:string|null;theirs:string}|null=null;
  conflicts=new Map<string,Conflict>();
  stashes:StashEntry[]=[];dropped=new Map<string,StashEntry>();
  audit:{command:string;output:string;success:boolean;date:string}[]=[];
  lastFetch:string|null=null;
  me:Person;
  private counter=0;
  /** Chamado quando o remoto recebe algo (push), para o GitHub Actions simulado começar uma execução. */
  onPush?:(pushed:{remote:string;url:string;ref:string;sha:string})=>void;

  constructor(root:string,me:Person,{remote='origin',url}:{remote?:string;url:string}){this.root=root;this.name=root.split('/').pop()||root;this.me=me;this.remote=remote;this.url=url;}

  // ---- Objetos ----
  newSha(seed:string){return hash(`${this.root}\0${seed}\0${++this.counter}`);}
  addCommit(c:Omit<Commit,'sha'>&{sha?:string}){const sha=c.sha||this.newSha(c.message+c.date+c.parents.join());const commit={...c,sha};this.commits.set(sha,commit);return commit;}
  get head(){return this.branch?this.heads.get(this.branch)??null:null;}
  headTree():Tree{const h=this.head;return h?this.commits.get(h)!.tree:new Map();}
  record(command:string,output:string,success=true){this.audit.unshift({command,output:output.slice(0,12000),success,date:new Date().toISOString()});this.audit=this.audit.slice(0,20);}
  reach(sha:string|null|undefined){const out=new Set<string>();const stack=sha?[sha]:[];while(stack.length){const id=stack.pop()!;if(out.has(id))continue;out.add(id);for(const p of this.commits.get(id)?.parents||[])stack.push(p);}return out;}
  isAncestor(a:string,b:string){return this.reach(b).has(a);}
  /** Commits em b que não estão em a (git rev-list --count a..b). */
  count(a:string|null,b:string|null){if(!b)return 0;const ra=this.reach(a);let n=0;for(const id of this.reach(b))if(!ra.has(id))n++;return n;}
  mergeBases(a:string,b:string){
    const ra=this.reach(a),common=[...this.reach(b)].filter(x=>ra.has(x));
    return common.filter(c=>!common.some(d=>d!==c&&this.reach(d).has(c)));
  }

  // ---- Leitura (status e histórico, no formato do server/git.mjs) ----
  files(){
    const head=this.headTree(),paths=[...new Set([...head.keys(),...this.index.keys(),...this.work.keys(),...this.conflicts.keys()])].sort();
    const out=[];
    for(const path of paths){
      if(this.conflicts.has(path)){out.push({path,index:'U',worktree:'U',untracked:false,conflicted:true,staged:true,unstaged:true});continue;}
      const h=head.get(path),i=this.index.get(path),w=this.work.get(path);
      if(h===undefined&&i===undefined){if(w!==undefined)out.push({path,index:'?',worktree:'?',untracked:true,conflicted:false,staged:false,unstaged:true});continue;}
      const index=h===undefined?'A':i===undefined?'D':h!==i?'M':' ';
      const worktree=i===undefined?' ':w===undefined?'D':w!==i?'M':' ';
      if(index===' '&&worktree===' ')continue;
      const stats=countChanges(h,i),more=countChanges(i,w);
      out.push({path,index,worktree,untracked:false,conflicted:false,staged:index!==' ',unstaged:worktree!==' ',additions:stats.additions+more.additions,deletions:stats.deletions+more.deletions});
    }
    return out;
  }
  indexFingerprint(){return hash([...this.index].sort(([a],[b])=>a.localeCompare(b)).map(([p,c])=>p+'\0'+hash(c)).join('\n')+[...this.conflicts.keys()].join(),64);}
  branchesList(){
    const local=[...this.heads].sort(([a],[b])=>a.localeCompare(b)).map(([name,sha])=>{
      const up=this.upstream.get(name),track=up!==undefined?this.remoteRefs.get(up):undefined;
      return {name,sha,remote:false,upstream:track?`${this.remote}/${up}`:null,ahead:track?this.count(track,sha):0,behind:track?this.count(sha,track):0};
    });
    const remote=[...this.remoteRefs].sort(([a],[b])=>a.localeCompare(b)).map(([name,sha])=>({name:`${this.remote}/${name}`,sha,remote:true}));
    return [...local,...remote];
  }
  tagList(){return [...this.tags].sort(([a],[b])=>a.localeCompare(b)).map(([name,v])=>({name,sha:v.sha}));}
  status(){
    const files=this.files(),head=this.head;
    const up=this.branch?this.upstream.get(this.branch):undefined,track=up!==undefined?this.remoteRefs.get(up):undefined;
    const lastTag=[...this.tags].sort((a,b)=>Date.parse(this.commits.get(b[1].sha)!.date)-Date.parse(this.commits.get(a[1].sha)!.date))[0]?.[0]||null;
    return {root:this.root,lastTag,branch:this.branch,head,files,merging:this.merging?{message:this.merging.message,source:this.merging.source}:null,
      branches:this.branchesList(),tags:this.tagList(),upstream:track&&head?`${this.remote}/${up}`:null,ahead:track&&head?this.count(track,head):0,behind:track&&head?this.count(head,track):0,
      remote:track&&head?this.remote:null,remotes:[this.remote],lastFetch:this.lastFetch,autoFetchError:null,stashes:this.stashList(),
      indexFingerprint:this.indexFingerprint(),conflicted:files.some(f=>f.conflicted),audit:this.audit};
  }
  history(){
    const starts=[...this.heads.values(),...this.remoteRefs.values(),...[...this.tags.values()].map(v=>v.sha)];
    const seen=new Set<string>();for(const s of starts)for(const id of this.reach(s))seen.add(id);
    const commits=orderCommits([...seen].map(id=>{const c=this.commits.get(id)!;return {sha:c.sha,parents:c.parents,author:c.author,email:c.email.toLowerCase(),date:c.date,message:c.message};})).slice(0,300);
    const shown=new Set(commits.map(c=>c.sha));
    const branches=this.branchesList().filter(b=>shown.has(b.sha)),tags=this.tagList().filter(x=>shown.has(x.sha));
    return {repository:this.name,defaultBranch:this.branch||'HEAD',branches,tags,commits,truncated:commits.some(c=>c.parents.some(p=>!shown.has(p)))};
  }

  // ---- Arquivos ----
  private verifyFiles(paths:unknown,staged=false){
    if(!Array.isArray(paths)||!paths.length||paths.some(p=>typeof p!=='string'||!p))throw new GitError('Selecione arquivos válidos.');
    const files=this.files();
    for(const p of paths)if(!files.some(f=>f.path===p&&(staged?f.staged:f.unstaged)))throw new GitError('O estado dos arquivos mudou. Atualize e tente novamente.',409);
    return files;
  }
  stage(paths:string[]){
    const files=this.verifyFiles(paths);
    if(files.some(f=>paths.includes(f.path)&&f.conflicted))throw new GitError('Resolva o conflito no editor antes de preparar esse arquivo.');
    for(const p of paths){const w=this.work.get(p);if(w===undefined)this.index.delete(p);else this.index.set(p,w);}
    this.record(`git add -- ${paths.join(' ')}`,'');
  }
  unstage(paths:string[]){
    this.verifyFiles(paths,true);const head=this.headTree();
    for(const p of paths){const h=head.get(p);if(h===undefined)this.index.delete(p);else this.index.set(p,h);}
    this.record(`git restore --staged -- ${paths.join(' ')}`,'');
  }
  /** Guarda o estado do índice e da working tree num stash; só os caminhos pedidos (ou todos). */
  private makeStash(message:string,paths:string[],untracked:string[]){
    const base=this.head!;
    const entry:StashEntry={sha:this.newSha('stash'+message),base,date:new Date().toISOString(),branch:this.branch,message,index:clone(this.index),work:clone(this.work),paths,untracked};
    this.stashes.unshift(entry);return entry;
  }
  private restorePaths(paths:string[],from:Tree){
    for(const p of paths){const v=from.get(p);if(v===undefined){this.index.delete(p);this.work.delete(p);}else{this.index.set(p,v);this.work.set(p,v);}}
  }
  discard(paths:string[]){
    if(!Array.isArray(paths)||!paths.length)throw new GitError('Selecione arquivos válidos.');
    const files=this.files(),chosen=paths.map(p=>files.find(f=>f.path===p));
    if(chosen.some(f=>!f))throw new GitError('O estado dos arquivos mudou. Atualize e tente novamente.',409);
    if(this.merging)throw new GitError('Conclua ou aborte o merge em andamento antes de descartar alterações.',409);
    if(chosen.some(f=>f!.conflicted))throw new GitError('Arquivos em conflito se resolvem no editor de conflitos, não com descarte.');
    if(!this.head)throw new GitError('Ainda não há commits neste repositório: não existe versão anterior para voltar.');
    const names=chosen.map(f=>f!.path);
    const label=`GitBriar: descartado ${new Date().toLocaleString('pt-BR')} · ${names.slice(0,3).join(', ')}${names.length>3?` e mais ${names.length-3}`:''}`;
    const st=this.makeStash(`On ${this.branch}: ${label}`,names,chosen.filter(f=>f!.untracked).map(f=>f!.path));
    this.restorePaths(names,this.headTree());
    this.record(`git stash push --include-untracked -m "${label}" -- ${names.join(' ')}`,`Saved working directory and index state On ${this.branch}: ${label}`);
    return names.length===1?reply(t('{name} descartado. Dá para desfazer.',{name:names[0]}),{stash:st.sha,count:1}):reply(t('{n} arquivos descartados. Dá para desfazer.',{n:names.length}),{stash:st.sha,count:names.length});
  }
  undoDiscard(sha:string){
    if(!validSha(sha))throw new GitError('Descarte inválido.');
    const i=this.stashes.findIndex(s=>s.sha===sha);
    if(i<0)throw new GitError('Esse descarte não está mais no stash.',409);
    const st=this.stashes[i];
    if(st.paths.some(p=>this.work.get(p)!==this.headTree().get(p)))throw new GitError('Não deu para restaurar automaticamente: os arquivos mudaram depois do descarte. As alterações continuam guardadas no stash ("GitBriar: descartado …"); use git stash apply quando quiser.\n\n{output}',409,{output:'error: Your local changes would be overwritten.'});
    for(const p of st.paths){const w=st.work.get(p),i2=st.index.get(p);if(w===undefined)this.work.delete(p);else this.work.set(p,w);if(i2===undefined)this.index.delete(p);else this.index.set(p,i2);}
    this.stashes.splice(i,1);
    this.record(`git stash apply --index stash@{${i}}`,'');this.record(`git stash drop stash@{${i}}`,`Dropped stash@{${i}} (${sha})`);
    return {message:t('Descarte desfeito: as alterações voltaram.')};
  }

  // ---- Stash ----
  stashList(){return this.stashes.map((s,index)=>{const m=/^(?:WIP on|On) ([^:]*): (.*)$/s.exec(s.message);return {sha:s.sha,index,base:s.base,untracked:s.untracked.length>0,date:s.date,branch:m?m[1]:null,message:(m?m[2]:s.message).trim()||t('(sem mensagem)')};});}
  private stashRef(sha:unknown){if(!validSha(sha))throw new GitError('Stash inválido.');const i=this.stashes.findIndex(s=>s.sha===sha);if(i<0)throw new GitError('Esse stash não existe mais. Atualize a tela.',409);return {st:this.stashes[i],i};}
  stashPush({message='',untracked=true,staged=false}:{message?:string;untracked?:boolean;staged?:boolean}={}){
    if(typeof message!=='string'||message.length>500)throw new GitError('Mensagem inválida.');
    if(this.merging)throw new GitError('Conclua ou aborte o merge em andamento antes de fazer stash.',409);
    if(!this.head)throw new GitError('Ainda não há commits neste repositório: faça o primeiro commit antes de usar stash.');
    const files=this.files();
    if(files.some(f=>f.conflicted))throw new GitError('Resolva os conflitos antes de fazer stash.',409);
    if(staged&&!files.some(f=>f.staged))throw new GitError('Não há nada em Staged para guardar.');
    if(!files.some(f=>untracked||!f.untracked))throw files.length?new GitError('Só há arquivos novos (não rastreados): marque "Incluir arquivos novos".'):new GitError('Não há alterações para guardar.');
    const chosen=files.filter(f=>staged?f.staged:untracked||!f.untracked);
    const text=message.trim()?`On ${this.branch}: ${message.trim()}`:`WIP on ${this.branch}: ${short(this.head)} ${subject(this.commits.get(this.head)!.message)}`;
    const head=this.headTree();
    const st=this.makeStash(text,chosen.map(f=>f.path),chosen.filter(f=>f.untracked).map(f=>f.path));
    if(staged){
      for(const f of chosen){const h=head.get(f.path),i=this.index.get(f.path),w=this.work.get(f.path);if(w===i){if(h===undefined)this.work.delete(f.path);else this.work.set(f.path,h);}if(h===undefined)this.index.delete(f.path);else this.index.set(f.path,h);}
      st.work=new Map([...st.index]);
    }else this.restorePaths(chosen.map(f=>f.path),head);
    this.record(`git stash push${staged?' --staged':untracked?' --include-untracked':''}${message.trim()?` -m "${message.trim()}"`:''}`,`Saved working directory and index state ${text}`);
    return {message:t('Alterações guardadas no stash.')};
  }
  /** Aplica as alterações do stash por cima do que existe agora (merge de três vias por arquivo). */
  private applyStash(st:StashEntry){
    const base=this.commits.get(st.base)!.tree,conflicts:string[]=[];
    for(const p of st.paths){
      const b=base.get(p),theirs=st.work.get(p),ours=this.work.get(p);
      if(theirs===ours)continue;
      if(ours===b||ours===undefined&&b===undefined){if(theirs===undefined){this.work.delete(p);this.index.delete(p);}else{this.work.set(p,theirs);const si=st.index.get(p);if(si!==undefined&&si!==b&&this.index.get(p)===this.headTree().get(p))this.index.set(p,si);}continue;}
      if(theirs===b)continue;
      const m=merge3(b??'',ours??'',theirs??'',{ours:'Updated upstream',theirs:'Stashed changes'});
      this.work.set(p,m.text);
      if(m.conflict){conflicts.push(p);this.conflicts.set(p,{base:b,ours,theirs});}
    }
    return conflicts;
  }
  stashApply({sha,pop=false}:{sha?:string;pop?:boolean}={}){
    if(this.merging)throw new GitError('Conclua ou aborte o merge em andamento antes de aplicar um stash.',409);
    if(this.conflicts.size)throw new GitError('Resolva os conflitos atuais antes de aplicar outro stash.',409);
    const {st,i}=this.stashRef(sha);
    const list=this.applyStash(st);
    this.record(`git stash apply --index stash@{${i}}`,list.length?list.map(p=>`CONFLICT (content): Merge conflict in ${p}`).join('\n'):'',!list.length);
    if(list.length){const n=list.length;return reply(n===1?(pop?t('O stash entrou com conflito em {n} arquivo. Ele continua guardado.',{n}):t('O stash entrou com conflito em {n} arquivo.',{n})):(pop?t('O stash entrou com conflito em {n} arquivos. Ele continua guardado.',{n}):t('O stash entrou com conflito em {n} arquivos.',{n})),{conflicts:list});}
    if(pop){this.stashes.splice(i,1);this.dropped.set(st.sha,st);this.record(`git stash drop stash@{${i}}`,`Dropped stash@{${i}} (${st.sha})`);}
    return {conflicts:[],message:pop?t('Stash aplicado e removido.'):t('Stash aplicado. Ele continua guardado.'),output:''};
  }
  stashDrop({sha}:{sha?:string}={}){const {st,i}=this.stashRef(sha);this.stashes.splice(i,1);this.dropped.set(st.sha,st);this.record(`git stash drop stash@{${i}}`,`Dropped stash@{${i}} (${st.sha})`);return {message:t('Stash apagado.')};}
  stashRestore({sha,message}:{sha?:string;message?:string}={}){
    if(!validSha(sha))throw new GitError('Stash inválido.');
    if(this.stashes.some(s=>s.sha===sha))return {message:t('O stash já está na lista.')};
    const st=this.dropped.get(sha);if(!st)throw new GitError('Esse stash não pode mais ser recuperado.',409);
    this.dropped.delete(sha);this.stashes.unshift(typeof message==='string'&&message.trim()?{...st,message:/^(WIP on|On) /.test(st.message)?st.message:message.trim()}:st);
    this.record(`git stash store -m "${subject(st.message)}" ${sha}`,'');
    return {message:t('Stash recuperado.')};
  }
  stashBranch({sha,name}:{sha?:string;name?:string}={}){
    const clean=typeof name==='string'?name.trim():'';
    if(!clean||clean.startsWith('-'))throw new GitError('Informe um nome de branch.');
    if(!validRefName(clean))throw new GitError('Nome de branch inválido.');
    if(this.heads.has(clean))throw new GitError('Já existe uma branch {name}.',400,{name:clean});
    if(this.files().some(f=>!f.untracked))throw new GitError('Guarde ou faça commit das alterações atuais antes: a branch nova começa limpa.',409);
    const {st,i}=this.stashRef(sha);
    this.heads.set(clean,st.base);this.checkout(clean);this.applyStash(st);this.stashes.splice(i,1);
    this.record(`git stash branch ${clean} stash@{${i}}`,`Switched to a new branch '${clean}'`);
    return reply(t('Branch {name} criada com as alterações do stash.',{name:clean}));
  }
  stashFiles(sha:string){
    const {st}=this.stashRef(sha);const base=this.commits.get(st.base)!.tree;
    return {files:st.paths.map(p=>({path:p,...countChanges(base.get(p),st.work.get(p)),binary:false,untracked:st.untracked.includes(p)}))};
  }

  // ---- Commit e branches ----
  commit({message,expectedHead,expectedIndex}:{message?:string;expectedHead?:string|null;expectedIndex?:string}){
    if(typeof message!=='string'||!message.trim()||message.length>10000)throw new GitError('Escreva uma mensagem de commit (até 10.000 caracteres).');
    const files=this.files();
    if(this.head!==expectedHead||this.indexFingerprint()!==expectedIndex)throw new GitError('O HEAD ou os arquivos preparados mudaram. Revise o commit novamente.',409);
    if(!this.branch)throw new GitError('Crie ou selecione uma branch antes de commitar em HEAD destacado.');
    if(this.conflicts.size)throw new GitError('Existem conflitos não resolvidos.');
    if(!this.merging&&!files.some(f=>f.staged))throw new GitError('Prepare pelo menos um arquivo antes de commitar.');
    const staged=files.filter(f=>f.staged);
    const c=this.addCommit({parents:[this.head!,...(this.merging?[this.merging.theirs]:[])],author:this.me.name,email:this.me.email,date:new Date().toISOString(),message:message.trim(),tree:clone(this.index)});
    this.heads.set(this.branch,c.sha);this.merging=null;
    const add=staged.reduce((s,f)=>s+(f.additions||0),0),del=staged.reduce((s,f)=>s+(f.deletions||0),0);
    const out=`[${this.branch} ${short(c.sha)}] ${subject(c.message)}\n ${staged.length} file${staged.length===1?'':'s'} changed, ${add} insertions(+), ${del} deletions(-)\n`;
    this.record(`git commit -m ${JSON.stringify(c.message)}`,out);
    return out;
  }
  /** Troca a branch atual, levando índice e working tree para a árvore dela (arquivos novos ficam). */
  checkout(name:string){
    const keep=new Map([...this.work].filter(([p])=>!this.headTree().has(p)&&!this.index.has(p)));
    this.branch=name;const tree=this.headTree();
    this.index=clone(tree);this.work=new Map([...tree,...keep]);
  }
  private localNameOf(name:string){return name.startsWith(this.remote+'/')?name.slice(this.remote.length+1):'';}
  switchBranch(name:string){
    const s=this.status(),target=s.branches.find(b=>b.name===name);
    if(!target)throw new GitError('Branch não encontrada.');
    if(this.merging)throw new GitError('Conclua ou aborte o merge em andamento antes de trocar de branch.',409);
    if(s.files.some(f=>!f.untracked))throw new GitError('Há alterações locais. Faça commit ou organize os arquivos antes de trocar de branch.',409);
    if(!target.remote){
      if(name===this.branch)return reply(t('Você já está em {name}.',{name}),{branch:name});
      this.checkout(name);this.record(`git switch -- ${name}`,`Switched to branch '${name}'`);
      return reply(t('Agora em {name}.',{name}),{branch:name});
    }
    const local=this.localNameOf(name);if(!local)throw new GitError('Referência remota inválida.');
    const remoteSha=this.remoteRefs.get(local)!;
    if(!this.heads.has(local)){
      this.heads.set(local,remoteSha);this.upstream.set(local,local);this.checkout(local);
      this.record(`git switch --track -c ${local} refs/remotes/${name}`,`branch '${local}' set up to track '${name}'.\nSwitched to a new branch '${local}'`);
      return reply(t('Branch {branch} criada a partir de {name}.',{branch:local,name}),{branch:local});
    }
    if(this.branch!==local){this.checkout(local);this.record(`git switch -- ${local}`,`Switched to branch '${local}'`);}
    const behind=this.count(this.head,remoteSha);
    if(!behind)return reply(t('Agora em {branch}, em dia com {name}.',{branch:local,name}),{branch:local});
    if(this.isAncestor(this.head!,remoteSha)){
      this.heads.set(local,remoteSha);this.checkout(local);this.record(`git merge --ff-only refs/remotes/${name}`,'Fast-forward');
      return reply(behind===1?t('Agora em {branch}, atualizada com {n} commit de {name}.',{branch:local,n:behind,name}):t('Agora em {branch}, atualizada com {n} commits de {name}.',{branch:local,n:behind,name}),{branch:local});
    }
    return reply(behind===1?t('Agora em {branch}. Ela e {name} divergiram ({n} commit só no remoto): arraste {name} sobre {branch} para fazer o merge.',{branch:local,n:behind,name}):t('Agora em {branch}. Ela e {name} divergiram ({n} commits só no remoto): arraste {name} sobre {branch} para fazer o merge.',{branch:local,n:behind,name}),{branch:local,warning:true});
  }
  private validBranchName(name:unknown){
    if(typeof name!=='string')throw new GitError('Nome de branch inválido.');
    const clean=name.trim();
    if(!clean||clean.length>200||clean.startsWith('-'))throw new GitError('Nome de branch inválido.');
    if(!validRefName(clean))throw new GitError('Nome de branch inválido para o Git (evite espaços, "..", "~", "^", ":" e "?").');
    return clean;
  }
  createBranch({name,from,checkout=true}:{name?:string;from?:string;checkout?:boolean}={}){
    const clean=this.validBranchName(name);
    if(this.merging)throw new GitError('Conclua ou aborte o merge em andamento primeiro.',409);
    if(this.heads.has(clean))throw new GitError('A branch {name} já existe.',400,{name:clean});
    let start=this.head;
    if(from){if(!validSha(from))throw new GitError('Commit de origem inválido.');start=from;}
    if(!start)throw new GitError('Crie o primeiro commit antes de criar branches.');
    if(!this.commits.has(start))throw new GitError('Commit de origem não encontrado.');
    if(checkout&&start!==this.head&&this.files().some(f=>!f.untracked))throw new GitError('Há alterações locais. Faça commit ou organize os arquivos antes de trocar de branch.',409);
    this.heads.set(clean,start);
    if(checkout){
      // git switch -c no próprio HEAD leva as alterações locais junto para a branch nova.
      if(start===this.head)this.branch=clean;else this.checkout(clean);
      this.record(`git switch -c ${clean} ${start}`,`Switched to a new branch '${clean}'`);
    }else this.record(`git branch ${clean} ${start}`,'');
    return '';
  }

  // ---- Merge ----
  private resolveRef(name:unknown){const s=this.status();const target=s.branches.find(b=>b.name===name);if(!target)throw new GitError('Branch não encontrada.');return {s,target};}
  private destination(s:ReturnType<DemoRepo['status']>,into?:string){
    if(!into||into===s.branch)return {name:s.branch,sha:this.head,needsCheckout:false,remote:false};
    const tb=s.branches.find(b=>b.name===into);
    if(!tb)throw new GitError('Branch de destino não encontrada.');
    if(!tb.remote)return {name:tb.name,sha:tb.sha,needsCheckout:true,remote:false};
    const local=this.localNameOf(tb.name);if(!local)throw new GitError('Referência remota inválida.');
    const localSha=this.heads.get(local);
    const sha=localSha&&!this.isAncestor(localSha,tb.sha)?localSha:tb.sha;
    return {name:local,sha,needsCheckout:local!==s.branch,remote:true};
  }
  private ffInPlace(s:ReturnType<DemoRepo['status']>,dest:{name:string|null},sha:string){
    if(!dest.name||dest.name===s.branch)return null;
    const local=this.heads.get(dest.name);
    if(!local||local===sha)return null;
    return this.isAncestor(local,sha)?{name:dest.name,sha:local}:null;
  }
  /** Merge de três vias das árvores de dois commits: resultado, conflitos e arquivos em conflito. */
  simulate(ours:string,theirs:string,labels={ours:'HEAD',theirs:'theirs'}){
    const bases=this.mergeBases(ours,theirs);
    const base=bases[0]?this.commits.get(bases[0])!.tree:new Map<string,string>();
    return {...this.merge3Trees(base,this.commits.get(ours)!.tree,this.commits.get(theirs)!.tree,labels),bases};
  }
  /** Merge de três vias com a base explícita (cherry-pick, revert e rebase usam o pai do commit como base). */
  merge3Trees(base:Tree,o:Tree,th:Tree,labels={ours:'HEAD',theirs:'theirs'}){
    const tree:Tree=new Map(),conflicts=new Map<string,Conflict>();
    for(const p of [...new Set([...base.keys(),...o.keys(),...th.keys()])].sort()){
      const b=base.get(p),x=o.get(p),y=th.get(p);
      let v:string|undefined;
      if(x===y||b===y)v=x;else if(b===x)v=y;
      else if(x===undefined||y===undefined){conflicts.set(p,{base:b,ours:x,theirs:y});v=x??y;}
      else{const m=merge3(b??'',x,y,labels);v=m.text;if(m.conflict)conflicts.set(p,{base:b,ours:x,theirs:y});}
      if(v!==undefined)tree.set(p,v);
    }
    return {tree,conflicts};
  }
  mergePreview({branch,into}:{branch?:string;into?:string}={}){
    const {s,target}=this.resolveRef(branch);
    if(!s.head)throw new GitError('Não há commits nesta branch.');
    const dest=this.destination(s,into);
    if(!dest.name)throw new GitError('Selecione uma branch (não HEAD destacado) como destino.');
    if(!target.remote&&target.name===dest.name)throw new GitError('{name} já é o destino. Para levar {name} ao remoto, use Push.',400,{name:target.name});
    const ff=this.ffInPlace(s,dest,target.sha);
    if(ff)return {branch:target.name,current:s.branch,into:dest.name,needsCheckout:false,intoRemote:dest.remote,incoming:this.count(ff.sha,target.sha),fastForward:true,inPlace:true,conflicts:[]};
    const incoming=this.count(dest.sha,target.sha);
    const fastForward=incoming>0&&this.isAncestor(dest.sha!,target.sha);
    const sim=!incoming||fastForward?null:this.simulate(dest.sha!,target.sha);
    if(sim&&!sim.bases.length)throw new GitError('As branches não têm ancestral comum neste clone.',409);
    const conflicts=sim?[...sim.conflicts.keys()]:[];
    return {branch:target.name,current:s.branch,into:dest.name,needsCheckout:dest.needsCheckout,intoRemote:dest.remote,incoming,fastForward,hasConflicts:conflicts.length>0,conflicts};
  }
  /** git merge <sha> na branch atual: fast-forward, commit de merge ou merge parado com conflitos. */
  private mergeHere(sha:string,source:string,message:string){
    const head=this.head!;
    if(this.isAncestor(sha,head)){this.record(`git merge --no-edit ${source}`,'Already up to date.');return {output:'Already up to date.\n',conflicts:[] as string[]};}
    if(this.isAncestor(head,sha)){
      this.heads.set(this.branch!,sha);this.checkout(this.branch!);
      const out=`Updating ${short(head)}..${short(sha)}\nFast-forward\n`;this.record(`git merge --no-edit ${source}`,out);return {output:out,conflicts:[]};
    }
    const sim=this.simulate(head,sha,{ours:'HEAD',theirs:source});
    if(!sim.conflicts.size){
      const c=this.addCommit({parents:[head,sha],author:this.me.name,email:this.me.email,date:new Date().toISOString(),message,tree:sim.tree});
      this.heads.set(this.branch!,c.sha);this.checkout(this.branch!);
      const out=`Merge made by the 'ort' strategy.\n`;this.record(`git merge --no-edit ${source}`,out);return {output:out,conflicts:[]};
    }
    // Parado no meio: o que entrou sem conflito fica preparado; os conflitos ficam na working tree.
    const keep=new Map([...this.work].filter(([p])=>!this.headTree().has(p)&&!this.index.has(p)));
    this.index=new Map([...sim.tree].filter(([p])=>!sim.conflicts.has(p)));
    for(const [p,c] of sim.conflicts)if(c.ours!==undefined)this.index.set(p,c.ours);
    this.work=new Map([...sim.tree,...keep]);
    this.conflicts=sim.conflicts;this.merging={message,source,theirs:sha};
    const list=[...sim.conflicts.keys()];
    const out=list.map(p=>`CONFLICT (content): Merge conflict in ${p}`).join('\n')+'\nAutomatic merge failed; fix conflicts and then commit the result.\n';
    this.record(`git merge --no-edit ${source}`,out,false);
    return {output:out,conflicts:list};
  }
  merge({branch,into}:{branch?:string;into?:string}={}){
    let {s,target}=this.resolveRef(branch);
    if(this.merging)throw new GitError('Já existe um merge em andamento. Conclua ou aborte primeiro.',409);
    const dest=this.destination(s,into);
    if(!dest.name)throw new GitError('Selecione uma branch (não HEAD destacado) antes do merge.');
    if(!target.remote&&target.name===dest.name)throw new GitError('Não é possível fazer merge de uma branch nela mesma.');
    const ff=this.ffInPlace(s,dest,target.sha);
    if(ff){
      const n=this.count(ff.sha,target.sha);this.heads.set(ff.name,target.sha);
      this.record(`git update-ref -m "GitBriar: fast-forward até ${target.name}" refs/heads/${ff.name} ${target.sha} ${ff.sha}`,'');
      return reply(n===1?t('{branch} avançou {n} commit até {to} (fast-forward). Você continua em {current}.',{branch:ff.name,n,to:target.name,current:s.branch||'HEAD'}):t('{branch} avançou {n} commits até {to} (fast-forward). Você continua em {current}.',{branch:ff.name,n,to:target.name,current:s.branch||'HEAD'}),{output:'',conflicts:[],into:dest.name,fastForward:true});
    }
    if(dest.name===s.branch&&this.isAncestor(this.head!,target.sha)){
      if(s.files.some(f=>!f.untracked&&this.commits.get(target.sha)!.tree.get(f.path)!==this.headTree().get(f.path)))throw GitError.raw('error: Your local changes to the following files would be overwritten by merge:\n'+s.files.map(f=>'\t'+f.path).join('\n'));
      const index=this.index,work=this.work,head=this.head!;
      this.heads.set(this.branch!,target.sha);this.checkout(this.branch!);
      for(const f of s.files)if(!f.untracked){const i=index.get(f.path),w=work.get(f.path);if(i===undefined)this.index.delete(f.path);else this.index.set(f.path,i);if(w===undefined)this.work.delete(f.path);else this.work.set(f.path,w);}
      const out=`Updating ${short(head)}..${short(target.sha)}\nFast-forward\n`;this.record(`git merge --ff-only ${target.name}`,out);
      return {output:out,conflicts:[],into:dest.name,fastForward:true};
    }
    if(s.files.some(f=>!f.untracked))throw new GitError('Faça commit das alterações locais antes do merge.',409);
    if(dest.needsCheckout||dest.remote){this.switchBranch(into!);({s,target}=this.resolveRef(branch));}
    const message=target.remote?`Merge remote-tracking branch '${target.name}'`:`Merge branch '${target.name}'`+(dest.name!=='main'&&dest.name!=='master'?` into ${dest.name}`:'');
    return {...this.mergeHere(target.sha,target.name,message),into:dest.name};
  }
  fastForward({branch,to}:{branch?:string;to?:string}={}){
    const s=this.status();
    const advanced=(n:number)=>reply(n===1?t('{branch} avançou {n} commit até {to} (fast-forward).',{branch:branch!,n,to:to!}):t('{branch} avançou {n} commits até {to} (fast-forward).',{branch:branch!,n,to:to!}));
    const local=s.branches.find(b=>!b.remote&&b.name===branch);if(!local)throw new GitError('Branch local não encontrada.');
    const target=s.branches.find(b=>b.name===to);if(!target)throw new GitError('Referência de destino não encontrada.');
    if(local.sha===target.sha)return reply(t('{branch} já está em {to}.',{branch:branch!,to:to!}));
    if(!this.isAncestor(local.sha,target.sha))throw new GitError('{branch} e {to} divergiram: não dá fast-forward. Faça merge.',409,{branch:branch!,to:to!});
    const n=this.count(local.sha,target.sha);
    if(branch===s.branch){
      if(this.merging)throw new GitError('Conclua ou aborte o merge em andamento primeiro.',409);
      this.mergeHere(target.sha,target.name,'');return advanced(n);
    }
    this.heads.set(local.name,target.sha);this.record(`git update-ref refs/heads/${local.name} ${target.sha} ${local.sha}`,'');
    return advanced(n);
  }
  abortMerge(){
    if(!this.merging)throw new GitError('Não há merge em andamento.');
    this.merging=null;this.conflicts.clear();this.checkout(this.branch!);this.record('git merge --abort','');
    return '';
  }
  // ---- Operações avançadas do menu do botão direito ----
  // A demonstração aplica cherry-pick, revert e rebase quando não há conflito; com conflito, avisa e não mexe em nada.
  private readyForRewrite(clean=true){
    if(this.merging)throw new GitError('Conclua ou aborte a operação em andamento primeiro.',409);
    if(!this.branch||!this.head)throw new GitError('Selecione uma branch (não HEAD destacado) antes.');
    if(clean&&this.files().some(f=>!f.untracked))throw new GitError('Faça commit ou stash das alterações locais antes.',409);
  }
  private commitOf(sha:unknown){if(!validSha(sha))throw new GitError('Hash inválido.');const c=this.commits.get(sha);if(!c)throw new GitError('Commit não encontrado.');return c;}
  private sameTree(a:Tree,b:Tree){return a.size===b.size&&[...a].every(([p,v])=>b.get(p)===v);}
  private noConflictsHere(){return new GitError('Na demonstração, operações que dariam conflito não são simuladas. No GitBriar instalado, você resolve os conflitos aqui mesmo.',409);}
  private applyCommit(kind:'cherry-pick'|'revert',sha?:string){
    this.readyForRewrite();
    const c=this.commitOf(sha),head=this.head!,branch=this.branch!,id=short(c.sha);
    const contained=this.isAncestor(c.sha,head);
    if(kind==='cherry-pick'&&contained)throw new GitError('O commit {sha} já está em {branch}.',409,{sha:id,branch});
    if(kind==='revert'&&!contained)throw new GitError('O commit {sha} não faz parte de {branch}: não há o que reverter.',409,{sha:id,branch});
    const parent=c.parents[0]?this.commits.get(c.parents[0])!.tree:new Map<string,string>();
    const r=kind==='revert'?this.merge3Trees(c.tree,this.headTree(),parent):this.merge3Trees(parent,this.headTree(),c.tree);
    if(r.conflicts.size)throw this.noConflictsHere();
    if(this.sameTree(r.tree,this.headTree()))throw new GitError('As mudanças do commit {sha} já estão em {branch}: nada para aplicar.',409,{sha:id,branch});
    const date=new Date().toISOString();
    const n=kind==='revert'?this.addCommit({parents:[head],author:this.me.name,email:this.me.email,date,message:`Revert "${subject(c.message)}"\n\nThis reverts commit ${c.sha}.`,tree:r.tree})
      :this.addCommit({parents:[head],author:c.author,email:c.email,date:c.date,message:c.message,tree:r.tree});
    this.heads.set(branch,n.sha);this.checkout(branch);
    this.record(kind==='revert'?`git revert --no-edit ${c.sha}`:`git cherry-pick ${c.sha}`,`[${branch} ${short(n.sha)}] ${subject(n.message)}\n`);
    return reply(kind==='revert'?t('Commit {sha} revertido em {branch}.',{sha:id,branch}):t('Commit {sha} aplicado em {branch} (cherry-pick).',{sha:id,branch}),{conflicts:[]});
  }
  cherryPick({sha}:{sha?:string}={}){return this.applyCommit('cherry-pick',sha);}
  revert({sha}:{sha?:string}={}){return this.applyCommit('revert',sha);}
  rebase({onto}:{onto?:string}={}){
    this.readyForRewrite();
    const {target}=this.resolveRef(onto);const branch=this.branch!,head=this.head!;
    if(!target.remote&&target.name===branch)throw new GitError('Não é possível fazer rebase de uma branch sobre ela mesma.');
    if(this.isAncestor(target.sha,head))return reply(t('{branch} já contém {onto}: nada para fazer.',{branch,onto:target.name}),{conflicts:[]});
    // Commits só desta branch, do mais antigo ao mais novo (pelo primeiro pai; merges ficam de fora, como no git rebase).
    const base=this.reach(target.sha),list:Commit[]=[];
    for(let id:string|undefined=head;id&&!base.has(id);id=this.commits.get(id)?.parents[0])list.unshift(this.commits.get(id)!);
    let current=target.sha;
    for(const c of list.filter(c=>c.parents.length<2)){
      const parent=c.parents[0]?this.commits.get(c.parents[0])!.tree:new Map<string,string>();
      const now=this.commits.get(current)!.tree,r=this.merge3Trees(parent,now,c.tree);
      if(r.conflicts.size)throw this.noConflictsHere();
      if(this.sameTree(r.tree,now))continue;
      current=this.addCommit({parents:[current],author:c.author,email:c.email,date:c.date,message:c.message,tree:r.tree}).sha;
    }
    this.heads.set(branch,current);this.checkout(branch);
    this.record(`git rebase ${target.name}`,`Successfully rebased and updated refs/heads/${branch}.\n`);
    return reply(t('{branch} agora está sobre {onto}.',{branch,onto:target.name}),{conflicts:[],previous:head});
  }
  reset({sha,mode='mixed',expectedHead}:{sha?:string;mode?:string;expectedHead?:string|null}={}){
    if(!mode||!['soft','mixed','hard'].includes(mode))throw new GitError('Escolha o tipo de reset.');
    this.readyForRewrite(false);
    if(expectedHead&&expectedHead!==this.head)throw new GitError('O HEAD ou os arquivos preparados mudaram. Revise o commit novamente.',409);
    const c=this.commitOf(sha),branch=this.branch!,id=short(c.sha);
    if(c.sha===this.head&&mode!=='hard')return reply(t('{branch} já está em {sha}.',{branch,sha:id}));
    this.heads.set(branch,c.sha);
    if(mode==='mixed')this.index=clone(c.tree);
    if(mode==='hard')this.checkout(branch);
    this.record(`git reset --${mode} ${c.sha}`,mode==='hard'?`HEAD is now at ${id} ${subject(c.message)}\n`:'');
    return reply(t('{branch} voltou para {sha} ({mode}).',{branch,sha:id,mode}));
  }
  renameBranch({branch,name}:{branch?:string;name?:string}={}){
    const clean=typeof name==='string'?name.trim():'';
    if(!clean||clean.length>200||clean.startsWith('-')||!validRefName(clean))throw new GitError('Nome de branch inválido para o Git (evite espaços, "..", "~", "^", ":" e "?").');
    if(!branch||!this.heads.has(branch))throw new GitError('Branch local não encontrada.');
    if(clean===branch)return reply(t('{branch} já tem esse nome.',{branch}));
    if(this.heads.has(clean))throw new GitError('A branch {name} já existe.',400,{name:clean});
    this.heads.set(clean,this.heads.get(branch)!);this.heads.delete(branch);
    const up=this.upstream.get(branch);if(up!==undefined){this.upstream.set(clean,up);this.upstream.delete(branch);}
    if(this.branch===branch)this.branch=clean;
    this.record(`git branch -m ${branch} ${clean}`,'');
    return reply(t('{branch} agora se chama {name}.',{branch,name:clean}),{branch:clean});
  }
  setUpstream({branch,upstream}:{branch?:string;upstream?:string}={}){
    if(!branch||!this.heads.has(branch))throw new GitError('Branch local não encontrada.');
    if(!upstream){this.upstream.delete(branch);this.record(`git branch --unset-upstream ${branch}`,'');return reply(t('{branch} não acompanha mais um remoto.',{branch}));}
    const name=upstream.startsWith(this.remote+'/')?upstream.slice(this.remote.length+1):'';
    if(!name||!this.remoteRefs.has(name))throw new GitError('Branch remota não encontrada.');
    this.upstream.set(branch,name);this.record(`git branch --set-upstream-to=${upstream} ${branch}`,'');
    return reply(t('{branch} agora acompanha {upstream}.',{branch,upstream}));
  }
  pushBranch({branch}:{branch?:string}={}){
    if(!branch||!this.heads.has(branch))throw new GitError('Branch local não encontrada.');
    if(this.merging)throw new GitError('Conclua o merge antes do push.',409);
    const up=this.upstream.get(branch),track=up!==undefined?this.remoteRefs.get(up):undefined,sha=this.heads.get(branch)!;
    if(track&&this.count(sha,track))throw new GitError('{upstream} tem commits que {branch} ainda não tem. Atualize {branch} antes do push.',409,{upstream:`${this.remote}/${up}`,branch});
    // Reaproveita o push da branch atual, apontando para a outra branch só durante a chamada.
    const current=this.branch;this.branch=branch;
    try{const r=this.push();return {...reply(t('{branch} enviada para {remote}.',{branch,remote:this.remote})),pushed:r.pushed};}
    finally{this.branch=current;}
  }
  resolve({path,side,content}:{path?:string;side?:string;content?:string}={}){
    if(!side||!['ours','theirs','mark','content'].includes(side))throw new GitError('Escolha como resolver o conflito.');
    const c=path?this.conflicts.get(path):undefined;
    if(!path||!c)throw new GitError('Esse arquivo não está mais em conflito. Atualize a tela.',409);
    const markers=(x:string)=>/^(<{7}|>{7})( |$)/m.test(x)||/^={7}\r?$/m.test(x);
    let value:string|undefined;
    if(side==='content'){
      if(typeof content!=='string')throw new GitError('Conteúdo inválido.');
      if(markers(content))throw new GitError('O resultado ainda contém marcadores de conflito (<<<<<<<, =======, >>>>>>>).');
      value=content;
    }else if(side==='mark'){
      value=this.work.get(path);
      if(value!==undefined&&markers(value))throw new GitError('O arquivo ainda contém marcadores de conflito (<<<<<<<, =======, >>>>>>>). Edite e salve antes de marcar como resolvido.');
    }else{value=side==='ours'?c.ours:c.theirs;this.record(`git checkout --${side} -- ${path}`,'');}
    this.conflicts.delete(path);
    if(value===undefined){this.work.delete(path);this.index.delete(path);}else{this.work.set(path,value);this.index.set(path,value);}
    this.record(`git add -A -- ${path}`,'');
    return '';
  }

  // ---- Remoto ----
  fetch(){
    const changes:string[]=[];
    for(const [name,sha] of this.server){const old=this.remoteRefs.get(name);if(old!==sha){changes.push(old?`   ${short(old)}..${short(sha)}  ${name.padEnd(16)} -> ${this.remote}/${name}`:` * [new branch]      ${name.padEnd(16)} -> ${this.remote}/${name}`);this.remoteRefs.set(name,sha);}}
    for(const name of [...this.remoteRefs.keys()])if(!this.server.has(name)){this.remoteRefs.delete(name);changes.push(` - [deleted]         (none)     -> ${this.remote}/${name}`);}
    const out=changes.length?`From ${this.url}\n${changes.join('\n')}\n`:'';
    this.lastFetch=new Date().toISOString();this.record(`git fetch --prune -- ${this.remote}`,out);
    return {output:out,changed:changes.length>0};
  }
  autoFetch({minAge=60000}:{minAge?:number}={}){
    if(this.lastFetch&&Date.now()-Date.parse(this.lastFetch)<minAge)return {skipped:'recent'};
    const audit=this.audit;const r=this.fetch();this.audit=audit; // silencioso, como no servidor real
    return {fetched:true,changed:r.changed};
  }
  pull({mode='ff'}:{mode?:string}={}){
    const s=this.status();
    if(this.merging)throw new GitError('Conclua ou aborte o merge em andamento antes do pull.',409);
    if(s.files.some(f=>!f.untracked))throw new GitError('Faça commit das alterações antes de atualizar a branch.',409);
    if(!s.upstream||!s.remote)throw new GitError('A branch precisa acompanhar um remoto. Faça push primeiro para criar o upstream.');
    this.fetch();
    const up=this.upstream.get(this.branch!)!,remoteSha=this.remoteRefs.get(up)!;
    if(mode!=='merge'&&!this.isAncestor(this.head!,remoteSha)&&!this.isAncestor(remoteSha,this.head!))throw new GitError('As branches divergiram: há commits locais e remotos. Use "Pull com merge" para integrar.',409);
    const r=this.mergeHere(remoteSha,`${this.remote}/${up}`,`Merge branch '${up}' of ${this.url}`);
    this.lastFetch=new Date().toISOString();
    return r;
  }
  private serverAccepts(name:string,sha:string){const cur=this.server.get(name);return !cur||this.isAncestor(cur,sha);}
  private rejected(name:string){
    return GitError.raw(`To ${this.url}\n ! [rejected]        ${name} -> ${name} (fetch first)\nerror: failed to push some refs to '${this.url}'\nhint: Updates were rejected because the remote contains work that you do not\nhint: have locally. Use pull before pushing again.`);
  }
  push(){
    const s=this.status();
    if(!s.branch)throw new GitError('Selecione uma branch antes do push.');
    if(this.merging)throw new GitError('Conclua o merge antes do push.',409);
    if(s.upstream&&s.behind)throw new GitError('O remoto tem commits que você ainda não tem. Faça pull antes do push.',409);
    const name=this.upstream.get(s.branch)??s.branch,head=this.head!;
    if(!this.serverAccepts(name,head)){const e=this.rejected(name);this.record(`git push -- ${this.remote} refs/heads/${s.branch}:refs/heads/${name}`,e.message,false);throw e;}
    const old=this.server.get(name);
    this.server.set(name,head);this.remoteRefs.set(name,head);
    const created=!this.upstream.has(s.branch);this.upstream.set(s.branch,name);
    const out=`To ${this.url}\n   ${old?`${short(old)}..${short(head)}  ${s.branch} -> ${name}`:` * [new branch]      ${s.branch} -> ${name}`}\n`+(created?`branch '${s.branch}' set up to track '${this.remote}/${name}'.\n`:'');
    this.record(`git push ${created?'--set-upstream ':''}-- ${this.remote} refs/heads/${s.branch}:refs/heads/${name}`,out);
    const pushed={remote:this.remote,url:this.url,ref:`refs/heads/${name}`,sha:head};
    if(old!==head)this.onPush?.(pushed);
    return {output:out,pushed};
  }

  // ---- Tags e exclusão de branches ----
  private validTagName(name:unknown){
    if(typeof name!=='string')throw new GitError('Nome de tag inválido.');
    const clean=name.trim();
    if(!clean||clean.length>200||clean.startsWith('-'))throw new GitError('Nome de tag inválido.');
    if(!validRefName(clean))throw new GitError('Nome de tag inválido para o Git (evite espaços, "..", "~", "^", ":" e "?").');
    return clean;
  }
  createTag({name,sha,message,push=false}:{name?:string;sha?:string;message?:string;push?:boolean}={}){
    const clean=this.validTagName(name);
    if(this.tags.has(clean))throw new GitError('A tag {name} já existe. Escolha outro nome (por exemplo, o próximo número).',409,{name:clean});
    if(!validSha(sha))throw new GitError('Commit da tag inválido.');
    if(!this.commits.has(sha))throw new GitError('Commit da tag não encontrado.');
    const text=(message||'').trim();
    this.tags.set(clean,{sha,message:text||undefined});
    this.record(text?`git tag -a -m ${JSON.stringify(text)} -- ${clean} ${sha}`:`git tag -- ${clean} ${sha}`,'');
    if(!push)return reply(t('Tag {name} criada (só local).',{name:clean}));
    this.serverTags.add(clean);this.record(`git push -- ${this.remote} refs/tags/${clean}`,`To ${this.url}\n * [new tag]         ${clean} -> ${clean}\n`);
    return {...reply(t('Tag {name} criada e enviada para {remote}.',{name:clean,remote:this.remote})),pushed:{remote:this.remote,url:this.url,ref:`refs/tags/${clean}`,sha}};
  }
  pushTag(name:string){
    const tag=this.tags.get(name);if(!tag)throw new GitError('Tag não encontrada.');
    this.serverTags.add(name);this.record(`git push -- ${this.remote} refs/tags/${name}`,`To ${this.url}\n * [new tag]         ${name} -> ${name}\n`);
    return {...reply(t('Tag {name} enviada para {remote}.',{name,remote:this.remote})),pushed:{remote:this.remote,url:this.url,ref:`refs/tags/${name}`,sha:tag.sha}};
  }
  deleteTag({name,local=false,remote=false}:{name?:string;local?:boolean;remote?:boolean}={}){
    if(!local&&!remote)throw new GitError('Escolha onde apagar a tag.');
    if(typeof name!=='string'||!this.tags.has(name))throw new GitError('Tag não encontrada.');
    if(remote){this.serverTags.delete(name);this.record(`git push -- ${this.remote} :refs/tags/${name}`,`To ${this.url}\n - [deleted]         ${name}\n`);}
    if(local){this.tags.delete(name);this.record(`git tag -d -- ${name}`,`Deleted tag '${name}'`);}
    return remote&&local?reply(t('Tag {name} apagada (no {remote} e local).',{name,remote:this.remote})):remote?reply(t('Tag {name} apagada (no {remote}).',{name,remote:this.remote})):reply(t('Tag {name} apagada (local).',{name}));
  }
  deleteBranch({branch,scope='local',force=false}:{branch?:string;scope?:string;force?:boolean}={}){
    if(!['local','remote','both'].includes(scope))throw new GitError('Escolha onde apagar a branch.');
    const s=this.status(),entry=s.branches.find(b=>b.name===branch);
    if(!entry||!branch)throw new GitError('Branch não encontrada.');
    let local:{name:string;sha:string}|null=null,remote:{name:string;full:string;sha:string}|null=null;
    if(entry.remote){
      const name=this.localNameOf(branch);if(!name)throw new GitError('Referência remota inválida.');
      remote={name,full:branch,sha:entry.sha};const l=this.heads.get(name);if(l)local={name,sha:l};
    }else{
      local={name:branch,sha:entry.sha};
      const up=this.upstream.get(branch)??branch,rs=this.remoteRefs.get(up);
      if(rs)remote={name:up,full:`${this.remote}/${up}`,sha:rs};
    }
    const delLocal=scope!=='remote',delRemote=scope!=='local';
    if(delLocal&&!local)throw new GitError('Não existe branch local {name}.',400,{name:entry.remote?branch.slice(branch.indexOf('/')+1):branch});
    if(delRemote&&!remote)throw new GitError('A branch {name} não existe no remoto (faça fetch se acabou de ser criada).',400,{name:branch});
    if(delLocal&&local!.name===s.branch)throw new GitError('{name} é a branch atual. Faça checkout de outra branch antes de apagá-la.',409,{name:local!.name});
    if(!force){
      const gone=new Set([...(delLocal?['h:'+local!.name]:[]),...(delRemote?['r:'+remote!.name]:[])]);
      const holders=[...[...this.heads].filter(([n])=>!gone.has('h:'+n)).map(([,v])=>v),...[...this.remoteRefs].filter(([n])=>!gone.has('r:'+n)).map(([,v])=>v)];
      for(const sha of new Set([delLocal&&local!.sha,delRemote&&remote!.sha].filter(Boolean) as string[])){
        if(!holders.some(h=>this.isAncestor(sha,h))&&!(s.head&&this.isAncestor(sha,s.head)))throw new GitError('Os commits de {name} não estão em nenhuma outra branch: apagar faria perder esse trabalho. Faça merge antes, ou marque "Apagar mesmo assim".',409,{name:branch});
      }
    }
    if(delRemote){this.server.delete(remote!.name);this.remoteRefs.delete(remote!.name);this.record(`git push -- ${this.remote} :refs/heads/${remote!.name}`,`To ${this.url}\n - [deleted]         ${remote!.name}\n`);}
    if(delLocal){this.heads.delete(local!.name);this.upstream.delete(local!.name);this.record(`git branch -D -- ${local!.name}`,`Deleted branch ${local!.name} (was ${short(local!.sha)}).`);}
    return delRemote&&delLocal?reply(t('Apagada: {remote} e {local} (local).',{remote:remote!.full,local:local!.name})):delRemote?reply(t('Apagada: {remote}.',{remote:remote!.full})):reply(t('Apagada: {local} (local).',{local:local!.name}));
  }

  // ---- Diferenças ----
  diff({path,staged=false,sha,stash=false}:{path?:string;staged?:boolean;sha?:string;stash?:boolean}){
    if(typeof path!=='string')throw new GitError('Caminho inválido.');
    if(stash){const {st}=this.stashRef(sha);const base=this.commits.get(st.base)!.tree;return fileDiff(path,base.get(path),st.work.get(path))||t('Nenhuma diferença textual neste arquivo.');}
    if(sha){
      if(!validSha(sha))throw new GitError('Hash inválido.');
      const c=this.commits.get(sha);if(!c)throw new GitError('Commit fora do histórico carregado.');
      const parent=c.parents[0]?this.commits.get(c.parents[0])!.tree:new Map<string,string>();
      return fileDiff(path,parent.get(path),c.tree.get(path));
    }
    const f=this.files().find(x=>x.path===path);if(!f)throw new GitError('Arquivo não está mais na lista de alterações.');
    if(f.conflicted){const v=this.work.get(path);return v===undefined?t('O arquivo foi removido em um dos lados do merge. Escolha a sua versão ou a versão deles.'):v;}
    if(f.untracked)return t('Arquivo novo: {name}',{name:path})+`\n\n${this.work.get(path)}`;
    const out=staged?fileDiff(path,this.headTree().get(path),this.index.get(path)):fileDiff(path,this.index.get(path),this.work.get(path));
    return out||t('Nenhuma diferença textual nesta seleção.');
  }
  commitFiles(sha:string){
    if(!validSha(sha))throw new GitError('Hash inválido.');
    const c=this.commits.get(sha);if(!c)throw new GitError('Commit fora do histórico carregado.');
    if(c.parents.length>1)return {files:[],merge:true};
    const parent=c.parents[0]?this.commits.get(c.parents[0])!.tree:new Map<string,string>();
    const files=[];
    for(const p of [...new Set([...parent.keys(),...c.tree.keys()])].sort())if(parent.get(p)!==c.tree.get(p))files.push({path:p,...countChanges(parent.get(p),c.tree.get(p)),binary:false});
    return {files,merge:false};
  }
}
