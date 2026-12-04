import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
// npm run dev usa outra porta para a API, mesmo com o Briar de desktop aberto.
const apiPort=process.env.BRIAR_DEV_API_PORT??'4317';
export default defineConfig({plugins:[react()],server:{host:'127.0.0.1',port:5173,strictPort:true,allowedHosts:['localhost','127.0.0.1'],proxy:{'/api':{target:`http://127.0.0.1:${apiPort}`,changeOrigin:false}}}});
