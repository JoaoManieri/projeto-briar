// Mensagens do servidor no idioma da interface (cabeçalho X-Briar-Lang: pt, en ou es).
// O texto em português é a chave, nos mesmos locales/*.json da interface: "texto": ["inglês", "espanhol"].
// Mensagem com partes variáveis: new GitError('Texto com {nome}.', status, {nome}) guarda o modelo e os
// valores, e a tradução é feita no modelo. Saída crua do git não tem tradução e passa como está.
import {readFileSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const dir=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','locales');
const dict={};
for(const f of readdirSync(dir).filter(f=>f.endsWith('.json')).sort())Object.assign(dict,JSON.parse(readFileSync(path.join(dir,f),'utf8')));

export const LANGS=['pt','en','es'];
export const langOf=value=>LANGS.includes(value)?value:'pt';
/** Marca um texto para tradução (devolve o próprio texto); a tradução acontece ao responder, com tr(). */
export const msg=text=>text;
export const fill=(text,vars)=>vars?String(text).replace(/\{(\w+)\}/g,(m,k)=>Object.hasOwn(vars,k)?String(vars[k]):m):text;

// Os valores das {variáveis} são dados (nome de branch, saída do git) e entram como estão, sem tradução:
// uma branch chamada "Pronto" continua "Pronto" em qualquer idioma.
export function tr(text,lang,vars){
 if(typeof text!=='string')return text;
 const e=lang==='en'||lang==='es'?dict[text]:null;
 return fill((e&&e[lang==='en'?0:1])||text,vars);
}
/** Mensagem de um erro no idioma pedido (usa o modelo quando o erro tem partes variáveis). */
export const errorText=(e,lang)=>e?.template?tr(e.template,lang,e.vars):tr(e?.message||'Falha no servidor local.',lang);
