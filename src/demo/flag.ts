// Modo demonstração: liga e desliga. Fica no pacote principal (é pequeno); o resto de src/demo só é
// carregado quando a demonstração está ligada.
// - Build do site (vite build --mode demo): sempre ligada, não tem servidor local.
// - App normal: easter egg (5 cliques rápidos na engrenagem) liga para esta janela (sessionStorage) e
//   recarrega; o botão "Sair da demonstração" desliga. Os dados reais não são tocados: com a demonstração
//   ligada, a interface não fala com o servidor local.
// - npm run dev: http://127.0.0.1:5173/?demo também liga (atalho para testar).
const KEY='briar.demo';
export const DEMO_BUILD=import.meta.env.MODE==='demo';
function stored(){try{return sessionStorage.getItem(KEY)==='1';}catch{return false;}}
function fromUrl(){try{return import.meta.env.DEV&&new URLSearchParams(location.search).has('demo');}catch{return false;}}
export const DEMO=DEMO_BUILD||stored()||fromUrl();
export function enterDemo(){try{sessionStorage.setItem(KEY,'1');}catch{}location.reload();}
export function exitDemo(){
  try{sessionStorage.removeItem(KEY);}catch{}
  if(fromUrl()){const url=new URL(location.href);url.searchParams.delete('demo');location.replace(url);}
  else location.reload();
}
