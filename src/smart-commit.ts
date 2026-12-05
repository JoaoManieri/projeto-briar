// Smart Commit · tipos, chamadas ao servidor e textos dos códigos que o servidor devolve.
// O servidor analisa e executa; aqui fica só o estado da análise da aba (compartilhado entre o botão no
// painel de alterações e o painel do Smart Commit) e as traduções.
import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from './api';
import {msg,t} from './i18n';

export type CommitType='feat'|'fix'|'refactor'|'perf'|'docs'|'style'|'test'|'build'|'ci'|'chore'|'revert';
export const COMMIT_TYPES:CommitType[]=['feat','fix','refactor','perf','docs','style','test','build','ci','chore','revert'];
export type Rationale={code:string;vars:Record<string,string>};
export type Unit={id:string;type:'hunk'|'file';path:string;oldPath?:string;status?:string;lang?:string|null;oldStart?:number;newStart?:number;removed:string[];added:string[];before?:string[];after?:string[];
  additions:number;deletions:number;symbol?:{name:string;kind:string}|null;binary?:boolean;link?:string|null;reason?:string|null;truncated?:boolean;
  class:{type:CommitType;confidence:number;kind:string;signals:string[]}};
export type Group={id:string;name:string;type:CommitType;scope:string|null;subject:string;body:string;units:string[];rationale:Rationale[];dependsOn:string[];order:number;
  uncertainty:'low'|'medium'|'high';confidence:number;ambiguous:string[];splitFile:boolean;selected:boolean;source:'rules'|'ai'};
export type Plan={summary:{files:number;units:number;additions:number;deletions:number;groups:number};groups:Group[];excluded:string[];dependencies:{from:string;to:string;kind:string;detail?:Record<string,string>}[];summaryText?:string};
export type Engine={kind:'ai'|'deterministic';model:{id:string;name:string}|null;fallback:string[];calls?:number;failures?:number;cached?:boolean;loadMs?:number;detail?:string;suspicious?:string[];timings?:{ttftMs:number;totalMs:number;tokens:number;tokensPerSecond:number}[]};
export type Analysis={snapshotId:string;scope:'all'|'staged';head:string|null;files:{path:string;oldPath?:string;status:string;splittable:boolean;reason?:string|null;binary?:boolean}[];notes:{path:string;reason:string}[];
  empty?:boolean;units:Unit[];plan:Plan|null;engine:Engine;options?:{lang:string;style:string;grouping:boolean;testsWithCode:boolean};
  history?:{sample:number;conventional:number;language:string|null;scopes:string[]}|null;revert?:{subject:string}|null};
export type Progress={running:boolean;stage?:string;done?:number|null;total?:number|null};
export type ExecResult={done:{id:string;sha:string;subject:string}[];failed:{id:string;error:string}|null;warnings:{code:string;vars:Record<string,string>}[];head:string|null;remaining:string[];committed:string[]};

export const STAGES:Record<string,string>={
  snapshot:msg('Lendo as alterações…'),history:msg('Lendo o histórico do repositório…'),plan:msg('Agrupando as alterações…'),
  'loading-model':msg('Carregando o modelo local…'),'ai-grouping':msg('O modelo está revisando os grupos…'),'ai-messages':msg('O modelo está escrevendo as mensagens…'),
};
export const TYPE_LABEL:Record<CommitType,string>={feat:msg('Funcionalidade'),fix:msg('Correção'),refactor:msg('Refatoração'),perf:msg('Desempenho'),docs:msg('Documentação'),style:msg('Formatação'),test:msg('Testes'),build:msg('Build e dependências'),ci:'CI',chore:msg('Manutenção'),revert:msg('Reversão')};

