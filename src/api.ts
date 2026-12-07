// Chamada ao servidor Git local (server/index.mjs). Sem corpo vira GET; com corpo, POST JSON.
// repo: raiz da aba que faz o pedido (cabeçalho X-Briar-Repo); sem ele, vale a aba ativa.
// X-Briar-Lang: o servidor responde as mensagens de erro no idioma da interface.
// Modo demonstração (src/demo/flag.ts): as mesmas rotas respondem de dentro do navegador (src/demo/server.ts).
import {getLang,t} from './i18n';
import {DEMO} from './demo/flag';
export async function api(route:string,body?:unknown,signal?:AbortSignal,repo?:string){
  if(DEMO){const {demoApi}=await import('./demo/server');return demoApi(route,body,signal,repo);}
  let r:Response;
  try{r=await fetch('/api/'+route,{method:body===undefined?'GET':'POST',headers:{'X-Pindorama-Client':'local','X-Briar-Lang':getLang(),...(repo?{'X-Briar-Repo':encodeURIComponent(repo)}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal});}
  catch(e){if(signal?.aborted)throw e;throw new Error(t('O servidor Git não respondeu.'));}
  const data=await r.json();
  // details: dados extras de alguns erros (ex.: push recusado por branch protegida → de qual branch abrir o PR).
  if(!r.ok)throw Object.assign(new Error(data.error||t('O servidor Git não respondeu.')),data.details?{details:data.details}:{});
  return data;
}
