// Modo demonstração · repositórios de exemplo. "pomar" é um app fictício de hortas comunitárias com
// histórico de algumas semanas (datas relativas a agora), quatro pessoas, branches com merge limpo e com
// conflito, tags, um stash e alterações em andamento. Nada aqui existe fora do navegador.
import {DemoRepo,type Person,type Tree} from './repo';

const ANA:Person={name:'Ana Souza',email:'ana@example.com'};
const BRUNO:Person={name:'Bruno Lima',email:'bruno@example.com'};
const CARLA:Person={name:'Carla Mendes',email:'carla@example.com'};
const DIEGO:Person={name:'Diego Rocha',email:'diego@example.com'};
export const DEMO_USER=ANA;

type Change=string|null|((old:string)=>string);
const ago=(days:number,hours=0)=>{const d=new Date(Date.now()-((days*24+hours)*3600000));d.setSeconds(0,0);return d.toISOString();};
/** Troca um trecho do arquivo (o trecho precisa existir: erro de digitação no exemplo aparece logo). */
const rep=(from:string,to:string)=>(old:string)=>{if(!old.includes(from))throw new Error('seed: trecho não encontrado: '+from.slice(0,40));return old.replace(from,to);};
const apply=(tree:Tree,set:Record<string,Change>)=>{const next=new Map(tree);for(const [p,c] of Object.entries(set)){if(c===null)next.delete(p);else next.set(p,typeof c==='function'?c(next.get(p)??''):c);}return next;};

class Builder{
  constructor(public repo:DemoRepo){}
  commit(branch:string,who:Person,at:string,message:string,set:Record<string,Change>,from?:string){
    const parent=from??this.repo.heads.get(branch);
    const tree=apply(parent?this.repo.commits.get(parent)!.tree:new Map(),set);
    const c=this.repo.addCommit({parents:parent?[parent]:[],author:who.name,email:who.email,date:at,message,tree});
    this.repo.heads.set(branch,c.sha);return c.sha;
  }
  merge(into:string,from:string,who:Person,at:string,message=`Merge branch '${from}'`){
    const a=this.repo.heads.get(into)!,b=this.repo.heads.get(from)!;
    const sim=this.repo.simulate(a,b);
    if(sim.conflicts.size)throw new Error('seed: merge com conflito '+[...sim.conflicts.keys()]);
    const c=this.repo.addCommit({parents:[a,b],author:who.name,email:who.email,date:at,message,tree:sim.tree});
    this.repo.heads.set(into,c.sha);return c.sha;
  }
}

