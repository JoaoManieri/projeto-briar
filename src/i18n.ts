// Idiomas da interface: português (o texto do código), inglês e espanhol.
// O texto em português é a chave: t('Abrir repositório') procura a tradução em locales/*.json, onde cada
// entrada é "texto em português": ["inglês", "espanhol"]. Sem tradução, fica o português.
// Os mesmos arquivos servem ao servidor (server/i18n.mjs), que traduz as mensagens de erro.
import {createElement,Fragment,type ReactNode} from 'react';
import common from '../locales/common.json';
import app from '../locales/app.json';
import screens from '../locales/screens.json';
import server from '../locales/server.json';
import changelog from '../locales/changelog.json';
import radar from '../locales/radar.json';
import actions from '../locales/actions.json';
import smartCommit from '../locales/smart-commit.json';
import publish from '../locales/publish.json';
import integrations from '../locales/integrations.json';
import advanced from '../locales/advanced.json';
import pullRequest from '../locales/pull-request.json';
import drop from '../locales/drop.json';
import conflicts from '../locales/conflicts.json';

export type Lang='pt'|'en'|'es';
export const LANGS:{id:Lang;name:string;locale:string}[]=[
  {id:'pt',name:'Português (Brasil)',locale:'pt-BR'},
  {id:'en',name:'English',locale:'en-US'},
  {id:'es',name:'Español',locale:'es-ES'},
];
const dict=Object.assign({},changelog,server,screens,app,common,radar,actions,smartCommit,publish,integrations,advanced,pullRequest,drop,conflicts) as Record<string,string[]>;

let lang:Lang='pt';
export const getLang=()=>lang;
export const locale=()=>LANGS.find(l=>l.id===lang)!.locale;
// Idioma do sistema: português e espanhol quando for o caso; o resto do mundo, inglês.
export function detectLang():Lang{const n=(navigator.languages?.[0]||navigator.language||'').toLowerCase();return n.startsWith('pt')?'pt':n.startsWith('es')?'es':'en';}
export function setLang(l:Lang){lang=l;document.documentElement.lang=locale();}

function pick(src:string){if(lang==='pt')return src;const e=dict[src];return (e&&e[lang==='en'?0:1])||src;}
const fill=(s:string,vars?:Record<string,string|number>)=>vars?s.replace(/\{(\w+)\}/g,(m,k:string)=>k in vars?String(vars[k]):m):s;

/** Texto no idioma atual. {nome} no texto recebe vars.nome. */
export function t(src:string,vars?:Record<string,string|number>){return fill(pick(src),vars);}
/** Marca um texto para tradução sem traduzir agora (listas no topo do arquivo); traduza com t() ao mostrar. */
export const msg=(src:string)=>src;

const BASIC=new Set(['b','strong','i','em','kbd','code']);
/**
 * Texto com marcação, no idioma atual. <b>, <strong>, <i>, <em>, <kbd> e <code> viram esses elementos;
 * outras tags (sem atributos) vêm em `tags`, como {a:c=><a href="…">{c}</a>}; {nome} recebe values.nome,
 * que pode ser texto ou elemento (um ícone, por exemplo).
 */
export function tx(src:string,values?:Record<string,ReactNode>,tags?:Record<string,(children:ReactNode)=>ReactNode>):ReactNode{
  const text=pick(src),re=/<(\/?)([a-z][a-z0-9]*)>|\{(\w+)\}/g;
  const stack:{tag:string|null;children:ReactNode[]}[]=[{tag:null,children:[]}];
  const top=()=>stack[stack.length-1].children;
  let last=0,m:RegExpExecArray|null;
  while((m=re.exec(text))){
    if(m.index>last)top().push(text.slice(last,m.index));
    last=re.lastIndex;
    if(m[3]!==undefined){top().push(values&&m[3] in values?values[m[3]]:m[0]);continue;}
    if(!m[1]){stack.push({tag:m[2],children:[]});continue;}
    const frame=stack.pop()!;
    if(!stack.length||frame.tag!==m[2])return text.replace(/<\/?[a-z][a-z0-9]*>/g,''); // marcação quebrada: texto puro
    const inner=createElement(Fragment,null,...frame.children);
    top().push(tags?.[m[2]]?tags[m[2]](inner):BASIC.has(m[2])?createElement(m[2],null,...frame.children):inner);
  }
  if(stack.length!==1)return text.replace(/<\/?[a-z][a-z0-9]*>/g,'');
  if(last<text.length)top().push(text.slice(last));
  return createElement(Fragment,null,...stack[0].children);
}

// Formatadores de data e número no idioma atual (um por combinação de idioma e opções).
const cache=new Map<string,Intl.DateTimeFormat|Intl.RelativeTimeFormat>();
export function dateFormat(o:Intl.DateTimeFormatOptions){const k='d'+locale()+JSON.stringify(o);let f=cache.get(k);if(!f)cache.set(k,f=new Intl.DateTimeFormat(locale(),o));return f as Intl.DateTimeFormat;}
export function relativeFormat(){const k='r'+locale();let f=cache.get(k);if(!f)cache.set(k,f=new Intl.RelativeTimeFormat(locale(),{numeric:'auto',style:'short'}));return f as Intl.RelativeTimeFormat;}
