import {test} from 'node:test';
import assert from 'node:assert/strict';
import {check} from '../scripts/i18n.mjs';
import {tr,errorText,fill} from '../server/i18n.mjs';
import {GitError} from '../server/git.mjs';

// Cada texto de t(), tx(), msg() e new GitError() precisa de inglês e espanhol em locales/*.json, com as
// mesmas {variáveis} e <tags> do português. Rode `node scripts/i18n.mjs` para ver a lista.
test('todo texto marcado tem inglês e espanhol, com as mesmas variáveis e tags',()=>{
 const r=check();
 assert.deepEqual(r.problems,[]);
 assert.ok(r.keys>100);
});

test('servidor: português é a chave, sem tradução fica o português e variáveis são preenchidas',()=>{
 assert.equal(tr('Idioma','en'),'Language');
 assert.equal(tr('Idioma','es'),'Idioma');
 assert.equal(tr('Idioma','pt'),'Idioma');
 assert.equal(tr('Texto que não existe','en'),'Texto que não existe');
 assert.equal(tr('Segue o idioma do sistema (agora: {name}).','en',{name:'English'}),'Follows the system language (currently English).');
 assert.equal(fill('a {x} b {y}',{x:1}),'a 1 b {y}');
 const e=new GitError('Segue o idioma do sistema (agora: {name}).',400,{name:'Español'});
 assert.equal(e.message,'Segue o idioma do sistema (agora: Español).');
 assert.equal(errorText(e,'es'),'Sigue el idioma del sistema (ahora: Español).');
 assert.equal(errorText(new GitError('fatal: saída crua do git'),'en'),'fatal: saída crua do git');
 // Valores das variáveis são dados: uma branch chamada "Idioma" não vira "Language" no meio da frase.
 assert.equal(tr('Você já está em {name}.','en',{name:'Idioma'}),"You're already on Idioma.");
 assert.equal(errorText(new GitError('O GitHub recusou o login: {reason}',400,{reason:'Idioma'}),'en'),'GitHub refused the sign-in: Idioma');
});