// Por que as alterações ficaram juntas (códigos do planejador; arestas do grafo de relações).
const RATIONALE:Record<string,string>={
  adjacent:msg('Trechos vizinhos em {file}'),
  'import-use':msg('Import e o código que o usa em {file}'),
  'same-symbol':msg('Mesma função ou classe ({symbol})'),
  near:msg('Trechos próximos em {file}'),
  'same-file':msg('Mesmo arquivo ({file})'),
  'uses-symbol':msg('Usa {symbol}, alterado em outro trecho (relação sintática suspeita)'),
  imports:msg('Importa {file}'),
  'shared-string':msg('Mesmo texto literal em arquivos diferentes'),
  companion:msg('Arquivo gerado junto com {file}'),
  lockfile:msg('Lockfile acompanha {file}'),
  'header-source':msg('Cabeçalho e implementação ({file})'),
  'test-of':msg('Teste de {file}'),
  cochange:msg('{a} e {b} costumam mudar juntos no histórico'),
  'same-scope':msg('Mesma área ({scope}) e mesmo tipo'),
  'merged-cycle':msg('Dependência circular: os grupos foram unidos'),
  'merged-limit':msg('Unido para respeitar o limite de commits'),
  'single-unit':msg('Alteração isolada'),
  'same-type':msg('Mesmo tipo de alteração'),
  'split-file':msg('Parte de {file}: o resto vai em outro commit'),
  'grouping-disabled':msg('Agrupamento inteligente desligado'),
  revert:msg('Desfaz o último commit ({subject})'),
  'ai-type':msg('A IA mudou o tipo de {from} para {to}'),
  'injection-suspected':msg('O conteúdo tem texto que parece instrução para a IA: tratado só como dado, revise'),
};
export function rationaleText(r:Rationale){
  if(r.code==='ai')return t('IA: {text}',{text:r.vars.text||''});
  const s=RATIONALE[r.code];return s?t(s,r.vars):r.code;
}
const SIGNALS:Record<string,string>={
  'test-file':msg('arquivo de teste'),'docs-file':msg('documentação'),'ci-file':msg('configuração de CI'),lockfile:'lockfile','generated-file':msg('arquivo gerado'),
  'companion-file':msg('arquivo auxiliar'),'version-bump':msg('versão alterada'),'deps-changed':msg('dependências alteradas'),'build-file':msg('arquivo de build'),
  whitespace:msg('só espaços'),'i18n-file':msg('traduções'),'asset-file':msg('recurso (asset)'),'config-file':msg('configuração'),comment:msg('só comentários'),
  'import-only':msg('só imports'),'new-symbol':msg('declaração nova'),'removed-symbol':msg('declaração removida'),signature:msg('assinatura alterada'),imports:msg('imports alterados'),
  'perf-pattern':msg('padrão de desempenho'),'fix-pattern':msg('padrão de correção'),'rename-pattern':msg('renomeação'),'large-addition':msg('adição grande'),
  renamed:msg('renomeado'),'new-file':msg('arquivo novo'),'deleted-file':msg('arquivo apagado'),'mode-change':msg('permissão alterada'),binary:msg('binário'),revert:msg('reversão'),
};
export const signalText=(s:string)=>SIGNALS[s]?t(SIGNALS[s]):s;
// Por que o arquivo vai inteiro (não pode ser dividido em trechos).
const ATOMIC:Record<string,string>={
  added:msg('arquivo novo'),deleted:msg('arquivo apagado'),renamed:msg('renomeado'),binary:msg('binário'),mode:msg('permissão alterada'),special:msg('link ou tipo especial'),
  'many-hunks':msg('trechos demais'),large:msg('grande demais para dividir'),filtered:msg('filtros do Git (fim de linha, LFS…)'),unverified:msg('não deu para conferir os trechos'),
  unreadable:msg('não deu para ler'),outside:msg('caminho fora do repositório'),missing:msg('arquivo sumiu durante a análise'),typechange:msg('tipo do arquivo mudou'),
};
export const atomicText=(r?:string|null)=>r&&ATOMIC[r]?t(ATOMIC[r]):r||'';
const FALLBACK:Record<string,string>={
  'model-error:runtime-missing':msg('o runtime llama.cpp não está instalado'),'model-error:model-missing':msg('o modelo não está baixado'),'model-error:model-unavailable':msg('o modelo não roda nesta versão'),
  'model-error:runtime-exit':msg('o runtime fechou ao carregar o modelo'),'model-error:timeout':msg('o modelo demorou demais para carregar'),
  'grouping-too-large':msg('alterações demais para a IA revisar os grupos'),
};
export function fallbackText(code:string){
  if(FALLBACK[code])return t(FALLBACK[code]);
  const [kind,detail]=code.split(':');
  if(kind==='grouping-invalid')return t('agrupamento da IA recusado na validação ({detail})',{detail:detail||'?'});
  if(kind==='grouping-error')return t('erro ao revisar os grupos ({detail})',{detail:detail||'?'});
  if(kind==='message-invalid')return t('mensagem da IA recusada na validação ({detail})',{detail:detail||'?'});
  if(kind==='message-error')return t('erro ao escrever uma mensagem ({detail})',{detail:detail||'?'});
  if(kind==='model-error')return t('o modelo não pôde ser usado ({detail})',{detail:detail||'?'});
  return code;
}
export function warningText(w:{code:string;vars:Record<string,string>}){
  if(w.code==='index-simplified')return t('{path}: o stage desse arquivo foi simplificado (estava parcialmente preparado e conflitou com os commits).',{path:w.vars.path||''});
  if(w.code==='index-update-failed')return t('Os commits foram criados, mas a área de stage não pôde ser atualizada: {error}',{error:w.vars.error||''});
  return w.code;
}

