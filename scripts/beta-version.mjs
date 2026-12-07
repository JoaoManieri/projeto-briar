// Versão das builds da branch beta (só Linux): a próxima versão estável (scripts/next-version.mjs) com
// "-beta.N", onde N segue as tags beta que já existem para ela. Ex.: última estável v1.0.17 e tags
// v1.0.18-beta.1 e v1.0.18-beta.2 → 1.0.18-beta.3.
// Por que "beta": o atualizador (electron-updater) só aceita os canais alpha e beta nas Releases do GitHub,
// e 1.0.18-beta.N fica abaixo da 1.0.18 estável, então quem está no beta recebe a estável quando ela sai.
import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export function betaVersion(base,tags){
  if(!/^\d+\.\d+\.\d+$/.test(base))throw new Error('Invalid base version.');
  const re=new RegExp(`^v${base.replace(/\./g,'\\.')}-beta\\.(\\d+)$`);
  const n=tags.map(t=>re.exec(t.trim())?.[1]).filter(Boolean).map(Number);
  return `${base}-beta.${(n.length?Math.max(...n):0)+1}`;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const root=fileURLToPath(new URL('../',import.meta.url));
  const base=execFileSync(process.execPath,[path.join(root,'scripts/next-version.mjs')],{cwd:root,encoding:'utf8'}).trim();
  const tags=execFileSync('git',['tag','--list','v*-beta.*'],{cwd:root,encoding:'utf8'}).split('\n');
  const version=betaVersion(base,tags);
  if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,`version=${version}\n`);
  console.log(version);
}
