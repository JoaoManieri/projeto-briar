import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

// src/history.ts é TypeScript: transpila com o compilador do projeto e importa como módulo.
const source=await readFile(new URL('../src/history.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {laneGeometry}=await import('data:text/javascript,'+encodeURIComponent(outputText));

// Mesmos números do grafo com zoom 100%: raia de 24px, margem de 20px, recolhidas a cada 5px.
const opts={left:20,lane:24,packed:5,gap:16,edge:6};
const gaps=xs=>xs.slice(1).map((x,i)=>x-xs[i]);

test('todas as raias abertas quando cabem, com o espaço normal',()=>{
  const g=laneGeometry(6,200,opts);
  assert.equal(g.open,6);
  assert.deepEqual(g.xs,[20,44,68,92,116,140]);
});

test('coluna estreita recolhe só as raias da direita, sem espremer as abertas',()=>{
  const g=laneGeometry(12,160,opts);
  assert.ok(g.open>0&&g.open<12);
  const xs=g.xs;
  for(const d of gaps(xs.slice(0,g.open)))assert.equal(d,24);
  for(const d of gaps(xs.slice(g.open)))assert.equal(d,5);
  assert.equal(xs.at(-1),160-6,'a faixa recolhida encosta na borda');
  assert.ok(xs[g.open]-xs[g.open-1]>=16,'a última aberta não encosta na faixa');
  assert.ok(xs.every(x=>x>0&&x<160));
});

test('estreitar a coluna só fecha mais raias, nunca abre',()=>{
  let prev=Infinity;
  for(let w=320;w>=36;w--){const {open}=laneGeometry(14,w,opts);assert.ok(open<=prev,`largura ${w}`);prev=open;}
  assert.equal(prev,0);
});

test('coluna fechada demais: todas recolhidas e dentro da coluna',()=>{
  const g=laneGeometry(30,36,opts);
  assert.equal(g.open,0);
  assert.ok(g.step<=5);
  assert.ok(g.xs.every(x=>x>=0&&x<=36));
  for(const d of gaps(g.xs))assert.ok(Math.abs(d-g.step)<1e-9);
});

test('uma raia só fica centrada se a coluna for menor que as margens',()=>{
  assert.deepEqual(laneGeometry(1,30,opts).xs,[15]);
  assert.deepEqual(laneGeometry(1,200,opts).xs,[20]);
});
