// Abrir um endereço https no navegador do sistema. No app de desktop vai pelo processo principal
// (shell.openExternal), que avisa se o sistema não conseguiu abrir; no navegador, abre uma aba nova.
export async function openLink(url:string){
  const desktop=window.briar?.openExternal;
  if(desktop){await desktop(url);return;}
  window.open(url,'_blank','noopener');
}
