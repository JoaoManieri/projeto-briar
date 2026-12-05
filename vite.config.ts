import {defineConfig,type Plugin} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
// npm run dev usa outra porta para a API, mesmo com o Briar de desktop aberto.
const apiPort=process.env.BRIAR_DEV_API_PORT??'4317';
// Modo demonstração (src/demo): o Smart Commit reaproveita o planejador do servidor, mas o histórico dele
// importa git-io.mjs (processos do Node). No navegador esse import vira um arquivo vazio.
const browserSmartCommit:Plugin={name:'briar-demo-git-io',enforce:'pre',resolveId(id,importer){
  if(id==='./git-io.mjs'&&importer&&/server[\\/]smart-commit[\\/]history\.mjs$/.test(importer))return fileURLToPath(new URL('./src/demo/git-io-stub.ts',import.meta.url));
  return null;
}};
// vite build --mode demo (npm run build:demo): a interface inteira em dist-demo/, com caminhos relativos para
// funcionar em qualquer pasta do site (ex.: /demo/), sem servidor local.
export default defineConfig(({mode})=>({
  plugins:[react(),browserSmartCommit],
  ...(mode==='demo'?{base:'./',build:{outDir:'dist-demo',emptyOutDir:true}}:{}),
  server:{host:'127.0.0.1',port:5173,strictPort:true,allowedHosts:['localhost','127.0.0.1'],proxy:{'/api':{target:`http://127.0.0.1:${apiPort}`,changeOrigin:false}}},
}));