// ---------------------------------------------------------------- pomar (web)
const README=`# Pomar

Community garden planner: plots, crops, watering and harvest dates in one place.

## Getting started

\`\`\`bash
npm install
npm run dev
\`\`\`
`;
const PACKAGE=`{
  "name": "pomar",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "test": "vitest run"
  },
  "dependencies": {
    "react": "19.0.0",
    "react-dom": "19.0.0"
  },
  "devDependencies": {
    "typescript": "5.7.2",
    "vite": "6.0.7",
    "vitest": "2.1.8"
  }
}
`;
const MAIN=`import {createRoot} from 'react-dom/client';
import {Header} from './components/Header';
import {PlotCard} from './components/PlotCard';
import {listPlots} from './api/client';
import './styles/theme.css';

async function start() {
  const plots = await listPlots();
  const root = createRoot(document.getElementById('app')!);
  root.render(
    <>
      <Header title="Pomar" />
      <main className="plots">
        {plots.map(plot => <PlotCard key={plot.id} plot={plot} />)}
      </main>
    </>
  );
}

start();
`;
const CLIENT=`export type Plot = {
  id: string;
  name: string;
  crop: string;
  plantedAt: string;
};

export async function listPlots(): Promise<Plot[]> {
  const response = await fetch('/api/plots');
  return response.json();
}
`;
const HEADER=`type Props = {title: string};

export function Header({title}: Props) {
  return (
    <header className="header">
      <h1>{title}</h1>
    </header>
  );
}
`;
const CARD=`import type {Plot} from '../api/client';
import {formatDate} from '../utils/format';

export function PlotCard({plot}: {plot: Plot}) {
  return (
    <article className="plot-card">
      <h2>{plot.name}</h2>
      <p>{plot.crop}</p>
      <time>{formatDate(plot.plantedAt)}</time>
    </article>
  );
}
`;
const FORMAT=`export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString();
}

export function formatArea(m2: number) {
  return \`\${m2} m²\`;
}
`;
const THEME=`:root {
  --bg: #fbfaf5;
  --text: #1f2a1c;
  --accent: #4c8b3a;
  --radius: 10px;
}

body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: system-ui, sans-serif;
}

.header {
  padding: 16px 24px;
  border-bottom: 1px solid #e3e0d4;
}

.plots {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  padding: 24px;
}

.plot-card {
  border-radius: var(--radius);
  padding: 16px;
  background: white;
}
`;
const FORMAT_TEST=`import {describe, expect, it} from 'vitest';
import {formatArea} from '../src/utils/format';

describe('formatArea', () => {
  it('adds the unit', () => {
    expect(formatArea(12)).toBe('12 m²');
  });
});
`;
const CI=`name: CI
on:
  push:
    branches: [main]
  pull_request:

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npm test
`;
const WATERING=`import type {Plot} from './api/client';

export type Watering = {plotId: string; everyDays: number; last: string};

export function nextWatering(w: Watering) {
  const next = new Date(w.last);
  next.setDate(next.getDate() + w.everyDays);
  return next;
}

export function needsWater(w: Watering, today = new Date()) {
  return nextWatering(w) <= today;
}

export const byPlot = (list: Watering[], plot: Plot) => list.find(w => w.plotId === plot.id);
`;
const FILTERS=`import type {Plot} from './api/client';

export type PlotFilter = {crop?: string};

export function filterPlots(plots: Plot[], filter: PlotFilter) {
  return plots.filter(plot => !filter.crop || plot.crop === filter.crop);
}
`;
const FILTERS_TEST=`import {describe, expect, it} from 'vitest';
import {filterPlots} from '../src/filters';

const plots = [
  {id: '1', name: 'A1', crop: 'tomato', plantedAt: '2026-09-01'},
  {id: '2', name: 'A2', crop: 'lettuce', plantedAt: '2026-09-10'},
];

describe('filterPlots', () => {
  it('keeps every plot without a filter', () => {
    expect(filterPlots(plots, {})).toHaveLength(2);
  });
  it('filters by crop', () => {
    expect(filterPlots(plots, {crop: 'tomato'})).toEqual([plots[0]]);
  });
});
`;
const SEASON=`export type Season = 'summer' | 'autumn' | 'winter' | 'spring';

/** Season in the southern hemisphere for a given date. */
export function seasonOf(date: Date): Season {
  const month = date.getMonth();
  if (month === 11 || month <= 1) return 'summer';
  if (month <= 4) return 'autumn';
  if (month <= 7) return 'winter';
  return 'spring';
}

export const SEASON_LABEL: Record<Season, string> = {
  summer: 'Summer',
  autumn: 'Autumn',
  winter: 'Winter',
  spring: 'Spring',
};
`;
const SEASON_TEST=`import {describe, expect, it} from 'vitest';
import {seasonOf} from '../src/utils/season';

describe('seasonOf', () => {
  it('knows the southern summer', () => {
    expect(seasonOf(new Date('2026-01-15'))).toBe('summer');
  });
  it('knows the southern winter', () => {
    expect(seasonOf(new Date('2026-07-01'))).toBe('winter');
  });
});
`;

