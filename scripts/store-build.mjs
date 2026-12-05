// Gera o pacote .appx do Briar para a Microsoft Store (a Store assina o pacote depois da aprovação).
// A identidade vem do Partner Center (Gerenciamento do produto → Identidade do produto) e entra por variáveis
// de ambiente, para não ficar presa no package.json:
//   MSSTORE_IDENTITY_NAME   Package/Identity/Name           (ex.: 12345Fulano.Briar)
//   MSSTORE_PUBLISHER       Package/Identity/Publisher      (ex.: CN=ABCD1234-...)
//   MSSTORE_PUBLISHER_NAME  Package/Properties/PublisherDisplayName
//   MSSTORE_DISPLAY_NAME    nome reservado na Store (opcional; padrão: productName do package.json)
// Uso: node scripts/store-build.mjs [--prepackaged release/win-unpacked]
// Sem --prepackaged, empacota o app do zero (rode npm run build antes; npm run dist:store faz os dois).
// Só roda no Windows (precisa do makeappx do Windows SDK, que o electron-builder baixa).
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
const env=k=>(process.env[k]||'').trim();
const identity=env('MSSTORE_IDENTITY_NAME'),publisher=env('MSSTORE_PUBLISHER'),publisherName=env('MSSTORE_PUBLISHER_NAME');
const display=env('MSSTORE_DISPLAY_NAME')||pkg.build.productName;

const problems=[];
if(!/^[A-Za-z0-9.-]{3,50}$/.test(identity))problems.push('MSSTORE_IDENTITY_NAME vazio ou inválido (copie o Package/Identity/Name do Partner Center).');
if(!/^CN=.+/.test(publisher))problems.push('MSSTORE_PUBLISHER vazio ou inválido (começa com "CN=").');
if(!publisherName)problems.push('MSSTORE_PUBLISHER_NAME vazio (copie o PublisherDisplayName do Partner Center).');
if(process.platform!=='win32')problems.push('O pacote .appx só pode ser gerado no Windows.');
if(problems.length){console.error(problems.map(p=>'- '+p).join('\n'));process.exit(1);}

const args=process.argv.slice(2);
const prepackaged=args.indexOf('--prepackaged');
const cli=fileURLToPath(new URL('../node_modules/electron-builder/cli.js',import.meta.url));
const r=spawnSync(process.execPath,[cli,'--win','appx','--x64','--publish','never',
  ...(prepackaged>=0&&args[prepackaged+1]?['--prepackaged',args[prepackaged+1]]:[]),
  `-c.appx.identityName=${identity}`,`-c.appx.publisher=${publisher}`,
  `-c.appx.publisherDisplayName=${publisherName}`,`-c.appx.displayName=${display}`],{cwd:root,stdio:'inherit'});
process.exit(r.status??1);
