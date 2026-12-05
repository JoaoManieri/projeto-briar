# Smart Commit e IA local

O Smart Commit lê as alterações do WIP, sugere uma sequência de commits coerentes (o que vai em cada um, tipo, escopo, mensagem e ordem) e só cria os commits depois que você revisa e aprova. Tudo roda no computador: sem nuvem, sem chave de API, sem telemetria de código. Sem modelo de IA, as sugestões vêm de regras determinísticas; com um modelo local, ele revisa as mensagens e, nos modelos maiores, o agrupamento, sempre validado pelo Briar.

## Como usar

1. No painel **Alterações**, clique no botão **✨** ao lado do resumo do commit. Se houver algo no próximo commit (stage), ele analisa só isso; senão, analisa todas as alterações. Enquanto analisa, clicar de novo cancela.
   - Se a sugestão for **um commit só**, o Briar preenche o resumo e a descrição (e, se nada estava preparado, marca os arquivos para o próximo commit). Revise e commite como sempre.
   - Se a sugestão tiver **vários commits**, o plano abre numa janela por cima do app (<kbd>Esc</kbd> fecha).
2. No plano, revise cada commit. Dá para:
   - editar tipo, escopo, resumo e descrição, e renomear o grupo;
   - mudar a ordem, juntar com o próximo, tirar do plano (as alterações continuam no WIP) ou desmarcar da execução;
   - marcar trechos e movê-los para outro commit, para um commit novo (dividir) ou para fora do plano;
   - ver a prévia de cada trecho, a justificativa do agrupamento, a confiança e as dependências suspeitas.
3. **Regenerar** analisa de novo sem usar o cache. **Commit único** junta os commits marcados num só.
4. **Criar N commits** mostra a lista final e pede confirmação. **Cancelar** descarta o plano sem mexer no repositório.
5. Se todos os commits forem criados, a janela fecha sozinha e um aviso no canto inferior direito resume o resultado; clique nele para ver a lista completa. Se algum falhar, a janela continua aberta com o erro.

As opções ficam em **Configurações → IA local**, com preferências gerais e por repositório.

## Arquitetura

Código em `server/smart-commit/` (servidor local do Briar) e `src/SmartCommitPanel.tsx`, `src/LocalAISettings.tsx`, `src/smart-commit.ts` (interface).