function pomar(){
  const repo=new DemoRepo('/home/demo/Projetos/pomar',ANA,{url:'github.com:demo/pomar.git'});
  const b=new Builder(repo);
  b.commit('main',ANA,ago(42,5),'chore: initial project setup',{'README.md':README,'package.json':PACKAGE,'src/main.tsx':MAIN,'src/api/client.ts':CLIENT,'src/components/Header.tsx':HEADER,'src/components/PlotCard.tsx':CARD,'src/utils/format.ts':FORMAT,'src/styles/theme.css':THEME});
  b.commit('main',BRUNO,ago(40,3),'feat(api): add typed client for plots endpoint',{'src/api/client.ts':rep(`export async function listPlots(): Promise<Plot[]> {
  const response = await fetch('/api/plots');
  return response.json();
}`,`export type Harvest = {plotId: string; expectedAt: string};

export async function listPlots(): Promise<Plot[]> {
  const response = await fetch('/api/plots');
  return response.json();
}

export async function listHarvests(): Promise<Harvest[]> {
  const response = await fetch('/api/harvests');
  return response.json();
}`)});
  b.commit('main',CARLA,ago(38,6),'feat(ui): plot card with harvest status',{'src/components/PlotCard.tsx':rep(`      <time>{formatDate(plot.plantedAt)}</time>`,`      <time>{formatDate(plot.plantedAt)}</time>
      <span className="badge">{plot.crop === 'tomato' ? 'Ready soon' : 'Growing'}</span>`),'src/styles/theme.css':(old:string)=>old+`
.badge {
  font-size: 12px;
  color: var(--accent);
}
`});
  b.commit('main',ANA,ago(37,2),'test: cover date formatting helpers',{'tests/format.test.ts':FORMAT_TEST});
  const v100=b.commit('main',DIEGO,ago(35,4),'ci: run tests on pull requests',{'.github/workflows/ci.yml':CI});
  b.commit('main',BRUNO,ago(33,1),'fix(api): handle empty responses',{'src/api/client.ts':rep(`  const response = await fetch('/api/plots');
  return response.json();`,`  const response = await fetch('/api/plots');
  if (response.status === 204) return [];
  return response.json();`)});
  repo.heads.set('feature/watering',repo.heads.get('main')!);
  b.commit('feature/watering',CARLA,ago(31,7),'feat: watering schedule model',{'src/watering.ts':WATERING});
  b.commit('feature/watering',CARLA,ago(30,8),'feat(ui): show next watering on plot card',{'src/components/PlotCard.tsx':(old:string)=>[
    rep(`import {formatDate} from '../utils/format';`,`import {formatDate} from '../utils/format';
import {nextWatering, type Watering} from '../watering';`),
    rep(`export function PlotCard({plot}: {plot: Plot}) {`,`export function PlotCard({plot, watering}: {plot: Plot; watering?: Watering}) {`),
    rep(`      <time>{formatDate(plot.plantedAt)}</time>`,`      <time>{formatDate(plot.plantedAt)}</time>
      {watering && <small>Next watering: {nextWatering(watering).toLocaleDateString()}</small>}`),
  ].reduce((text,f)=>f(text),old)});
  b.commit('main',ANA,ago(30,2),'docs: explain local setup',{'README.md':(old:string)=>old+`
## Tests

\`\`\`bash
npm test
\`\`\`
`});
  b.merge('main','feature/watering',ANA,ago(29,6));
  repo.heads.delete('feature/watering');
  const v110=b.commit('main',DIEGO,ago(27,3),'build: bump vite to 6.2',{'package.json':rep(`"vite": "6.0.7"`,`"vite": "6.2.0"`)});
  b.commit('main',BRUNO,ago(24,5),'refactor(api): extract request helper',{'src/api/client.ts':rep(`export async function listPlots(): Promise<Plot[]> {
  const response = await fetch('/api/plots');
  if (response.status === 204) return [];
  return response.json();
}

export async function listHarvests(): Promise<Harvest[]> {
  const response = await fetch('/api/harvests');
  return response.json();
}`,`async function request<T>(path: string, empty: T): Promise<T> {
  const response = await fetch(path);
  if (response.status === 204) return empty;
  return response.json();
}

export const listPlots = () => request<Plot[]>('/api/plots', []);
export const listHarvests = () => request<Harvest[]>('/api/harvests', []);`)});
  repo.heads.set('fix/date-format',repo.heads.get('main')!);
  b.commit('fix/date-format',ANA,ago(22,4),'fix(utils): format harvest dates with the user locale',{'src/utils/format.ts':rep(`export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString();
}`,`export function formatDate(iso: string, locale = navigator.language) {
  return new Date(iso).toLocaleDateString(locale, {day: 'numeric', month: 'short'});
}`)});
  const beforeStyle=b.commit('main',CARLA,ago(21,9),'style: tidy header spacing',{'src/styles/theme.css':rep(`.header {
  padding: 16px 24px;`,`.header {
  padding: 20px 24px;`)});
  b.merge('main','fix/date-format',ANA,ago(21,2));
  const v120=b.commit('main',DIEGO,ago(18,6),'perf: memoize plot list sorting',{'src/main.tsx':rep(`  const plots = await listPlots();`,`  const plots = (await listPlots()).sort((a, b) => a.name.localeCompare(b.name));`)});
  // Branch de tema escuro (só no remoto): mexe nas mesmas linhas do cabeçalho que a main → conflito.
  repo.heads.set('feature/dark-mode',beforeStyle);
  b.commit('feature/dark-mode',CARLA,ago(16,3),'feat(theme): add dark palette',{'src/styles/theme.css':rep(`.header {
  padding: 20px 24px;
  border-bottom: 1px solid #e3e0d4;
}`,`.header {
  padding: 20px 24px;
  border-bottom: 1px solid var(--line);
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #141a12;
    --text: #e6eadf;
    --line: #2b3427;
  }
}`)});
  const darkTip=b.commit('feature/dark-mode',CARLA,ago(12,4),'feat(ui): theme toggle in header',{'src/components/Header.tsx':rep(`      <h1>{title}</h1>`,`      <h1>{title}</h1>
      <button className="theme-toggle" aria-label="Toggle theme">◐</button>`)});
  repo.heads.delete('feature/dark-mode');
  // Filtros (local + remoto); o remoto tem um commit a mais, que chega no fetch.
  repo.heads.set('feature/plot-filters',repo.heads.get('main')!);
  b.commit('feature/plot-filters',BRUNO,ago(15,2),'feat(filters): filter plots by crop',{'src/filters.ts':FILTERS});
  const filtersTip=b.commit('feature/plot-filters',BRUNO,ago(13,5),'test(filters): cover crop filter',{'tests/filters.test.ts':FILTERS_TEST});
  const filtersServer=b.commit('feature/plot-filters',BRUNO,ago(0,1),'feat(filters): filter by harvest month',{'src/filters.ts':rep(`export type PlotFilter = {crop?: string};

export function filterPlots(plots: Plot[], filter: PlotFilter) {
  return plots.filter(plot => !filter.crop || plot.crop === filter.crop);
}`,`export type PlotFilter = {crop?: string; month?: number};

export function filterPlots(plots: Plot[], filter: PlotFilter) {
  return plots
    .filter(plot => !filter.crop || plot.crop === filter.crop)
    .filter(plot => filter.month === undefined || new Date(plot.plantedAt).getMonth() === filter.month);
}`)});
  repo.heads.set('feature/plot-filters',filtersTip);
  b.commit('main',ANA,ago(10,7),'fix(ui): header contrast on small screens',{'src/styles/theme.css':rep(`.header {
  padding: 20px 24px;
  border-bottom: 1px solid #e3e0d4;
}`,`.header {
  padding: 20px 24px;
  border-bottom: 2px solid #c9c4b2;
}

@media (max-width: 600px) {
  .header { padding: 12px 16px; }
}`)});
  b.commit('main',DIEGO,ago(6,2),'chore: update dependencies',{'package.json':rep(`"typescript": "5.7.2"`,`"typescript": "5.8.3"`)});
  const pushed=b.commit('main',BRUNO,ago(3,4),'feat(api): retry on 503',{'src/api/client.ts':rep(`async function request<T>(path: string, empty: T): Promise<T> {
  const response = await fetch(path);`,`async function request<T>(path: string, empty: T, retries = 2): Promise<T> {
  const response = await fetch(path);
  if (response.status === 503 && retries > 0) return request(path, empty, retries - 1);`)});
  b.commit('main',ANA,ago(1,3),'fix(card): show crop name when variety is missing',{'src/components/PlotCard.tsx':rep(`      <p>{plot.crop}</p>`,`      <p>{plot.variety ?? plot.crop}</p>`),'src/api/client.ts':rep(`  crop: string;`,`  crop: string;
  variety?: string;`)});

  // Remoto: o que este clone já viu (origin/*) e o que o servidor tem de verdade.
  for(const [name,sha] of [['main',pushed],['feature/plot-filters',filtersTip],['feature/dark-mode',darkTip]] as const)repo.remoteRefs.set(name,sha);
  repo.server=new Map(repo.remoteRefs);repo.server.set('feature/plot-filters',filtersServer);
  repo.upstream.set('main','main');repo.upstream.set('feature/plot-filters','feature/plot-filters');
  repo.tags.set('v1.0.0',{sha:v100});repo.tags.set('v1.1.0',{sha:v110,message:'Watering schedule'});repo.tags.set('v1.2.0',{sha:v120,message:'Faster plot list'});
  for(const tag of repo.tags.keys())repo.serverTags.add(tag);
  repo.branch='main';repo.checkout('main');

  // Um stash antigo (layout em grade) e as alterações em andamento.
  const head=repo.headTree();
  repo.work=apply(head,{'src/styles/theme.css':rep(`.plots {
  display: flex;
  flex-wrap: wrap;`,`.plots {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));`)});
  repo.stashPush({message:'experiment: grid layout for plots'});
  repo.stashes[0].date=ago(5,1);
  repo.work=apply(repo.headTree(),{
    'README.md':rep(`## Tests`,`## Seasons

Each plot card shows the current season (southern hemisphere), so volunteers know what to plant next.

## Tests`),
    'src/utils/format.ts':rep('  return `${m2} m²`;','  return `${Math.round(m2 * 10) / 10} m²`;'),
    'src/components/PlotCard.tsx':(old:string)=>rep(`import {formatDate} from '../utils/format';`,`import {formatDate} from '../utils/format';
import {SEASON_LABEL, seasonOf} from '../utils/season';`)(old).replace(`      <span className="badge">`,`      <span className="season">{SEASON_LABEL[seasonOf(new Date())]}</span>
      <span className="badge">`),
    'src/utils/season.ts':SEASON,
    'tests/season.test.ts':SEASON_TEST,
  });
  repo.index.set('README.md',repo.work.get('README.md')!);
  repo.audit=[];
  repo.record('git fetch --prune -- origin','');
  repo.lastFetch=ago(0,1);
  return repo;
}

