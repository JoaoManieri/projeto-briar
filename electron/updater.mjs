// Atualização do Briar pelas GitHub Releases de JoaoManieri/projeto-briar.
// - Instalador do Windows, AppImage e .deb: baixa sozinho em segundo plano e oferece "Reiniciar para atualizar"
//   (o .deb pede a senha de administrador na hora de instalar).
// - Executável portátil do Windows e outros casos: só avisa que há versão nova e abre a página de download.
// - Microsoft Store: quem baixa e instala é a própria Store. O GitBriar só compara a sua versão com a publicada
//   no catálogo da Store e, se estiver atrás, avisa e abre a página do app na Store.
import {app,ipcMain,net,shell} from 'electron';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import updater from 'electron-updater';
import {msg} from '../server/i18n.mjs';
import {newer,storeAppLink,storeCatalogUrl,storeVersion,storeWebLink} from './store-catalog.mjs';

const {autoUpdater}=updater;
const REPO='JoaoManieri/projeto-briar';
const RELEASE_PAGE=`https://github.com/${REPO}/releases/latest`;
const EVERY=4*60*60*1000;

// Erro com texto fixo do Briar (marcado com msg()) e um complemento sem tradução, como o código HTTP.
class UpdateError extends Error{constructor(text,detail){super(text);this.detail=detail;}}

function installKind(){
  if(!app.isPackaged)return 'dev';
  if(process.platform==='win32')return process.windowsStore?'store':process.env.PORTABLE_EXECUTABLE_FILE?'portable':'nsis';
  if(process.platform==='linux'){
    if(process.env.APPIMAGE)return 'appimage';
    try{if(readFileSync(path.join(process.resourcesPath,'package-type'),'utf8').trim()==='deb')return 'deb';}catch{}
  }
  return 'manual';
}

// beta(): se a pessoa ligou "Receber versões beta" (lido do settings.json a cada busca). Só vale no AppImage
// e no .deb, os únicos pacotes que a branch beta gera; no Windows uma pré-release não teria o que baixar.
export function setupUpdates(getWindow,{beta=()=>false}={}){
  const kind=installKind();
  const auto=['nsis','appimage','deb'].includes(kind);
  const betaKind=kind==='appimage'||kind==='deb';
  let state={current:app.getVersion(),kind,auto,betaAvailable:betaKind,status:kind==='dev'?'disabled':'idle'};
  let busy=false;
  const set=patch=>{state={...state,...patch};getWindow()?.webContents.send('briar:update',state);};
  // error vai para a interface, que não está neste processo e mostra com t(error): texto fixo do Briar
  // (marcado com msg(), está no dicionário) ou, se o erro vem de fora (rede, electron-updater), a primeira
  // linha dele como veio. detail: complemento sem tradução (ex.: "HTTP 403"), quando houver.
  const fail=e=>set({status:'error',error:String(e?.message||e).split('\n')[0],detail:e?.detail});

  if(auto){
    autoUpdater.autoDownload=true;
    // O .deb pede senha; instalar só quando a pessoa clicar, nunca de surpresa ao fechar o app.
    autoUpdater.autoInstallOnAppQuit=kind!=='deb';
    autoUpdater.logger={info:()=>{},warn:m=>console.warn('[atualização]',m),error:m=>console.error('[atualização]',m)};
    autoUpdater.on('checking-for-update',()=>set({status:'checking',error:undefined,detail:undefined}));
    autoUpdater.on('update-not-available',()=>set({status:'none',checkedAt:Date.now()}));
    autoUpdater.on('update-available',info=>set({status:'downloading',version:info.version,percent:0,checkedAt:Date.now()}));
    autoUpdater.on('download-progress',p=>set({status:'downloading',percent:Math.round(p.percent)}));
    autoUpdater.on('update-downloaded',info=>set({status:'ready',version:info.version,percent:100}));
    autoUpdater.on('error',e=>state.status==='installing'?set({status:'ready',error:msg('A instalação foi cancelada ou falhou. Tente de novo.'),detail:undefined}):fail(e));
  }

  async function check(){
    if(kind==='dev'||busy||state.status==='downloading'||state.status==='ready')return state;
    busy=true;
    try{
      if(auto){
        // Sem beta, só a "Latest" do GitHub (nunca uma pré-release). Com beta, a mais nova entre as betas e
        // as estáveis: a estável que sai depois da beta também chega, e o canal continua ligado.
        autoUpdater.allowPrerelease=betaKind&&beta();
        autoUpdater.allowDowngrade=false;
        await autoUpdater.checkForUpdates();
      }
      else if(kind==='store'){
        set({status:'checking',error:undefined,detail:undefined});
        const res=await net.fetch(storeCatalogUrl(),{headers:{Accept:'application/json'}});
        if(!res.ok)throw new UpdateError(msg('A Microsoft Store respondeu com erro.'),`HTTP ${res.status}`);
        const latest=storeVersion(await res.json());
        set(latest&&newer(latest,state.current)?{status:'available',version:latest,checkedAt:Date.now()}:{status:'none',checkedAt:Date.now()});
      }
      else{
        set({status:'checking',error:undefined,detail:undefined});
        const res=await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`,{headers:{Accept:'application/vnd.github+json'}});
        if(!res.ok)throw new UpdateError(msg('O GitHub respondeu com erro.'),`HTTP ${res.status}`);
        const latest=String((await res.json()).tag_name||'').replace(/^v/,'');
        set(newer(latest,state.current)?{status:'available',version:latest,checkedAt:Date.now()}:{status:'none',checkedAt:Date.now()});
      }
    }catch(e){fail(e);}
    finally{busy=false;}
    return state;
  }

  ipcMain.handle('briar:update-state',()=>state);
  ipcMain.handle('briar:update-check',()=>check());
  ipcMain.handle('briar:update-install',async()=>{
    if(kind==='store'){await shell.openExternal(storeAppLink()).catch(()=>shell.openExternal(storeWebLink()));return;}
    if(state.status==='ready'){set({status:'installing'});setImmediate(()=>autoUpdater.quitAndInstall(false,true));}
    else shell.openExternal(RELEASE_PAGE);
  });

  if(kind!=='dev'){
    setTimeout(check,5000);
    setInterval(check,EVERY).unref?.();
  }
}