| Módulo | Arquivo | O que faz |
|---|---|---|
| Diff Analyzer | `diff.mjs`, `git-io.mjs` | Snapshot das alterações (preparadas, não preparadas e novas) com `git diff -U0`, OIDs, renomeações, binários, modos. Reconstrói o conteúdo a partir do blob do HEAD e confere byte a byte (inclusive CRLF) antes de permitir dividir um arquivo. |
| Estrutura | `structure.mjs` | Declarações, símbolos, imports, identificadores e literais por linguagem (JS, TS, Python, C, C++, C#, GDScript, e mais algumas), com fallback textual. |
| Change Classifier | `classify.mjs` | Tipo de cada trecho (feat, fix, refactor, perf, docs, style, test, build, ci, chore, revert) por caminho, estrutura e padrões, com confiança e sinais. |
| Commit Planner | `planner.mjs`, `messages.mjs`, `history.mjs` | Grafo de relações entre trechos, agrupamento, dependências, ordem, escopo e mensagens (en, pt, es). Adapta idioma, estilo e escopos ao histórico do repositório. |
| AI Engine | `ai/contract.mjs`, `ai/refine.mjs`, `ai/llama.mjs` | Prompt com dados delimitados, saída JSON com schema, validação e fallback determinístico. |
| Model Manager | `ai/manager.mjs`, `ai/catalog.mjs`, `ai/download.mjs`, `ai/runtime.mjs`, `ai/archive.mjs`, `ai/gguf.mjs` | Catálogo, downloads com SHA-256, runtime llama.cpp, importação de GGUF, benchmark, carga sob demanda e liberação por ociosidade. |
| Hardware Detector | `ai/hardware.mjs` | CPU, núcleos/threads, RAM total/livre, GPU e VRAM, backends (CUDA, Vulkan, Metal) e recomendação de modelo e de variante do runtime. |
| Executor | `executor.mjs` | Cria os commits aprovados com segurança (abaixo). |
| Serviço | `index.mjs` | Análise por aba (cancelável, com progresso e cache), sessão do plano ativo e preferências por repositório. |

Rotas (todas em `127.0.0.1`, com as mesmas proteções das outras rotas do Briar): `GET /api/local-ai`, `POST /api/local-ai/{settings,hardware/refresh,runtime/install,runtime/cancel,runtime/remove,runtime/custom,model/download,model/cancel,model/remove,model/select,model/import,model/benchmark}`, `POST /api/smart-commit/{analyze,cancel,discard,execute,repo-prefs}`, `GET /api/smart-commit/{progress,repo-prefs}`.

### Agrupamento

Cada trecho (hunk) vira um nó; as arestas têm peso e motivo: trechos vizinhos, mesmo símbolo, import e uso, uso de símbolo alterado em outro arquivo, import de arquivo alterado, cabeçalho e implementação, teste e código, lockfile e manifesto, arquivo gerado e original, literais em comum, arquivos que mudam juntos no histórico e mesma área. Grupos se formam por união acima de um limiar; trechos fracos se juntam ao grupo mais ligado (marcados como ambíguos); grupos em ciclo de dependência se unem; o limite de commits é respeitado juntando os mais relacionados. Relações sintáticas aparecem como **dependência suspeita**: nunca são tratadas como dependência semântica comprovada.

Algumas arestas são **fortes** (trechos vizinhos, import e uso, lockfile, arquivo gerado): a IA não pode separá-las. Um arquivo só é dividido entre commits quando os trechos foram verificados; caso contrário ele vai inteiro.

### IA local

- Provider `llama` (llama.cpp `llama-server`, GGUF), com uma interface que aceita outros providers (ONNX, modelos próprios do Briar).
- O runtime não vem no instalador. Na primeira vez, **Instalar** baixa a versão fixada (`b12612`) do GitHub do projeto llama.cpp, confere o SHA-256, extrai na pasta de dados do Briar e testa o executável. Também dá para apontar um `llama-server` próprio.
- O servidor sobe em `127.0.0.1`, porta aleatória e chave de API aleatória, com prioridade baixa. Carrega na primeira análise que precisa dele e sai da memória depois do tempo de ociosidade configurado.
- Saída estruturada com `response_format: json_schema`. O Briar valida tudo: ids conhecidos, cada trecho uma vez, nenhum trecho faltando, arestas fortes respeitadas, resumo sem comandos nem texto de injeção, escopo relacionado aos caminhos. Tipos que as regras determinam com segurança (test, docs, ci, build, style, revert) não são trocados pela IA.
- Qualquer erro, timeout, resposta inválida ou modelo indisponível cai no resultado determinístico daquele passo, e o motivo aparece no painel.
- A IA nunca devolve comandos para executar. Ela só propõe tipo, escopo, resumo, descrição e agrupamento.

### Proteção contra prompt injection

O conteúdo do repositório vai para o modelo só como dado JSON, entre delimitadores com um valor aleatório por chamada, e o prompt de sistema diz que nada ali é instrução. Trechos com texto que parece instrução para a IA são sinalizados no plano. As respostas passam pela validação acima.

### Execução segura

- A análise só lê: `git diff`, `git status` com `GIT_OPTIONAL_LOCKS=0`, `hash-object` sem `-w`, `cat-file`. Não muda o índice, a área de trabalho nem refs.
- Antes de executar, o Briar confere que não há merge nem conflito, que existe uma branch, que o HEAD, o índice e os arquivos continuam como na análise, e simula a sequência (o conteúdo final de cada arquivo completo tem de bater com o analisado).
- Cada commit é montado num índice temporário (`read-tree HEAD` + só os trechos do grupo) e criado com `git commit`, então hooks e assinatura valem. O pai de cada commit é conferido.
- O índice real é atualizado ao final: os arquivos commitados saem do stage; o que você tinha preparado e não entrou continua preparado (com fusão de três vias por arquivo). Se um arquivo parcialmente preparado não puder ser fundido, o stage dele é simplificado e há um aviso.
- Se um commit falha (hook, assinatura, arquivo alterado no meio), a execução para, os commits anteriores ficam e nada é desfeito automaticamente. O restante continua no WIP.
- Não há checkout, reset, stash, rebase nem push. O Smart Commit não compila nem roda testes: ele não garante que cada commit funcione sozinho.

## O que está implementado e o que é experimental

| Item | Situação |
|---|---|
| Análise, classificação, agrupamento, mensagens e execução sem IA | Implementado e coberto por testes (`tests/smart-commit.test.mjs`). |
| Painel do plano com edição, mover/dividir/juntar/excluir, commit único, confirmação e resultado | Implementado. |
| Personalização pelo histórico e preferências por repositório | Implementado (estatística local dos últimos commits). |
| Detecção de hardware e recomendação | Implementado (Linux, Windows, macOS; a detecção de GPU depende de `nvidia-smi`, `/sys`, `lspci`, CIM ou `system_profiler`). |
| Runtime llama.cpp, downloads com SHA-256, importação de GGUF, benchmark | Implementado. O cliente do `llama-server` é testado com um servidor falso; o download real e a inferência real dependem da rede e do hardware. |
| Qwen2.5-Coder 0.5B e 1.5B Instruct (Q4_K_M, Apache-2.0) | **Experimental.** Rodam pelo llama.cpp; a qualidade das sugestões ainda está em avaliação. |
| T5-small CommitBench | **Indisponível.** Só há pesos em safetensors (encoder-decoder), sem GGUF; precisa de ONNX Runtime, que o Briar ainda não traz. Aparece no catálogo com essa explicação. |
| ONNX Runtime, modelos próprios do Briar | Não implementado. A interface de provider está pronta para recebê-los. |

## Limitações conhecidas

- **Sem Tree-sitter:** a estrutura vem de expressões regulares por linguagem. Funciona bem para declarações comuns, mas pode errar em código muito aninhado, macros, strings com código e linguagens sem suporte (que caem no modo textual). O formato dos dados é o mesmo que um extrator com Tree-sitter produziria, para trocar no futuro.
- Relações entre arquivos são sintáticas (nomes e imports relativos); aliases de import, injeção de dependência e reflexão não são detectados.
- Arquivos binários, com filtros do Git (LFS, fim de linha convertido), links, mudança de modo, novos, apagados e renomeados vão inteiros num commit. Submódulos ficam fora.
- Limites: 1500 arquivos, 400 trechos por arquivo, 1 MB por arquivo para dividir, 48 MB no total.
- No Linux, o Briar oferece as variantes CPU e Vulkan do runtime (a Vulkan também usa GPUs NVIDIA). Para CUDA no Linux, aponte um `llama-server` compilado com CUDA. No Windows, a variante CUDA 12.4 existe, mas tem cerca de 360 MB.
- O benchmark usa 5 exemplos fixos: é uma indicação de velocidade e de formato, não uma medida de qualidade.
- A detecção de revert só reconhece alterações que desfazem exatamente o último commit.