// ---------------------------------------------------------------- pomar-api
function pomarApi(){
  const repo=new DemoRepo('/home/demo/Projetos/pomar-api',ANA,{url:'github.com:demo/pomar-api.git'});
  const b=new Builder(repo);
  const SERVER=`import express from 'express';
import {plots} from './routes/plots.js';

const app = express();
app.use(express.json());
app.use('/api/plots', plots);

app.listen(process.env.PORT ?? 3000);
`;
  const PLOTS=`import {Router} from 'express';

export const plots = Router();
const data = [];

plots.get('/', (req, res) => res.json(data));
`;
  b.commit('main',BRUNO,ago(45,2),'chore: initial API scaffold',{'package.json':`{\n  "name": "pomar-api",\n  "type": "module",\n  "dependencies": {\n    "express": "5.1.0"\n  }\n}\n`,'server.js':SERVER,'routes/plots.js':PLOTS,'README.md':'# Pomar API\n\nREST API used by the Pomar web app.\n'});
  b.commit('main',BRUNO,ago(41,4),'feat(plots): create plots',{'routes/plots.js':(old:string)=>old+`
plots.post('/', (req, res) => {
  const plot = {id: String(data.length + 1), ...req.body};
  data.push(plot);
  res.status(201).json(plot);
});
`});
  b.commit('main',DIEGO,ago(34,1),'ci: add test workflow',{'.github/workflows/ci.yml':CI});
  const v=b.commit('main',BRUNO,ago(26,6),'feat(harvests): list expected harvests',{'routes/harvests.js':`import {Router} from 'express';\n\nexport const harvests = Router();\n\nharvests.get('/', (req, res) => res.json([]));\n`,'server.js':rep(`import {plots} from './routes/plots.js';`,`import {plots} from './routes/plots.js';
import {harvests} from './routes/harvests.js';`)});
  const last=b.commit('main',ANA,ago(8,3),'fix(plots): return 204 when there are no plots',{'routes/plots.js':rep(`plots.get('/', (req, res) => res.json(data));`,`plots.get('/', (req, res) => data.length ? res.json(data) : res.status(204).end());`)});
  repo.remoteRefs.set('main',last);repo.server=new Map(repo.remoteRefs);repo.upstream.set('main','main');
  repo.tags.set('v0.3.0',{sha:v});repo.serverTags.add('v0.3.0');
  repo.branch='main';repo.checkout('main');repo.audit=[];repo.lastFetch=ago(0,2);
  return repo;
}

export function seedRepos(){return [pomar(),pomarApi()];}
