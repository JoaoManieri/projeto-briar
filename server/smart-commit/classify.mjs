// Smart Commit · Change Classifier.
// Dá a cada unidade um tipo de commit (Conventional Commits) com confiança de 0 a 1 e os sinais que levaram
// a ele. Regras determinísticas: tipo de arquivo pelo caminho, estrutura do trecho (declarações novas,
// assinaturas, imports, comentários, só espaços) e padrões no código adicionado. Com confiança baixa, a
// unidade fica marcada como ambígua e, se houver modelo de IA, ele ajuda a decidir.
export const TYPES=['feat','fix','refactor','perf','docs','style','test','build','ci','chore','revert'];

const re=(list)=>new RegExp(list.join('|'),'i');
const TEST_PATH=re(['(^|/)(tests?|__tests__|specs?|testing|e2e)/','\\.(test|spec)\\.[cm]?[jt]sx?$','(^|/)test_[^/]+\\.(py|gd)$','_test\\.(py|go|gd|c|cc|cpp|rs)$','(^|/)[^/]*Tests?\\.cs$','(^|/)conftest\\.py$']);
const DOCS_PATH=re(['\\.(md|mdx|markdown|rst|adoc|asciidoc)$','(^|/)(docs?|documentation|wiki)/','(^|/)(README|CHANGELOG|CHANGES|CONTRIBUTING|AUTHORS|LICENSE|NOTICE|CODE_OF_CONDUCT|SECURITY)(\\.[a-z]+)?$']);
const CI_PATH=re(['^\\.github/workflows/','^\\.github/actions/','(^|/)\\.gitlab-ci\\.ya?ml$','^\\.circleci/','(^|/)azure-pipelines\\.ya?ml$','(^|/)Jenkinsfile$','(^|/)\\.travis\\.ya?ml$','(^|/)bitbucket-pipelines\\.yml$','(^|/)\\.woodpecker','(^|/)\\.drone\\.yml$','^\\.github/dependabot\\.yml$']);
const LOCK_PATH=re(['(^|/)(package-lock\\.json|npm-shrinkwrap\\.json|yarn\\.lock|pnpm-lock\\.yaml|bun\\.lockb?|Cargo\\.lock|poetry\\.lock|uv\\.lock|Pipfile\\.lock|go\\.sum|composer\\.lock|Gemfile\\.lock|packages\\.lock\\.json|flake\\.lock|conan\\.lock|vcpkg-configuration\\.json)$']);
const BUILD_PATH=re(['(^|/)(package\\.json|Makefile|GNUmakefile|CMakeLists\\.txt|meson\\.build|SConstruct|SConscript|build\\.gradle(\\.kts)?|settings\\.gradle(\\.kts)?|pom\\.xml|setup\\.py|setup\\.cfg|pyproject\\.toml|requirements[^/]*\\.txt|Pipfile|Cargo\\.toml|go\\.mod|Gemfile|composer\\.json|Dockerfile|docker-compose[^/]*\\.ya?ml|vcpkg\\.json|conanfile\\.(txt|py)|export_presets\\.cfg|global\\.json|Directory\\.Build\\.(props|targets))$','\\.(cmake|csproj|vbproj|fsproj|sln|props|targets|gradle)$','(^|/)(vite|webpack|rollup|esbuild|babel|tsup|turbo|nx|electron-builder)\\.config\\.[cm]?[jt]s$','(^|/)tsconfig[^/]*\\.json$','(^|/)\\.npmrc$']);
const CONFIG_PATH=re(['\\.(json|ya?ml|toml|ini|cfg|conf|properties|env\\.example|editorconfig)$','(^|/)\\.(gitignore|gitattributes|prettierrc[^/]*|eslintrc[^/]*|stylelintrc[^/]*|editorconfig|nvmrc|node-version|python-version|tool-versions)$','(^|/)project\\.godot$','(^|/)eslint\\.config\\.[cm]?js$']);
const I18N_PATH=re(['(^|/)(locales?|i18n|lang|translations?|l10n)/[^/]+\\.(json|ya?ml|po|pot|properties|resx|csv|xliff?)$','\\.(po|pot|xliff?|resx)$']);
const ASSET_PATH=re(['\\.(png|jpe?g|gif|webp|bmp|tga|ico|icns|svg|psd|kra|xcf|exr|hdr|ktx2?|dds|wav|ogg|mp3|flac|opus|m4a|aac|ttf|otf|woff2?|eot|glb|gltf|fbx|obj|blend|dae|mp4|webm|mov|pdf)$']);
const COMPANION=/\.(import|uid)$/i; // Godot: foo.png.import, script.gd.uid acompanham o arquivo principal
const SCENE_PATH=/\.(tscn|tres|scn|res|gdshader|shader|uxml|uss|prefab|unity|asset)$/i;
const GENERATED_PATH=re(['\\.min\\.(js|css)$','\\.map$','(^|/)(dist|build|out|coverage|\\.next|node_modules)/','(^|/)__generated__/','\\.g\\.cs$','\\.designer\\.cs$']);

