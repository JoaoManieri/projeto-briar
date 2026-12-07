import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newer,storeAppLink,storeCatalogUrl,storeVersion,storeWebLink,STORE_PRODUCT_ID} from '../electron/store-catalog.mjs';

const pkg=(PackageFullName,Version)=>({PackageFullName,Version});
const catalog=(...packages)=>({Product:{DisplaySkuAvailabilities:[{Sku:{Properties:{Packages:packages}}}]}});

test('store-catalog: versão publicada pelo nome do pacote, a maior entre os pacotes',()=>{
 assert.equal(storeVersion(catalog(pkg('Manieri.GitBriar_1.0.9.0_x64__00xcxqgmpzsq4',281474977300480))),'1.0.9');
 assert.equal(storeVersion(catalog(pkg('Manieri.GitBriar_1.0.9.0_x64__h'),pkg('Manieri.GitBriar_1.0.10.0_x64__h'),pkg('Manieri.GitBriar_1.0.2.0_x64__h'))),'1.0.10');
 // Sem versão no nome: o campo Version guarda 16 bits por número (1.2.3.0).
 assert.equal(storeVersion(catalog(pkg('',String((1n<<48n)|(2n<<32n)|(3n<<16n))))),'1.2.3');
});

test('store-catalog: catálogo sem produto ou sem pacote não inventa versão',()=>{
 for(const c of [null,{},{Product:{}},catalog(),catalog(pkg('qualquer-coisa',0))])assert.equal(storeVersion(c),null);
});

test('store-catalog: comparação de versões e links da Store',()=>{
 assert.equal(newer('1.0.10','1.0.9'),true);
 assert.equal(newer('1.0.9','1.0.9'),false);
 assert.equal(newer('v1.1.0','1.0.99'),true);
 assert.equal(newer('1.0.8','1.0.9-beta'),false);
 assert.equal(STORE_PRODUCT_ID,'9NR694XNJF3D');
 assert.equal(storeAppLink(),'ms-windows-store://pdp/?productid=9NR694XNJF3D');
 assert.equal(storeWebLink(),'https://apps.microsoft.com/detail/9NR694XNJF3D');
 assert.match(storeCatalogUrl(),/^https:\/\/displaycatalog\.mp\.microsoft\.com\/v7\.0\/products\/9NR694XNJF3D\?market=US/);
});

// A Store recusa .msix com MinVersion <= 10.0.17134.0 (o envio pelo msstore usa .msix). O padrão do
// electron-builder é 10.0.14316.0, então o package.json precisa fixar uma versão maior.
test('pacote da Store: versão mínima do Windows aceita pela Store para .msix',async()=>{
 const {readFile}=await import('node:fs/promises');
 const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
 const {minVersion,maxVersionTested}=pkg.build.appx;
 assert.ok(minVersion&&newer(minVersion,'10.0.17134.0'),`minVersion ${minVersion}`);
 assert.ok(maxVersionTested&&!newer(minVersion,maxVersionTested),`maxVersionTested ${maxVersionTested}`);
});
