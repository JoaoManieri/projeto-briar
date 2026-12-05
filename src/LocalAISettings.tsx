// Configurações › IA local (Smart Commit): hardware detectado, runtime llama.cpp, modelos (baixar, usar,
// remover, importar, benchmark) e as opções de inferência e de mensagens. Nada é baixado sem um clique
// confirmado aqui; o modo determinístico funciona sempre, com ou sem modelo.
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Ban,BadgeCheck,ChevronDown,Cpu,Download,ExternalLink,FlaskConical,FolderOpen,Gauge,HardDrive,LoaderCircle,LockKeyhole,MemoryStick,MonitorCog,RefreshCw,Sparkles,Star,Trash2,X} from 'lucide-react';
import {createPortal} from 'react-dom';
import {api} from './api';
import {msg,t,tx} from './i18n';

type Settings={model:string;backend:'auto'|'cpu'|'gpu';threads:number;gpuLayers:number;context:number;maxTokens:number;temperature:number;idleMinutes:number;timeoutSeconds:number;
  lang:'auto'|'en'|'pt'|'es';style:'auto'|'conventional'|'plain';body:'auto'|'always'|'never';grouping:boolean;testsWithCode:boolean;autoSuggest:boolean;useHistory:boolean;maxGroups:number;scope:'all'|'staged'};
type DownloadView={state:'queued'|'downloading'|'verifying'|'installing'|'done'|'error'|'cancelled';received:number;total:number;speed:number;error:string|null};
type Bench={ok:boolean;samples:number;validity:number;accuracy:number;ttftMs:number|null;tokensPerSecond:number|null;totalMs:number;loadMs:number;memory:number|null;backend:string;date:string;devices:string[]};
type Model={id:string;name:string;provider:'none'|'llama'|'onnx'|'custom';params:string|null;format:string|null;quant:string|null;size:number;memory:number;context:number|null;capabilities:string[];license:string|null;licenseUrl:string|null;
  status:'stable'|'experimental'|'unavailable'|'custom';unavailable:string|null;source:string|null;description:string|null;path:string|null;architecture:string|null;compatibility:string|null;
  installed:boolean;download:DownloadView|null;hardware:'ok'|'tight'|'insufficient';benchmark:Bench|null;active:boolean};
type Hardware={cpu:{model:string;cores:number;threads:number;arch:string;speed:number|null};memory:{total:number;free:number};gpus:{name:string;vendor:string;vram:number|null;freeVram:number|null}[];platform:string;os:string;backends:{cpu:boolean;cuda:boolean;vulkan:boolean;metal:boolean}};
export type LocalAIView={hardware:Hardware|null;settings:Settings;models:Model[];active:string;recommendation:{id:string;reason:string}|null;
  runtime:{tag:string;installed:boolean;info:{binary:string;variant:string;version:string|null;devices:{name:string;memory:number|null;backend:string}[];custom:boolean}|null;variants:{id:string;accel:string;size:number}[];recommended:string|null;download:DownloadView|null;supported:boolean};
  loaded:{model:string;pid:number|null;loadMs:number|null}|null;benchmarking:string[]};
type RepoPrefs={lang:Settings['lang']|null;style:Settings['style']|null;testsWithCode:boolean|null;useHistory:boolean|null;scope:Settings['scope']|null};

// Unidades decimais (MB = 10⁶ bytes), como os sites dos modelos e do runtime mostram os tamanhos.
const gb=(n:number|null|undefined)=>n?n>=1e9?`${(n/1e9).toFixed(n>=1e10?0:2)} GB`:`${Math.round(n/1e6)} MB`:'—';
const DESCRIPTIONS:Record<string,string>={
  rules:msg('Regras, estrutura do código e histórico do repositório. Rápido, previsível e sempre disponível; é o fallback de todos os modelos.'),
  t5:msg('Modelo pequeno treinado para mensagens de commit. Só gera mensagens (não agrupa). Publicado apenas em safetensors: precisa de um runtime ONNX que esta versão do GitBriar ainda não traz.'),
  'qwen-0.5b':msg('Modelo de código leve. Escreve as mensagens e revisa o tipo de cada commit; o agrupamento continua com as regras.'),
  'qwen-1.5b':msg('Modelo de código maior. Também revisa o agrupamento, sempre validado pelo GitBriar antes de valer.'),
};
const CAPS:Record<string,string>={messages:msg('mensagens'),classification:msg('classificação'),grouping:msg('agrupamento')};
const REASONS:Record<string,string>={benchmark:msg('pelo resultado do benchmark neste computador'),gpu:msg('a GPU tem memória para ele'),'cpu-strong':msg('o processador e a memória dão conta'),'cpu-modest':msg('cabe com folga na memória'),'low-memory':msg('pouca memória livre para um modelo')};
const DL_ERRORS:Record<string,string>={'disk-space':msg('sem espaço em disco'),checksum:msg('o arquivo baixado não confere (checksum)'),size:msg('tamanho diferente do esperado'),http:msg('o servidor recusou o download'),download:msg('falha no download')};
const dlError=(e:string|null)=>e?(DL_ERRORS[e]?t(DL_ERRORS[e]):e):'';

