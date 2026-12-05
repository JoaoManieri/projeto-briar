// Local AI · benchmark local com exemplos fixos de alterações e tipos conhecidos.
// Mede carregamento, tempo até a primeira resposta, tokens/s, tempo total e memória, e confere se as
// respostas são JSON válido e se o tipo de commit bate com o esperado. Velocidade e qualidade saem
// separadas: um modelo rápido que erra o tipo não é "melhor".
import {structureOf} from '../diff.mjs';
import {classifyUnit} from '../classify.mjs';
import {MESSAGE_SCHEMA,messagePrompt,parseMessage} from './contract.mjs';

const unit=(id,path,lang,removed,added,extra={})=>{const u={id,type:'hunk',path,lang,status:'modified',removed,added,additions:added.length,deletions:removed.length,symbol:null,before:[],after:[],...structureOf(removed,added,lang),...extra};u.class=classifyUnit(u);return u;};
export const SAMPLES=[
 {expected:'fix',units:[unit('b1','src/cart.js','javascript',['  return items.reduce((sum, item) => sum + item.price, 0);'],['  if (!Array.isArray(items)) return 0;','  return items.reduce((sum, item) => sum + (item.price ?? 0), 0);'],{symbol:{name:'cartTotal',kind:'function'}})]},
 {expected:'docs',units:[unit('b2','README.md',null,['Run `npm start` to start.'],['## Getting started','','Install the dependencies with `npm install`, then run `npm start`.'])]},
 {expected:'feat',units:[unit('b3','src/api/users.ts','typescript',[],['export async function deleteUser(id: string): Promise<void> {','  await db.users.delete({where: {id}});','  await audit.log("user.deleted", id);','}'],{status:'modified'})]},
 {expected:'test',units:[unit('b4','tests/cart.test.js','javascript',[],['import {cartTotal} from "../src/cart.js";','test("empty cart costs nothing", () => {','  expect(cartTotal([])).toBe(0);','});','test("ignores missing prices", () => {','  expect(cartTotal([{price: 2}, {}])).toBe(2);','});'],{status:'added',type:'file'})]},
 {expected:'refactor',units:[unit('b5','src/utils/format.py','python',['    tmp = value.strip()','    tmp = tmp.replace("  ", " ")','    return tmp'],['    normalized = value.strip()','    normalized = normalized.replace("  ", " ")','    return normalized'],{symbol:{name:'format_label',kind:'function'}})]},
];

/** Roda o benchmark com uma sessão de modelo já carregada. */
export async function runBenchmark(session,settings,{signal,progress=()=>{},lang='en'}={}){
 const results=[];let valid=0,correct=0;
 const started=Date.now();
 for(const [i,s] of SAMPLES.entries()){
  progress({stage:'benchmark',done:i,total:SAMPLES.length});
  const group={type:'chore',scope:'',subject:'',confidence:0};
  const p=messagePrompt({group,units:s.units,lang,style:'conventional',context:settings.context,maxTokens:Math.min(settings.maxTokens,200),suggest:false});
  try{
   const r=await session.chat({messages:p.messages,schema:MESSAGE_SCHEMA,maxTokens:Math.min(settings.maxTokens,200),temperature:0,signal,timeout:settings.timeoutSeconds*1000});
   const parsed=parseMessage(r.text,{type:'chore',confidence:0,scope:null},{paths:s.units.map(u=>u.path),known:{}});
   if(parsed.ok)valid++;
   const type=parsed.ok?parsed.value.type:null;
   if(type===s.expected)correct++;
   results.push({expected:s.expected,got:type,valid:parsed.ok,subject:parsed.ok?parsed.value.subject:null,...r.timings});
  }catch(e){
   if(signal?.aborted)throw e;
   results.push({expected:s.expected,got:null,valid:false,error:e.code||e.message});
  }
 }
 const timed=results.filter(r=>r.tokensPerSecond);
 const avg=k=>{const v=results.map(r=>r[k]).filter(x=>typeof x==='number');return v.length?Math.round(v.reduce((a,b)=>a+b,0)/v.length*10)/10:null;};
 return {
  ok:valid>0,samples:SAMPLES.length,validity:Math.round(valid/SAMPLES.length*100)/100,accuracy:Math.round(correct/SAMPLES.length*100)/100,
  ttftMs:avg('ttftMs'),tokensPerSecond:timed.length?avg('tokensPerSecond'):null,totalMs:Date.now()-started,results,
 };
}