/** Natureza do arquivo pelo caminho. */
export function fileKind(p){
 if(COMPANION.test(p))return 'companion';
 if(LOCK_PATH.test(p))return 'lock';
 if(CI_PATH.test(p))return 'ci';
 if(TEST_PATH.test(p))return 'test';
 if(DOCS_PATH.test(p))return 'docs';
 if(GENERATED_PATH.test(p))return 'generated';
 if(I18N_PATH.test(p))return 'i18n';
 if(BUILD_PATH.test(p))return 'build';
 if(ASSET_PATH.test(p))return 'asset';
 if(SCENE_PATH.test(p))return 'scene';
 if(CONFIG_PATH.test(p))return 'config';
 return 'code';
}
/** Arquivo principal de um acompanhante (foo.png.import → foo.png). */
export const companionOf=p=>COMPANION.test(p)?p.replace(COMPANION,''):null;

const FIX=/(\?\.|\?\?|===?\s*(null|undefined|nullptr|None)\b|!==?\s*(null|undefined|nullptr)\b|\bis\s+(not\s+)?None\b|\bif\s*\(\s*!|\bif\s+not\b|\bnullptr\b|\btry\b|\bcatch\b|\bexcept\b|\bfinally\b|Math\.(max|min)\(|\bclamp[fi]?\(|\bisNaN\(|\bNumber\.isFinite\(|\b(fix|bug|workaround|hotfix|corrig|arreglo|regress)|\bis_instance_valid\(|\bhas_method\(|\b(assert|guard)\b)/i;
const PERF=/(\bcache[ds]?\b|\bmemo(ize|ized)?\b|useMemo|useCallback|React\.memo|\bdebounce|\bthrottle|\blazy\b|\bPromise\.all\b|\bWeakMap\b|\bnew (Map|Set)\(|\bperf(ormance)?\b|\bbatch(ed|ing)?\b|\breserve\(|\bstd::move\b|\bStringBuilder\b|\bSpan<|\bpool(ed|ing)?\b|\bprecompute|\binline\b)/i;
const DEP_LINE=/^\s*"[@\w./-]+"\s*:\s*"[~^<>=*\w.\-:/+ |@]+"\s*,?\s*$/;
const VERSION_LINE=/^\s*"version"\s*:\s*"/;

/** Classifica uma unidade: {type, confidence, kind, signals}. */
export function classifyUnit(u){
 const kind=fileKind(u.path),signals=[];
 const all=[...u.removed,...u.added];
 const lines=u.additions+u.deletions;
 const out=(type,confidence,...extra)=>({type,confidence:Math.round(confidence*100)/100,kind,signals:[...signals,...extra]});
 if(u.status==='renamed')signals.push('renamed');
 if(u.status==='added')signals.push('new-file');
 if(u.status==='deleted')signals.push('deleted-file');
 if(u.reason==='mode')signals.push('mode-change');
 if(u.binary)signals.push('binary');
 if(kind==='test')return out('test',.9,'test-file');
 if(kind==='docs')return out('docs',.92,'docs-file');
 if(kind==='ci')return out('ci',.92,'ci-file');
 if(kind==='lock')return out('build',.85,'lockfile');
 if(kind==='generated')return out('chore',.6,'generated-file');
 if(kind==='companion')return out('chore',.4,'companion-file');
 if(kind==='build'){
  if(/(^|\/)package\.json$/.test(u.path)){
   const dep=all.filter(l=>DEP_LINE.test(l)&&!VERSION_LINE.test(l)).length,version=all.filter(l=>VERSION_LINE.test(l)).length;
   if(version&&version===all.filter(l=>l.trim()).length)return out('chore',.75,'version-bump');
   if(dep)return out('build',.85,'deps-changed');
  }
  if(/(^|\/)(requirements[^/]*\.txt|Cargo\.toml|go\.mod|Gemfile|composer\.json|pyproject\.toml|vcpkg\.json)$/.test(u.path)||/\.csproj$/.test(u.path)&&all.some(l=>/PackageReference/.test(l)))return out('build',.8,'deps-changed');
  return out('build',.8,'build-file');
 }
 if(u.whitespaceOnly&&lines)return out('style',.9,'whitespace');
 if(kind==='i18n')return out(u.deletions===0?'feat':'fix',.35,'i18n-file');
 if(kind==='asset')return out(u.status==='added'?'feat':'chore',.35,'asset-file');
 if(kind==='config')return out('chore',.55,'config-file');
 if(u.commentOnly)return out('docs',.65,'comment');
 if(u.importOnly)return out('refactor',.35,'import-only');
 // Código (e cenas/recursos de engines, com confiança menor).
 const scale=kind==='scene'?.7:1;
 const added=u.added.join('\n'),removed=u.removed.join('\n');
 if(u.declared.length)signals.push('new-symbol');
 if(u.removedDecls.length)signals.push('removed-symbol');
 if(u.changedSignatures.length)signals.push('signature');
 if(u.importsChanged)signals.push('imports');
 const fixHits=(added.match(new RegExp(FIX.source,'gi'))||[]).length-(removed.match(new RegExp(FIX.source,'gi'))||[]).length;
 const perfHits=(added.match(new RegExp(PERF.source,'gi'))||[]).length-(removed.match(new RegExp(PERF.source,'gi'))||[]).length;
 if(u.status==='added'&&u.type==='file')return out('feat',.65*scale);
 if(u.status==='deleted')return out(kind==='scene'?'chore':'refactor',.45*scale);
 if(u.status==='renamed'&&u.additions<=u.deletions+2)return out('refactor',.6*scale);
 if(u.declared.length&&!u.removedDecls.length)return out('feat',(u.additions>=8?.65:.5)*scale);
 if(perfHits>0&&perfHits>=fixHits)return out('perf',.45*scale,'perf-pattern');
 if(fixHits>0&&lines<=40)return out('fix',.55*scale,'fix-pattern');
 // Renomeação de identificadores: mesmas linhas com nomes trocados.
 if(u.removed.length&&u.removed.length===u.added.length){
  const shape=s=>s.replace(/[A-Za-z_$][\w$]*/g,'x').replace(/\s+/g,'');
  if(u.removed.every((l,i)=>shape(l)===shape(u.added[i]))){signals.push('rename-pattern');return out('refactor',.6*scale);}
 }
 if(u.changedSignatures.length||u.removedDecls.length)return out('refactor',.45*scale);
 if(u.additions>=15&&u.additions>u.deletions*2)return out('feat',.5*scale,'large-addition');
 if(lines<=12)return out('fix',.35*scale);
 return out('feat',.35*scale);
}

// Precedência ao decidir o tipo de um grupo misto: o que a implementação faz manda.
const PRECEDENCE=['revert','feat','fix','perf','refactor','build','ci','test','docs','style','chore'];
/** Tipo de um grupo a partir das unidades (peso = linhas × confiança). */
export function groupType(units){
 const score=new Map();let total=0;
 for(const u of units){const w=Math.max(1,u.additions+u.deletions)*Math.max(.2,u.class.confidence);score.set(u.class.type,(score.get(u.class.type)||0)+w);total+=w;}
 for(const t of ['revert','feat','fix'])if((score.get(t)||0)>=total*.3)return t;
 let best='chore',bestScore=-1;
 for(const [t,s] of score)if(s>bestScore||(s===bestScore&&PRECEDENCE.indexOf(t)<PRECEDENCE.indexOf(best))){best=t;bestScore=s;}
 return best;
}
/** Confiança de um grupo: média ponderada da confiança das unidades do tipo escolhido. */
export function groupConfidence(units,type){
 let w=0,s=0;for(const u of units){const n=Math.max(1,u.additions+u.deletions);w+=n;s+=n*(u.class.type===type?u.class.confidence:u.class.confidence*.5);}
 return w?Math.round(s/w*100)/100:0;
}
