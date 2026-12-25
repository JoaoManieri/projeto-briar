// Preferências da interface, guardadas no settings.json junto com as abas.
// columns: colunas opcionais do grafo (Grafo e Mensagem estão sempre lá).
// avatars: 'initials' ou 'photo' (foto do GitHub ou do Gravatar; precisa de internet).
// dates: 'absolute' (11 nov., 15:02) ou 'relative' (há 3 h).
// dimOffBranch: esmaecer os commits que não estão na branch atual.
// autoFetch: minutos entre as buscas automáticas no remoto; 0 desliga.
// lang: 'auto' (idioma do sistema), 'pt', 'en' ou 'es'.
// actionsBar: barra flutuante do GitHub Actions sobre o grafo.
// settingsSeen: a pessoa já abriu (ou dispensou) o aviso da tela de Configurações; até lá a engrenagem fica destacada.
// changelogSeen: última versão das Novidades que a pessoa viu ('' = nenhuma); as mais novas destacam o botão de Novidades.
// betaUpdates: no AppImage e no .deb, o atualizador também segue as pré-releases da branch beta.
// storeUpdateSeen: na versão da Microsoft Store, a última versão nova cujo aviso a pessoa já viu ('' = nenhuma).
// tabBar: o que cada aba da barra superior mostra além do nome: branch atual, ponto de alterações não commitadas,
//   ícone de operação em andamento ou conflito, e o botão de fechar ('hover' = só ao passar o mouse e na aba aberta).
// worktreeCheckout: checkout de uma worktree (ou de uma branch aberta nela) abre outra aba ('tab') ou troca a pasta
//   da própria aba, com uma moldura laranja enquanto ela estiver numa worktree ('same').
export const PREFS_DEFAULT=Object.freeze({columns:Object.freeze({refs:true,author:true,date:true,sha:true,actions:true}),avatars:'initials',dates:'absolute',dimOffBranch:true,actionsBar:true,autoFetch:3,lang:'auto',settingsSeen:false,changelogSeen:'',storeUpdateSeen:'',betaUpdates:false,worktreeCheckout:'tab',tabBar:Object.freeze({branch:true,changes:true,status:true,close:'hover'})});
export const AUTO_FETCH_CHOICES=[0,3,10,30];

const version=v=>v===''||typeof v==='string'&&/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);

// Junta `input` sobre `base`, campo a campo; o que vier inválido fica como estava.
export function cleanPrefs(input,base=PREFS_DEFAULT){
 const p=input&&typeof input==='object'?input:{};
 const columns={...PREFS_DEFAULT.columns,...base.columns};
 if(p.columns&&typeof p.columns==='object')for(const k of Object.keys(PREFS_DEFAULT.columns))if(typeof p.columns[k]==='boolean')columns[k]=p.columns[k];
 const tabBar={...PREFS_DEFAULT.tabBar,...base.tabBar};
 if(p.tabBar&&typeof p.tabBar==='object'){
  for(const k of ['branch','changes','status'])if(typeof p.tabBar[k]==='boolean')tabBar[k]=p.tabBar[k];
  if(['hover','always'].includes(p.tabBar.close))tabBar.close=p.tabBar.close;
 }
 return {
  columns,
  avatars:['initials','photo'].includes(p.avatars)?p.avatars:base.avatars,
  dates:['absolute','relative'].includes(p.dates)?p.dates:base.dates,
  dimOffBranch:typeof p.dimOffBranch==='boolean'?p.dimOffBranch:base.dimOffBranch,
  actionsBar:typeof p.actionsBar==='boolean'?p.actionsBar:base.actionsBar??PREFS_DEFAULT.actionsBar,
  autoFetch:AUTO_FETCH_CHOICES.includes(p.autoFetch)?p.autoFetch:base.autoFetch,
  lang:['auto','pt','en','es'].includes(p.lang)?p.lang:base.lang,
 settingsSeen:typeof p.settingsSeen==='boolean'?p.settingsSeen:base.settingsSeen,
 changelogSeen:version(p.changelogSeen)?p.changelogSeen:base.changelogSeen??PREFS_DEFAULT.changelogSeen,
 betaUpdates:typeof p.betaUpdates==='boolean'?p.betaUpdates:base.betaUpdates??PREFS_DEFAULT.betaUpdates,
 storeUpdateSeen:version(p.storeUpdateSeen)?p.storeUpdateSeen:base.storeUpdateSeen??PREFS_DEFAULT.storeUpdateSeen,
 worktreeCheckout:['tab','same'].includes(p.worktreeCheckout)?p.worktreeCheckout:base.worktreeCheckout??PREFS_DEFAULT.worktreeCheckout,
 tabBar,
 };
}

// Nome que a pessoa dá a uma aba: uma linha, sem caracteres de controle, até 60 caracteres. '' = nome da pasta.
export function cleanLabel(v){
 if(typeof v!=='string')return '';
 return v.replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,60).trim();
}