function Switch({on,onChange,label}:{on:boolean;onChange:(v:boolean)=>void;label:string}){
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on?'on':''}`} onClick={()=>onChange(!on)}><span/></button>;
}
function Row({title,desc,children}:{title:ReactNode;desc?:ReactNode;children?:ReactNode}){
  return <div className="set-row"><div className="set-text"><b>{title}</b>{desc&&<span>{desc}</span>}</div>{children&&<div className="set-control">{children}</div>}</div>;
}
function Seg<T extends string|number>({value,options,onChange,label}:{value:T;options:[T,ReactNode][];onChange:(v:T)=>void;label:string}){
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v,text])=><button key={String(v)} type="button" role="radio" aria-checked={value===v} className={value===v?'on':''} onClick={()=>{if(value!==v)onChange(v);}}>{text}</button>)}</div>;
}
function Num({value,min,max,step=1,onChange,label}:{value:number;min:number;max:number;step?:number;onChange:(v:number)=>void;label:string}){
  const [text,setText]=useState(String(value));useEffect(()=>setText(String(value)),[value]);
  const commit=()=>{const n=Number(text);if(Number.isFinite(n)&&n>=min&&n<=max&&n!==value)onChange(step<1?n:Math.round(n));else setText(String(value));};
  return <input className="set-input sc-num" type="number" min={min} max={max} step={step} aria-label={label} value={text} onChange={e=>setText(e.target.value)} onBlur={commit} onKeyDown={e=>{if(e.key==='Enter')(e.target as HTMLInputElement).blur();}}/>;
}
function Bar({d}:{d:DownloadView}){
  const pct=d.total?Math.min(100,Math.round(d.received/d.total*100)):0;
  return <div className="ai-progress"><div className="ai-bar"><span style={{width:pct+'%'}}/></div><span className="muted small">{d.state==='verifying'?t('Conferindo o checksum…'):d.state==='installing'?t('Instalando…'):d.state==='queued'?t('Na fila…'):`${pct}% · ${gb(d.received)} / ${gb(d.total)}${d.speed?` · ${gb(d.speed)}/s`:''}`}</span></div>;
}

export function LocalAISection({repo}:{repo:{root:string;name:string}|null}){
  const [view,setView]=useState<LocalAIView|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState<string|null>(null);
  const [ask,setAsk]=useState<{kind:'model'|'runtime'|'remove';id:string}|null>(null);
  const [details,setDetails]=useState<string|null>(null);
  const [advanced,setAdvanced]=useState(false);
  const [variant,setVariant]=useState('');
  const [importPath,setImportPath]=useState(''),[runtimePath,setRuntimePath]=useState('');
  const [prefs,setPrefs]=useState<RepoPrefs|null>(null);
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);

  const load=()=>api('local-ai').then((v:LocalAIView)=>{if(alive.current)setView(v);}).catch(e=>setError((e as Error).message));
  useEffect(()=>{void load();},[]);
  useEffect(()=>{setPrefs(null);if(repo)api('smart-commit/repo-prefs',undefined,undefined,repo.root).then(setPrefs).catch(()=>{});},[repo?.root]);
  // Enquanto houver download em andamento, acompanha o progresso.
  const downloading=!!view&&(view.models.some(m=>m.download&&['queued','downloading','verifying'].includes(m.download.state))||(!!view.runtime.download&&['queued','downloading','verifying','installing'].includes(view.runtime.download.state)));
  useEffect(()=>{if(!downloading)return;const timer=setInterval(()=>void load(),700);return()=>clearInterval(timer);},[downloading]);
  useEffect(()=>{if(view&&!variant)setVariant(view.runtime.recommended||view.runtime.variants[0]?.id||'');},[view,variant]);

  async function run(key:string,route:string,body:object={}){
    setBusy(key);setError('');
    try{const r=await api('local-ai/'+route,body);setView(r.view||r);return r;}
    catch(e){setError((e as Error).message);return null;}
    finally{if(alive.current)setBusy(null);}
  }
  const set=(patch:Partial<Settings>)=>run('settings','settings',patch);
  async function setRepo(patch:Partial<RepoPrefs>){if(!repo)return;try{setPrefs(await api('smart-commit/repo-prefs',{...prefs,...patch},undefined,repo.root));}catch(e){setError((e as Error).message);}}
  async function pick(kind:'gguf'|'runtime'){const p=await window.briar?.pickFile?.({kind});if(p)(kind==='gguf'?setImportPath:setRuntimePath)(p);}

  if(!view)return <><h2>{t('IA local')}</h2><p className="set-note">{error||<><LoaderCircle size={12} className="spinning"/> {t('Detectando o hardware…')}</>}</p></>;
  const s=view.settings,hw=view.hardware,rec=view.recommendation;
  const gpu=hw?.gpus[0];
  const askModel=ask?view.models.find(m=>m.id===ask.id):null;
  const variantInfo=view.runtime.variants.find(v=>v.id===variant);
  const accelName=(a:string)=>a==='cpu'?'CPU':a==='vulkan'?'Vulkan':a==='cuda'?'CUDA':a==='metal'?'Metal':a;

  const card=(icon:ReactNode,title:string,main:ReactNode,sub:ReactNode)=><div className="ai-hw"><span className="ai-hw-icon">{icon}</span><div><span className="ai-hw-title">{title}</span><b>{main}</b><span className="muted small">{sub}</span></div></div>;
  const modelCard=(m:Model)=>{
    const recommended=rec?.id===m.id,dl=m.download,active=m.active,running=dl&&['queued','downloading','verifying'].includes(dl.state);
    const canUse=m.installed&&m.status!=='unavailable'&&(m.provider==='none'||view.runtime.installed);
    return <div key={m.id} className={`ai-model ${active?'active':''}`}>
      <div className="ai-model-head">
        <span className="ai-model-icon">{m.provider==='none'?<Sparkles size={16}/>:<Cpu size={16}/>}</span>
        <div className="ai-model-title"><b>{m.name}</b>
          <span className="muted small">{[m.params,m.format,m.quant,m.size?gb(m.size):null].filter(Boolean).join(' · ')||t('Sem download')}</span></div>
        <span className="grow"/>
        {active&&<span className="sc-badge ai"><BadgeCheck size={11}/>{t('Em uso')}</span>}
        {recommended&&!active&&<span className="sc-badge rec" title={t(REASONS[rec!.reason]||rec!.reason)}><Star size={11}/>{t('Recomendado')}</span>}
        {m.status==='experimental'&&<span className="sc-badge warn" title={t('Funciona com o GitBriar, mas a qualidade das sugestões ainda está em avaliação.')}><FlaskConical size={11}/>{t('Experimental')}</span>}
        {m.status==='unavailable'&&<span className="sc-badge off"><Ban size={11}/>{t('Indisponível')}</span>}
        {m.status==='custom'&&<span className="sc-badge">{t('Importado')}</span>}
      </div>
      <p className="ai-model-desc">{m.description&&DESCRIPTIONS[m.description]?t(DESCRIPTIONS[m.description]):m.path||''}</p>
      <div className="ai-model-meta">
        {m.capabilities.map(c=><span key={c} className="chip-mini">{t(CAPS[c]||c)}</span>)}
        {m.memory>0&&<span className={`chip-mini hw-${m.hardware}`} title={t('Memória estimada para rodar com o contexto configurado')}>{t('~{size} de memória',{size:gb(m.memory)})}{m.hardware==='tight'?' · '+t('apertado'):m.hardware==='insufficient'?' · '+t('insuficiente'):''}</span>}
        {m.compatibility==='untested'&&<span className="chip-mini hw-tight">{t('arquitetura não testada ({arch})',{arch:m.architecture||'?'})}</span>}
        {m.license&&(m.licenseUrl?<a className="chip-mini link" href={m.licenseUrl} target="_blank" rel="noreferrer">{t('Licença {name}',{name:m.license})}<ExternalLink size={10}/></a>:<span className="chip-mini">{t('Licença {name}',{name:m.license})}</span>)}
      </div>
      {dl&&running&&<Bar d={dl}/>}
      {dl?.state==='error'&&<p className="ai-error">{t('Download falhou: {error}',{error:dlError(dl.error)})}</p>}
      {m.benchmark&&<div className="ai-bench">
        <span><Gauge size={12}/>{m.benchmark.tokensPerSecond!=null?t('{n} tokens/s',{n:m.benchmark.tokensPerSecond}):'—'}</span>
        <span>{t('1ª resposta em {n} ms',{n:m.benchmark.ttftMs??'—'})}</span>
        <span>{t('carrega em {n} s',{n:(m.benchmark.loadMs/1000).toFixed(1)})}</span>
        {m.benchmark.memory&&<span>{t('{size} de RAM',{size:gb(m.benchmark.memory)})}</span>}
        <span title={t('Respostas no formato pedido (JSON válido)')}>{t('válidas: {n}%',{n:Math.round(m.benchmark.validity*100)})}</span>
        <span title={t('Tipo de commit certo nos {n} exemplos fixos (amostra pequena: indicação, não garantia)',{n:m.benchmark.samples})}>{t('tipo certo: {n}%',{n:Math.round(m.benchmark.accuracy*100)})}</span>
      </div>}
      {details===m.id&&<dl className="ai-details">
        {m.source&&<><dt>{t('Origem')}</dt><dd><a href={m.source} target="_blank" rel="noreferrer">{m.source}</a></dd></>}
        {m.path&&<><dt>{t('Arquivo')}</dt><dd><code>{m.path}</code></dd></>}
        {m.context&&<><dt>{t('Contexto máximo')}</dt><dd>{m.context.toLocaleString()} tokens</dd></>}
        {m.unavailable==='needs-onnx'&&<><dt>{t('Situação')}</dt><dd>{t('Aguardando suporte a ONNX Runtime no GitBriar.')}</dd></>}
        {m.benchmark&&<><dt>{t('Benchmark')}</dt><dd>{t('{date} · backend {backend}{devices}',{date:new Date(m.benchmark.date).toLocaleString(),backend:m.benchmark.backend,devices:m.benchmark.devices.length?' · '+m.benchmark.devices.join(', '):''})}</dd></>}
      </dl>}
      <div className="ai-model-actions">
        {m.provider!=='none'&&m.provider!=='custom'&&m.status!=='unavailable'&&!m.installed&&!running&&<button className="btn primary xs" disabled={!!busy} onClick={()=>setAsk({kind:'model',id:m.id})}><Download size={12}/>{t('Baixar ({size})',{size:gb(m.size)})}</button>}
        {running&&<button className="btn ghost xs" onClick={()=>void run('cancel:'+m.id,'model/cancel',{id:m.id})}><X size={12}/>{t('Cancelar')}</button>}
        {canUse&&!active&&<button className="btn primary xs" disabled={!!busy} onClick={()=>void run('select:'+m.id,'model/select',{id:m.id})}><BadgeCheck size={12}/>{t('Usar')}</button>}
        {m.installed&&m.provider!=='none'&&!view.runtime.installed&&<span className="muted small">{t('Instale o runtime acima para usar.')}</span>}
        {m.installed&&m.provider!=='none'&&view.runtime.installed&&<button className="btn ghost xs" disabled={!!busy||view.benchmarking.length>0} onClick={()=>void run('bench:'+m.id,'model/benchmark',{id:m.id})}>{busy==='bench:'+m.id?<><LoaderCircle size={12} className="spinning"/>{t('Medindo…')}</>:<><Gauge size={12}/>{t('Benchmark')}</>}</button>}
        {m.provider!=='none'&&(m.installed||m.status==='custom')&&<button className="btn ghost xs" disabled={!!busy} onClick={()=>setAsk({kind:'remove',id:m.id})}><Trash2 size={12}/>{m.provider==='custom'?t('Tirar da lista'):t('Remover')}</button>}
        <button className="btn ghost xs" onClick={()=>setDetails(details===m.id?null:m.id)}>{details===m.id?t('Menos'):t('Detalhes')}</button>
      </div>
    </div>;
  };

  const repoSel=<K extends keyof RepoPrefs>(k:K,options:[NonNullable<RepoPrefs[K]>,string][],label:string)=>
    <select className="set-input" aria-label={label} value={prefs?.[k]===null||prefs?.[k]===undefined?'':String(prefs[k])} onChange={e=>{const v=e.target.value;const opt=options.find(([o])=>String(o)===v);void setRepo({[k]:opt?opt[0]:null} as Partial<RepoPrefs>);}}>
      <option value="">{t('Igual à configuração geral')}</option>{options.map(([o,l])=><option key={String(o)} value={String(o)}>{l}</option>)}
    </select>;
  const langOptions:[Settings['lang'],string][]=[['auto',t('Automático (histórico do repositório)')],['en','English'],['pt','Português'],['es','Español']];
  const styleOptions:[Settings['style'],string][]=[['auto',t('Automático (histórico)')],['conventional','Conventional Commits'],['plain',t('Mensagem livre')]];

  return <>
    <h2 className="ai-title">{t('IA local')} <span className="sc-badge local"><LockKeyhole size={11}/>{t('100% local')}</span></h2>
    <p className="set-lead">{t('O motor do Smart Commit. A análise roda neste computador: nenhum código vai para a nuvem, não precisa de chave de API e nada é baixado sem você pedir. Sem modelo, as sugestões vêm das regras determinísticas.')}</p>

    <h3>{t('Hardware detectado')} <button className="icon-btn ai-refresh" title={t('Detectar de novo')} aria-label={t('Detectar de novo')} disabled={!!busy} onClick={()=>void run('hw','hardware/refresh')}><RefreshCw size={12} className={busy==='hw'?'spinning':''}/></button></h3>
    {hw?<div className="ai-hw-grid">
      {card(<Cpu size={16}/>,t('Processador'),hw.cpu.model,t('{cores} núcleos · {threads} threads · {arch}',{cores:hw.cpu.cores,threads:hw.cpu.threads,arch:hw.cpu.arch}))}
      {card(<MemoryStick size={16}/>,t('Memória'),gb(hw.memory.total),t('{free} livres',{free:gb(hw.memory.free)}))}
      {card(<MonitorCog size={16}/>,t('Gráficos'),gpu?gpu.name:t('Nenhuma GPU dedicada'),gpu?.vram?t('{vram} de VRAM',{vram:gb(gpu.vram)})+(gpu.freeVram?' · '+t('{free} livres',{free:gb(gpu.freeVram)}):''):t('usa a CPU'))}
      {card(<HardDrive size={16}/>,t('Backend'),[hw.backends.cuda&&'CUDA',hw.backends.vulkan&&'Vulkan',hw.backends.metal&&'Metal'].filter(Boolean).join(' · ')||'CPU',view.loaded?t('Modelo carregado: {name}',{name:view.models.find(m=>m.id===view.loaded!.model)?.name||view.loaded.model}):t('Nenhum modelo carregado'))}
    </div>:<p className="set-note">{t('Não deu para detectar o hardware.')}</p>}
    {rec&&<p className="set-note"><Star size={12}/><span>{tx('Recomendado para este computador: <b>{name}</b> ({why}). A recomendação não baixa nem ativa nada.',{name:view.models.find(m=>m.id===rec.id)?.name||rec.id,why:t(REASONS[rec.reason]||rec.reason)})}</span></p>}

    <h3>{t('Runtime (llama.cpp)')}</h3>
    <div className="set-group pad">
      {view.runtime.installed&&view.runtime.info?<div className="ai-runtime">
        <div className="set-text"><b>{view.runtime.info.custom?t('llama-server próprio'):t('llama.cpp {tag} · {accel}',{tag:view.runtime.tag,accel:accelName(view.runtime.variants.find(v=>v.id===view.runtime.info!.variant)?.accel||'cpu')})}</b>
          <span>{view.runtime.info.version||''}{view.runtime.info.devices.length?' · '+view.runtime.info.devices.map(d=>`${d.name}${d.memory?` (${gb(d.memory)})`:''}`).join(', '):' · '+t('só CPU')}</span>
          {view.runtime.info.custom&&<span><code>{view.runtime.info.binary}</code></span>}</div>
        <button className="btn ghost xs" disabled={!!busy} onClick={()=>void run('rt-rm','runtime/remove')}><Trash2 size={12}/>{view.runtime.info.custom?t('Desvincular'):t('Remover')}</button>
      </div>:<>
        <p className="set-note">{t('Os modelos GGUF rodam no llama-server do projeto llama.cpp (licença MIT). Ele não vem no instalador do GitBriar: baixe a versão para o seu sistema ou aponte um llama-server que você já tenha.')}</p>
        {view.runtime.supported?<div className="ai-runtime-actions">
          <select className="set-input" value={variant} onChange={e=>setVariant(e.target.value)} aria-label={t('Variante do runtime')}>{view.runtime.variants.map(v=><option key={v.id} value={v.id}>{accelName(v.accel)} · {gb(v.size)}{v.id===view.runtime.recommended?' · '+t('recomendado'):''}</option>)}</select>
          {view.runtime.download&&['queued','downloading','verifying','installing'].includes(view.runtime.download.state)
            ?<button className="btn ghost xs" onClick={()=>void run('rt-cancel','runtime/cancel')}><X size={12}/>{t('Cancelar')}</button>
            :<button className="btn primary xs" disabled={!!busy||!variant} onClick={()=>setAsk({kind:'runtime',id:variant})}><Download size={12}/>{t('Instalar ({size})',{size:gb(variantInfo?.size||0)})}</button>}
        </div>:<p className="set-note">{t('Não há runtime pronto para este sistema. Use um llama-server compilado por você.')}</p>}
        {view.runtime.download&&['queued','downloading','verifying','installing'].includes(view.runtime.download.state)&&<Bar d={view.runtime.download}/>}
        {view.runtime.download?.state==='error'&&<p className="ai-error">{t('Instalação falhou: {error}',{error:dlError(view.runtime.download.error)})}</p>}
        <div className="ai-path-row">
          <input className="set-input" value={runtimePath} onChange={e=>setRuntimePath(e.target.value)} placeholder={t('/caminho/para/llama-server')} spellCheck={false} aria-label={t('Caminho do llama-server')}/>
          {window.briar?.pickFile&&<button className="btn ghost xs" onClick={()=>void pick('runtime')}><FolderOpen size={12}/>{t('Escolher…')}</button>}
          <button className="btn ghost xs" disabled={!!busy||!runtimePath.trim()} onClick={()=>void run('rt-custom','runtime/custom',{path:runtimePath.trim()}).then(r=>{if(r)setRuntimePath('');})}>{t('Usar este')}</button>
        </div>
      </>}
    </div>

    <h3>{t('Modelos')}</h3>
    <div className="ai-models">{view.models.map(modelCard)}</div>
    <div className="set-group pad ai-import">
      <div className="set-text"><b>{t('Importar modelo GGUF')}</b><span>{t('Um arquivo .gguf de modelo de chat/instrução. O GitBriar confere o formato e a arquitetura; o arquivo fica onde está.')}</span></div>
      <div className="ai-path-row">
        <input className="set-input" value={importPath} onChange={e=>setImportPath(e.target.value)} placeholder={t('/caminho/para/modelo.gguf')} spellCheck={false} aria-label={t('Caminho do modelo GGUF')}/>
        {window.briar?.pickFile&&<button className="btn ghost xs" onClick={()=>void pick('gguf')}><FolderOpen size={12}/>{t('Escolher…')}</button>}
        <button className="btn ghost xs" disabled={!!busy||!importPath.trim()} onClick={()=>void run('import','model/import',{path:importPath.trim()}).then(r=>{if(r)setImportPath('');})}>{busy==='import'?t('Conferindo…'):t('Importar')}</button>
      </div>
    </div>

    <h3>{t('Execução')}</h3>
    <div className="set-group">
      <Row title={t('Onde rodar o modelo')} desc={t('Automático usa a GPU quando o runtime instalado tem suporte a ela.')}>
        <Seg label={t('Onde rodar o modelo')} value={s.backend} options={[['auto',t('Automático')],['cpu','CPU'],['gpu','GPU']]} onChange={v=>void set({backend:v})}/>
      </Row>
      <Row title={t('Liberar a memória depois de')} desc={t('O modelo carrega quando você usa o Smart Commit e sai da memória depois desse tempo parado.')}>
        <Seg label={t('Liberar a memória depois de')} value={s.idleMinutes} options={[[1,'1 min'],[5,'5 min'],[15,'15 min'],[60,'1 h']]} onChange={v=>void set({idleMinutes:v})}/>
      </Row>
    </div>
    <button className={`ai-advanced-toggle ${advanced?'on':''}`} onClick={()=>setAdvanced(!advanced)} aria-expanded={advanced}><ChevronDown size={13}/>{t('Avançado')}</button>
    {advanced&&<div className="set-group">
      <Row title={t('Threads da CPU')} desc={t('0 = automático (núcleos físicos, até 8).')}><Num label={t('Threads da CPU')} value={s.threads} min={0} max={256} onChange={v=>void set({threads:v})}/></Row>
      <Row title={t('Camadas na GPU')} desc={t('-1 = todas. Menos camadas usam menos VRAM e mais CPU.')}><Num label={t('Camadas na GPU')} value={s.gpuLayers} min={-1} max={999} onChange={v=>void set({gpuLayers:v})}/></Row>
      <Row title={t('Contexto')} desc={t('Tokens que o modelo lê de uma vez. Mais contexto usa mais memória.')}>
        <select className="set-input sc-num" aria-label={t('Contexto')} value={s.context} onChange={e=>void set({context:Number(e.target.value)})}>{[2048,4096,8192,16384,32768].map(n=><option key={n} value={n}>{n.toLocaleString()}</option>)}</select>
      </Row>
      <Row title={t('Máximo de tokens na resposta')}><Num label={t('Máximo de tokens na resposta')} value={s.maxTokens} min={64} max={2048} onChange={v=>void set({maxTokens:v})}/></Row>
      <Row title={t('Temperatura')} desc={t('Mais baixa: respostas mais previsíveis.')}><Num label={t('Temperatura')} value={s.temperature} min={0} max={1.5} step={0.05} onChange={v=>void set({temperature:v})}/></Row>
      <Row title={t('Tempo limite por resposta (s)')} desc={t('Passou disso, vale o resultado determinístico.')}><Num label={t('Tempo limite por resposta (s)')} value={s.timeoutSeconds} min={10} max={600} onChange={v=>void set({timeoutSeconds:v})}/></Row>
      <Row title={t('Máximo de commits por plano')}><Num label={t('Máximo de commits por plano')} value={s.maxGroups} min={1} max={20} onChange={v=>void set({maxGroups:v})}/></Row>
    </div>}

    <h3>{t('Mensagens e agrupamento')}</h3>
    <div className="set-group">
      <Row title={t('Idioma das mensagens')}><select className="set-input" aria-label={t('Idioma das mensagens')} value={s.lang} onChange={e=>void set({lang:e.target.value as Settings['lang']})}>{langOptions.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></Row>
      <Row title={t('Formato')} desc={t('Conventional Commits: tipo(escopo): resumo.')}><select className="set-input" aria-label={t('Formato')} value={s.style} onChange={e=>void set({style:e.target.value as Settings['style']})}>{styleOptions.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></Row>
      <Row title={t('Descrição dos commits')} desc={t('Automático: lista os arquivos quando o commit tem mais de um.')}>
        <Seg label={t('Descrição dos commits')} value={s.body} options={[['auto',t('Automático')],['always',t('Sempre')],['never',t('Nunca')]]} onChange={v=>void set({body:v})}/>
      </Row>
      <Row title={t('Agrupamento inteligente')} desc={t('Divide as alterações em vários commits coerentes. Desligado, sugere um commit só.')}><Switch label={t('Agrupamento inteligente')} on={s.grouping} onChange={v=>void set({grouping:v})}/></Row>
      <Row title={t('Testes junto com o código')} desc={t('Desligado, testes vão num commit test próprio.')}><Switch label={t('Testes junto com o código')} on={s.testsWithCode} onChange={v=>void set({testsWithCode:v})}/></Row>
      <Row title={t('Aprender com o histórico')} desc={t('Idioma, estilo, escopos e arquivos que mudam juntos, lidos dos últimos commits do repositório (só estatística local).')}><Switch label={t('Aprender com o histórico')} on={s.useHistory} onChange={v=>void set({useHistory:v})}/></Row>
      <Row title={t('Analisar automaticamente')} desc={t('Prepara a sugestão em segundo plano quando o painel de alterações abre.')}><Switch label={t('Analisar automaticamente')} on={s.autoSuggest} onChange={v=>void set({autoSuggest:v})}/></Row>
      <Row title={t('O que analisar')}><Seg label={t('O que analisar')} value={s.scope} options={[['all',t('Todas as alterações')],['staged',t('Só as preparadas')]]} onChange={v=>void set({scope:v})}/></Row>
    </div>

    {repo&&<>
      <h3>{t('Neste repositório')} <span className="set-h3-sub">· {repo.name}</span></h3>
      <div className="set-group">
        <Row title={t('Idioma das mensagens')}>{repoSel('lang',langOptions,t('Idioma das mensagens'))}</Row>
        <Row title={t('Formato')}>{repoSel('style',styleOptions,t('Formato'))}</Row>
        <Row title={t('Testes junto com o código')}>{repoSel('testsWithCode',[[true,t('Sim')],[false,t('Não')]],t('Testes junto com o código'))}</Row>
        <Row title={t('Aprender com o histórico')}>{repoSel('useHistory',[[true,t('Sim')],[false,t('Não')]],t('Aprender com o histórico'))}</Row>
        <Row title={t('O que analisar')}>{repoSel('scope',[['all',t('Todas as alterações')],['staged',t('Só as preparadas')]],t('O que analisar'))}</Row>
      </div>
    </>}
    <p className="set-note"><BadgeCheck size={12}/>{t('Fallback determinístico ativo: se o modelo falhar, demorar ou responder fora do formato, o Smart Commit usa as regras.')}</p>

    {ask&&createPortal(<div className="backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setAsk(null);}}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="ai-ask-title">
      <button className="modal-close icon-btn" aria-label={t('Fechar')} onClick={()=>setAsk(null)}><X size={16}/></button>
      {ask.kind==='model'&&askModel&&<>
        <h2 id="ai-ask-title"><Download size={17}/>{t('Baixar {name}?',{name:askModel.name})}</h2>
        <p className="modal-text">{tx('Arquivo de <b>{size}</b>, baixado de <b>{host}</b> ({license}). O GitBriar confere o tamanho e o SHA-256 antes de usar e guarda o modelo na pasta de dados dele.',{size:gb(askModel.size),host:'huggingface.co',license:askModel.license||'?'})}</p>
        {askModel.status==='experimental'&&<p className="modal-text muted small">{t('Modelo experimental: as sugestões podem errar. Você sempre revisa antes de commitar.')}</p>}
        <div className="modal-actions"><button className="btn ghost" onClick={()=>setAsk(null)}>{t('Cancelar')}</button><button className="btn primary" onClick={()=>{setAsk(null);void run('dl:'+askModel.id,'model/download',{id:askModel.id});}}><Download size={13}/>{t('Baixar')}</button></div>
      </>}
      {ask.kind==='runtime'&&<>
        <h2 id="ai-ask-title"><Download size={17}/>{t('Instalar o runtime llama.cpp?')}</h2>
        <p className="modal-text">{tx('Pacote de <b>{size}</b> da versão {tag}, baixado de <b>github.com/ggml-org/llama.cpp</b> (licença MIT). O GitBriar confere o SHA-256, extrai na pasta de dados dele e testa o executável.',{size:gb(variantInfo?.size||0),tag:view.runtime.tag})}</p>
        <div className="modal-actions"><button className="btn ghost" onClick={()=>setAsk(null)}>{t('Cancelar')}</button><button className="btn primary" onClick={()=>{setAsk(null);void run('rt','runtime/install',{variant:ask.id});}}><Download size={13}/>{t('Instalar')}</button></div>
      </>}
      {ask.kind==='remove'&&askModel&&<>
        <h2 id="ai-ask-title"><Trash2 size={17}/>{askModel.provider==='custom'?t('Tirar {name} da lista?',{name:askModel.name}):t('Remover {name}?',{name:askModel.name})}</h2>
        <p className="modal-text">{askModel.provider==='custom'?t('O arquivo continua onde está; o GitBriar só deixa de usá-lo.'):t('Apaga o arquivo do modelo ({size}) da pasta de dados do GitBriar. Dá para baixar de novo depois.',{size:gb(askModel.size)})}</p>
        <div className="modal-actions"><button className="btn ghost" onClick={()=>setAsk(null)}>{t('Cancelar')}</button><button className="btn danger" onClick={()=>{setAsk(null);void run('rm:'+askModel.id,'model/remove',{id:askModel.id});}}><Trash2 size={13}/>{askModel.provider==='custom'?t('Tirar da lista'):t('Remover')}</button></div>
      </>}
    </div></div>,document.body)}
    {error&&<p className="ai-error" role="alert">{error}</p>}
  </>;
}