/** Diff unificado de uma unidade (para o DiffCode). */
export function unitDiff(u:Unit){
  if(u.type==='file'&&!u.added.length&&!u.removed.length)return '';
  const ctx=(l:string[]=[])=>l.map(x=>' '+x);
  const os=Math.max(1,(u.oldStart||1)-(u.before?.length||0)),ns=Math.max(1,(u.newStart||1)-(u.before?.length||0));
  const ol=(u.before?.length||0)+u.removed.length+(u.after?.length||0),nl=(u.before?.length||0)+u.added.length+(u.after?.length||0);
  return [`@@ -${os},${ol} +${ns},${nl} @@${u.symbol?' '+u.symbol.name:''}`,...ctx(u.before),...u.removed.map(x=>'-'+x),...u.added.map(x=>'+'+x),...ctx(u.after),...(u.truncated?['\\ '+t('(trecho cortado na prévia)')]:[])].join('\n');
}
/** Troca o prefixo Conventional Commits de um resumo (tipo e escopo) mantendo o texto. */
export function withPrefix(subject:string,type:string,scope:string|null,conventional:boolean){
  const m=/^([a-z]+)(\([^)]*\))?(!)?:\s*/.exec(subject);
  if(!m&&!conventional)return subject;
  const text=m?subject.slice(m[0].length):subject;
  return `${type}${scope?`(${scope})`:''}${m?.[3]||''}: ${text}`;
}

/** Estado da análise da aba: um por repositório, guardado no App para o botão e o painel. */
export function useSmartCommit(root:string){
  const [analysis,setAnalysis]=useState<Analysis|null>(null);
  const [progress,setProgress]=useState<Progress|null>(null);
  const [error,setError]=useState('');
  const ctrl=useRef<AbortController|null>(null);
  useEffect(()=>()=>ctrl.current?.abort(),[]);
  const analyze=useCallback(async(o:{regenerate?:boolean;scope?:'all'|'staged'}={})=>{
    ctrl.current?.abort();const c=new AbortController();ctrl.current=c;
    setError('');setProgress({running:true,stage:'snapshot'});
    const poll=setInterval(()=>{api('smart-commit/progress',undefined,undefined,root).then((p:Progress)=>{if(!c.signal.aborted&&p.running)setProgress(p);}).catch(()=>{});},500);
    try{const r=await api('smart-commit/analyze',o,c.signal,root) as Analysis;if(!c.signal.aborted)setAnalysis(r);return r;}
    catch(e){if(!c.signal.aborted)setError((e as Error).message);return null;}
    finally{clearInterval(poll);if(ctrl.current===c){ctrl.current=null;setProgress(null);}}
  },[root]);
  const cancel=useCallback(()=>{ctrl.current?.abort();ctrl.current=null;setProgress(null);void api('smart-commit/cancel',{},undefined,root).catch(()=>{});},[root]);
  const discard=useCallback(()=>{ctrl.current?.abort();ctrl.current=null;setProgress(null);setAnalysis(null);setError('');void api('smart-commit/discard',{},undefined,root).catch(()=>{});},[root]);
  return {analysis,setAnalysis,progress,error,setError,analyze,cancel,discard};
}
export type SmartCommitState=ReturnType<typeof useSmartCommit>;
