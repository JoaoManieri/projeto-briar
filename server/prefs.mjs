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
export const PREFS_DEFAULT=Object.freeze({columns:Object.freeze({refs:true,author:true,date:true,sha:true,actions:true}),avatars:'initials',dates:'absolute',dimOffBranch:true,actionsBar:true,autoFetch:3,lang:'auto',settingsSeen:false,changelogSeen:'',storeUpdateSeen:'',betaUpdates:false});
export const AUTO_FETCH_CHOICES=[0,3,10,30];

const version=v=>v===''||typeof v==='string'&&/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);

// Junta `input` sobre `base`, campo a campo; o que vier inválido fica como estava.
export function cleanPrefs(input,base=PREFS_DEFAULT){
 const p=input&&typeof input==='object'?input:{};
 const columns={...PREFS_DEFAULT.columns,...base.columns};
 if(p.columns&&typeof p.columns==='object')for(const k of Object.keys(PREFS_DEFAULT.columns))if(typeof p.columns[k]==='boolean')columns[k]=p.columns[k];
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
 };
}
