// Local AI · integração da IA com o plano determinístico.
// 1) Modelos com "grouping": o modelo revisa o agrupamento inteiro. A resposta só vale se passar em
//    parsePlan (ids conhecidos, cada hunk uma vez, arestas fortes respeitadas); senão fica o determinístico.
// 2) Para cada grupo sem mensagem da IA: o modelo escreve tipo, escopo, assunto e corpo (parseMessage).
// Qualquer erro, timeout ou resposta inválida cai no resultado determinístico daquele passo, com o motivo
// registrado em engine.fallback. A IA nunca muda o que vai em cada commit sem passar pela validação.
import {finalizePlan} from '../planner.mjs';
import {formatSubject} from '../messages.mjs';
import {groupType,groupConfidence} from '../classify.mjs';
import {MESSAGE_SCHEMA,PLAN_SCHEMA,messagePrompt,planPrompt,parseMessage,parsePlan,chooseType,looksLikeInjection} from './contract.mjs';

/**
 * plan: plano determinístico (com plan.context). session: {chat, model, capabilities}.
 * o: opções efetivas (lang, style, capitalize, maxGroups, history…). settings: {context, maxTokens, temperature, timeoutSeconds}.
 */
export async function refineWithAI(plan,session,o,settings,{signal,progress=()=>{}}={}){
 const {units,edges}=plan.context;
 const engine={kind:'deterministic',model:session.model,fallback:[],calls:0,failures:0,timings:[],suspicious:[]};
 const known=o.history?.style?.scopes||{};
 const examples=Object.values(o.history?.style?.examples||{}).flat().slice(0,6);
 const timeout=settings.timeoutSeconds*1000;
 // Cópia: o plano determinístico recebido fica intacto (é o fallback e pode estar em cache).
 let current={...plan,groups:plan.groups.map(g=>({...g,rationale:[...g.rationale]}))};
 const call=async(messages,schema,maxTokens)=>{
  engine.calls++;
  const r=await session.chat({messages,schema,maxTokens,temperature:settings.temperature,signal,timeout});
  engine.timings.push(r.timings);
  return r.text;
 };
 engine.suspicious=units.filter(u=>looksLikeInjection([...u.added,...u.removed].join('\n'))).map(u=>u.id);
 // 1) Agrupamento.
 if(session.capabilities.includes('grouping')&&o.grouping&&units.length>=2&&units.length<=150){
  const p=planPrompt({plan,units,lang:o.lang,style:o.style,context:settings.context,maxTokens:Math.max(settings.maxTokens,1024),maxGroups:o.maxGroups});
  if(!p)engine.fallback.push('grouping-too-large');
  else{
   progress({stage:'ai-grouping'});
   try{
    const text=await call(p.messages,PLAN_SCHEMA,Math.max(settings.maxTokens,1024));
    const r=parsePlan(text,{plan,units,edges,label:p.label,maxGroups:o.maxGroups,known});
    if(!r.ok){engine.failures++;engine.fallback.push(`grouping-invalid:${r.error}`);}
    else{
     const overrides=new Map();
     for(const [k,list] of r.groups){
      const ov=r.overrides.get(k);const us=list.map(i=>units[i]);
      const detType=groupType(us);const type=chooseType(ov.aiType,{type:detType,confidence:groupConfidence(us,detType)});
      const scope=ov.aiScope??undefined;
      overrides.set(k,{type,scope,rawSubject:ov.rawSubject||undefined,note:ov.note,uncertainty:ov.uncertainty,source:ov.rawSubject?'ai':'rules'});
     }
     current=finalizePlan(units,edges,r.groups,o,{order:r.order,overrides});
     if(r.summary)current.summaryText=r.summary;
     Object.defineProperty(current,'context',{value:{...plan.context,lists:r.groups},enumerable:false});
     engine.kind='ai';
    }
   }catch(e){
    if(signal?.aborted)throw e;
    engine.failures++;engine.fallback.push(`grouping-error:${e.code||'error'}`);
    if(['runtime-exit','not-loaded'].includes(e.code))return {plan:current,engine};
   }
  }
 }
 // 2) Mensagens dos grupos que ainda não têm texto da IA.
 const pending=current.groups.filter(g=>g.source!=='ai');
 let i=0;
 for(const g of pending){
  progress({stage:'ai-messages',done:i++,total:pending.length});
  const us=g.units.map(id=>units.find(u=>u.id===id));
  const p=messagePrompt({group:g,units:us,lang:o.lang,style:o.style,examples,context:settings.context,maxTokens:settings.maxTokens});
  try{
   const text=await call(p.messages,MESSAGE_SCHEMA,settings.maxTokens);
   const r=parseMessage(text,g,{paths:us.map(u=>u.path),known});
   if(!r.ok){engine.failures++;engine.fallback.push(`message-invalid:${r.error}`);continue;}
   const v=r.value;
   if(v.type!==g.type)g.rationale.push({code:'ai-type',vars:{from:g.type,to:v.type}});
   g.type=v.type;g.scope=v.scope??g.scope;
   g.subject=formatSubject(g.type,g.scope,v.subject,{style:o.style,capitalize:o.capitalize});
   if(v.body&&o.body!=='never')g.body=v.body;
   if(v.confidence==='low'&&g.uncertainty==='low')g.uncertainty='medium';
   g.source='ai';engine.kind='ai';
  }catch(e){
   if(signal?.aborted)throw e;
   engine.failures++;engine.fallback.push(`message-error:${e.code||'error'}`);
   if(['runtime-exit','not-loaded'].includes(e.code))break;
  }
 }
 for(const g of current.groups)if(g.units.some(id=>engine.suspicious.includes(id))){g.rationale.push({code:'injection-suspected',vars:{}});if(g.uncertainty!=='high')g.uncertainty='medium';}
 engine.fallback=[...new Set(engine.fallback)];
 return {plan:current,engine};
}
