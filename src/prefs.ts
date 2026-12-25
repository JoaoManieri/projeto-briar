// Preferências da interface (servidor: server/prefs.mjs, guardadas no settings.json).
import type {Lang} from './i18n';
export type Prefs={
  columns:{refs:boolean;author:boolean;date:boolean;sha:boolean;actions:boolean};
  avatars:'initials'|'photo';
  dates:'absolute'|'relative';
  dimOffBranch:boolean;
  actionsBar:boolean; // barra flutuante do GitHub Actions sobre o grafo
  autoFetch:0|3|10|30;
  lang:'auto'|Lang;
  settingsSeen:boolean; // já abriu ou dispensou o aviso das Configurações
  changelogSeen:string; // última versão das Novidades já vista ('' = nenhuma)
  betaUpdates:boolean; // AppImage e .deb: receber também as versões beta (só Linux)
  storeUpdateSeen:string; // Microsoft Store: última versão nova cujo aviso já foi visto ('' = nenhuma)
  worktreeCheckout:'tab'|'same'; // checkout de worktree: outra aba, ou a mesma aba com moldura laranja
  tabBar:{branch:boolean;changes:boolean;status:boolean;close:'hover'|'always'}; // o que as abas da barra superior mostram além do nome
};
export const PREFS_DEFAULT:Prefs={columns:{refs:true,author:true,date:true,sha:true,actions:true},avatars:'initials',dates:'absolute',dimOffBranch:true,actionsBar:true,autoFetch:3,lang:'auto',settingsSeen:false,changelogSeen:'',storeUpdateSeen:'',betaUpdates:false,worktreeCheckout:'tab',tabBar:{branch:true,changes:true,status:true,close:'hover'}};
