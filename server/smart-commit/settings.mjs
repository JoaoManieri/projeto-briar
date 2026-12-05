// Smart Commit · configurações (globais e por repositório), validadas campo a campo.
export const AI_DEFAULTS=Object.freeze({
 model:'deterministic',     // modelo ativo (id do catálogo ou custom:<id>)
 backend:'auto',            // auto | cpu | gpu
 threads:0,                 // 0 = automático (núcleos físicos)
 gpuLayers:-1,              // -1 = todas as camadas na GPU quando houver
 context:4096,              // tokens de contexto
 maxTokens:320,             // limite de tokens de saída por chamada
 temperature:.2,
 idleMinutes:5,             // libera o modelo da memória depois desse tempo sem uso
 timeoutSeconds:90,         // por chamada ao modelo
 lang:'auto',               // auto (histórico do repositório, senão idioma do GitBriar) | en | pt | es
 style:'auto',              // auto | conventional | plain
 body:'auto',               // auto (só com vários arquivos) | always | never
 grouping:true,             // agrupamento inteligente
 testsWithCode:false,       // testes no mesmo commit do código que testam
 autoSuggest:false,         // analisar ao abrir o painel de alterações
 useHistory:true,           // adaptar ao histórico do repositório
 maxGroups:8,
 scope:'all',               // all (staged + unstaged + novos) | staged
});
const pick=(v,list,d)=>list.includes(v)?v:d;
const int=(v,min,max,d)=>Number.isInteger(v)&&v>=min&&v<=max?v:d;
export function cleanAISettings(input,base=AI_DEFAULTS){
 const p=input&&typeof input==='object'?input:{};
 const b={...AI_DEFAULTS,...base};
 return {
  model:typeof p.model==='string'&&/^[\w.:-]{1,80}$/.test(p.model)?p.model:b.model,
  backend:pick(p.backend,['auto','cpu','gpu'],b.backend),
  threads:int(p.threads,0,256,b.threads),
  gpuLayers:int(p.gpuLayers,-1,999,b.gpuLayers),
  context:pick(p.context,[2048,4096,8192,16384,32768],b.context),
  maxTokens:int(p.maxTokens,64,2048,b.maxTokens),
  temperature:typeof p.temperature==='number'&&p.temperature>=0&&p.temperature<=1.5?Math.round(p.temperature*100)/100:b.temperature,
  idleMinutes:int(p.idleMinutes,1,120,b.idleMinutes),
  timeoutSeconds:int(p.timeoutSeconds,10,600,b.timeoutSeconds),
  lang:pick(p.lang,['auto','en','pt','es'],b.lang),
  style:pick(p.style,['auto','conventional','plain'],b.style),
  body:pick(p.body,['auto','always','never'],b.body),
  grouping:typeof p.grouping==='boolean'?p.grouping:b.grouping,
  testsWithCode:typeof p.testsWithCode==='boolean'?p.testsWithCode:b.testsWithCode,
  autoSuggest:typeof p.autoSuggest==='boolean'?p.autoSuggest:b.autoSuggest,
  useHistory:typeof p.useHistory==='boolean'?p.useHistory:b.useHistory,
  maxGroups:int(p.maxGroups,1,20,b.maxGroups),
  scope:pick(p.scope,['all','staged'],b.scope),
 };
}
// Preferências por repositório: null = segue a configuração global.
export const REPO_DEFAULTS=Object.freeze({lang:null,style:null,testsWithCode:null,useHistory:null,scope:null});
export function cleanRepoPrefs(input,base=REPO_DEFAULTS){
 const p=input&&typeof input==='object'?input:{};
 const b={...REPO_DEFAULTS,...base};
 const opt=(v,list,d)=>v===null?null:list.includes(v)?v:d;
 return {
  lang:opt(p.lang,['auto','en','pt','es'],b.lang),
  style:opt(p.style,['auto','conventional','plain'],b.style),
  testsWithCode:p.testsWithCode===null||typeof p.testsWithCode==='boolean'?p.testsWithCode:b.testsWithCode,
  useHistory:p.useHistory===null||typeof p.useHistory==='boolean'?p.useHistory:b.useHistory,
  scope:opt(p.scope,['all','staged'],b.scope),
 };
}
/** Opções efetivas do plano: global + repositório + histórico + idioma da interface. */
export function effectiveOptions(global,repo,history,uiLang='en'){
 const g={...AI_DEFAULTS,...global},r={...REPO_DEFAULTS,...repo};
 const useHistory=r.useHistory??g.useHistory;
 const style=useHistory?history?.style:null;
 const langSetting=r.lang??g.lang;
 const lang=langSetting!=='auto'?langSetting:(style?.language||uiLang||'en');
 const styleSetting=r.style??g.style;
 const commitStyle=styleSetting!=='auto'?styleSetting:style&&style.sample>=10&&style.conventional<.3?'plain':'conventional';
 return {
  lang,style:commitStyle,
  tense:style?.tense&&style.sample>=10?style.tense:lang==='en'?'imperative':'imperative',
  capitalize:!!(style&&style.sample>=10&&style.capitalized>=.6),
  body:g.body,grouping:g.grouping,testsWithCode:r.testsWithCode??g.testsWithCode,maxGroups:g.maxGroups,
  scope:r.scope??g.scope,history:useHistory?history:null,
 };
}
