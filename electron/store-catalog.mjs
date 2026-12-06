// Versão publicada do GitBriar na Microsoft Store, lida do catálogo público da Store (o mesmo que a página
// do app usa; não precisa de login). Só a versão que já passou pela certificação aparece aqui, então o
// aviso de versão nova nunca chega antes de a Store ter o pacote para baixar.
// Sem dependência do Electron, para os testes rodarem no Node.
export const STORE_PRODUCT_ID='9NR694XNJF3D';
export const storeCatalogUrl=(id=STORE_PRODUCT_ID,market='US')=>`https://displaycatalog.mp.microsoft.com/v7.0/products/${encodeURIComponent(id)}?market=${encodeURIComponent(market)}&languages=neutral`;
// Página do app: o protocolo abre o aplicativo da Store; o endereço web é a reserva.
export const storeAppLink=(id=STORE_PRODUCT_ID)=>`ms-windows-store://pdp/?productid=${encodeURIComponent(id)}`;
export const storeWebLink=(id=STORE_PRODUCT_ID)=>`https://apps.microsoft.com/detail/${encodeURIComponent(id)}`;

// Compara "1.2.3" com "1.10.0"; ignora o "v" e sufixos como "-beta".
export function newer(a,b){
  const parts=v=>String(v).replace(/^v/,'').split('-')[0].split('.').map(n=>parseInt(n,10)||0);
  const x=parts(a),y=parts(b);
  for(let i=0;i<Math.max(x.length,y.length);i++){if((x[i]||0)!==(y[i]||0))return (x[i]||0)>(y[i]||0);}
  return false;
}

// Maior versão entre os pacotes do produto, como "1.0.9" (o quarto número do pacote é sempre 0).
// O nome completo do pacote traz a versão ("Editora.App_1.0.9.0_x64__hash"); se faltar, usa o campo
// Version, que guarda os quatro números em 16 bits cada. Devolve null se o catálogo não trouxer pacote.
export function storeVersion(catalog){
  const versions=[];
  for(const sku of catalog?.Product?.DisplaySkuAvailabilities||[]){
    for(const pkg of sku?.Sku?.Properties?.Packages||[]){
      const m=/_(\d{1,5})\.(\d{1,5})\.(\d{1,5})\.\d{1,5}_/.exec(String(pkg?.PackageFullName||''));
      if(m){versions.push(`${+m[1]}.${+m[2]}.${+m[3]}`);continue;}
      const n=typeof pkg?.Version==='string'||typeof pkg?.Version==='number'?BigInt(String(pkg.Version).replace(/\D/g,'')||'0'):0n;
      if(n>0n)versions.push([48n,32n,16n].map(s=>String((n>>s)&0xffffn)).join('.'));
    }
  }
  return versions.reduce((best,v)=>!best||newer(v,best)?v:best,null);
}
