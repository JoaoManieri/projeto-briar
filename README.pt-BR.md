# GitBriar — cliente Git do time

🇺🇸 [English](README.md)

Cliente Git de desktop gratuito e de código aberto, feito para o time da Hipona Studios. Roda no seu computador, sobre o seu clone local, usando o Git instalado na máquina.

![GitBriar com o grafo do Pindorama](docs/images/hero.png)

## Baixar

| Sistema | Download | Observação |
| --- | --- | --- |
| **Windows** | [**Microsoft Store**](https://apps.microsoft.com/detail/9NR694XNJF3D?mode=direct) | Recomendado: assinado pela Microsoft, atualiza pela Store |
| Windows | [GitBriar-Portable.exe](https://github.com/JoaoManieri/projeto-briar/releases/latest/download/GitBriar-Portable.exe) | Roda sem instalar |
| **Linux** | [**GitBriar-x86_64.AppImage**](https://github.com/JoaoManieri/projeto-briar/releases/latest/download/GitBriar-x86_64.AppImage) | Qualquer distribuição |
| Linux (Ubuntu/Debian) | [GitBriar-amd64.deb](https://github.com/JoaoManieri/projeto-briar/releases/latest/download/GitBriar-amd64.deb) | Aparece no menu de aplicativos |

<a href="https://apps.microsoft.com/detail/9NR694XNJF3D?mode=direct"><img src="https://get.microsoft.com/images/pt-br%20dark.svg" width="180" alt="Baixe na Microsoft"></a>

Todas as versões: [página de Releases](https://github.com/JoaoManieri/projeto-briar/releases).

### Antes de instalar

Não precisa instalar nada antes. Na primeira vez que abre, o GitBriar mostra **Vamos deixar tudo pronto**, no idioma do sistema (português, inglês ou espanhol; dá para trocar no alto da tela):

1. **Git:** se faltar, o GitBriar instala. No Windows usa o winget ou o instalador oficial do Git for Windows; no Linux, o gerenciador de pacotes. O sistema pede a permissão de administrador. O `.deb` já instala o Git junto.
2. **Conta do GitHub (opcional):** **Entrar com o GitHub** abre o navegador com um código para autorizar o GitBriar. Também dá para usar o login do GitHub CLI ou um token.
3. **Nome e e-mail dos commits:** vêm sugeridos da conta do GitHub, inclusive o endereço privado `noreply`.

Para refazer depois: **Configurar Git e GitHub**, no rodapé da tela inicial, ou a engrenagem no canto superior direito (<kbd>Ctrl</kbd>+<kbd>,</kbd>).

### Instalar

- **Windows:** instale pela [Microsoft Store](https://apps.microsoft.com/detail/9NR694XNJF3D?mode=direct). A Microsoft assina o pacote, então o SmartScreen não avisa nada, e as atualizações vêm pela Store. Prefere não instalar? Baixe o `GitBriar-Portable.exe` e abra. Ele ainda não é assinado, então o SmartScreen pode avisar: clique em **Mais informações → Executar assim mesmo**. A assinatura vai vir pela SignPath Foundation ([política de assinatura](CODE_SIGNING_POLICY.md), [passo a passo](docs/assinatura-windows.md)).
- **Linux (AppImage):** `chmod +x GitBriar-x86_64.AppImage` e abra o arquivo.
- **Linux (.deb):** `sudo apt install ./GitBriar-amd64.deb`. Para desinstalar: `sudo apt remove briar`.

Ao abrir, clique em **Escolher pasta…** e selecione o seu clone, por exemplo `~/Projetos/projeto-pindorama`. O caminho fica salvo, e as abas abertas voltam na próxima vez.

Ainda não tem o projeto no computador? Use **Clonar** na mesma tela (veja abaixo).

### Atualizar

O GitBriar procura versão nova ao abrir e depois a cada 4 horas. Para procurar na hora, clique na versão (**GitBriar 0.x.y**) no canto inferior direito.

- **Microsoft Store:** a própria Store atualiza; o GitBriar não procura versão nova.
- **AppImage, .deb e o instalador antigo do Windows:** a nova versão é baixada em segundo plano. Quando terminar, aparece **Reiniciar para atualizar** no topo. No `.deb` a instalação pede a senha de administrador.
- **GitBriar-Portable.exe:** aparece **Versão X disponível**, que abre a página de download. Baixe o novo executável no lugar do antigo.

A atualização automática começou na versão 0.4.0. Quem tem uma versão anterior precisa instalar a 0.4.0 manualmente uma vez.

## GitHub Actions

Abra **GitHub Actions** na lateral do repositório ou clique no indicador de Actions de um commit no grafo. O painel começa na branch atual quando existe uma referência remota correspondente. **Todas as execuções recentes** mostra os workflows recentes do repositório, inclusive execuções de PR cujo `head_sha` não está no grafo local. Escolha o remoto GitHub para consultar forks separadamente (`origin` e `upstream`, inclusive uma URL de push diferente). São aceitos remotos HTTPS, SSH no formato `git@github.com:…` e `ssh://git@github.com/…`, no github.com.

**Uma barra flutuante**, inicialmente recolhida, aparece na parte de baixo do grafo (não sobre o Conflict Radar nem sobre o painel do Actions; dá para desligar em **Configurações → Grafo**) apenas quando há uma execução da branch/commit acompanhado ou uma espera ativa após push. Recolhida, ela mostra o estado da execução, um segmento por job (preenchido conforme os passos terminam), o passo atual, o tempo corrido e quantos outros workflows rodaram no commit; depois de um push, faz a contagem regressiva da espera pelo GitHub. Expandida, lista os workflows do commit, estima quanto falta pelas últimas execuções do mesmo workflow na branch, mostra os 10 últimos resultados, os passos do job em destaque e, quando um job falha, abre no passo que quebrou com as últimas linhas do log (só leitura, buscado apenas para jobs com falha). Jobs paralelos permanecem independentes, sem inventar uma sequência fixa de teste/build/deploy. O SHA testado fica explícito, com aviso quando difere do commit atual. A coluna **GitHub Actions** pode ser exibida ou ocultada em **Configurações → Grafo → Colunas**, com a escolha salva neste computador. A coluna só aparece quando os commits carregados no grafo têm execuções ou uma espera ativa após push. Barra e painel compartilham as consultas de jobs; trocar de aba interrompe consultas de jobs fora da tela.

Cada execução mostra workflow, branch/tag, evento, commit exato, horário, duração, estado e tentativa. Expanda para ver jobs e passos disponíveis; falhas ficam destacadas. **Abrir no GitHub** leva à execução ou aos logs do job no navegador. O grafo associa resultados apenas ao repositório remoto escolhido e ao `head_sha` exato, sem aproveitar o resultado de um commit anterior da mesma branch. Vários workflows e tentativas em cache continuam acessíveis no mesmo commit. Os jobs são consultados apenas para a tentativa selecionada.

Depois de um push bem-sucedido pelo GitBriar, Actions acompanha o repositório de destino, a referência e o SHA enviados por até dois minutos, pois um push pode não disparar workflow. **Aguardando execução**, **Nenhuma execução encontrada** e **Status indisponível** são estados distintos. Execuções pendentes continuam sendo atualizadas depois de trocar de aba; sucesso ou falha gera um aviso discreto no app. Desative os avisos por repositório local no painel. Execuções antigas já concluídas no primeiro carregamento não notificam. Fechar uma aba cancela seu acompanhamento. Os dados de execução e as esperas duram a sessão; as preferências de remoto e avisos ficam salvas.

A funcionalidade usa as APIs oficiais de [execuções de workflow](https://docs.github.com/en/rest/actions/workflow-runs) e [jobs por tentativa](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run-attempt), com a conta GitHub já conectada ao GitBriar para repositórios privados. Tokens com permissões granulares precisam de acesso ao repositório e **Actions: leitura**; organizações podem exigir autorização adicional. As credenciais ficam no backend local. Repositórios públicos podem ser consultados sem login, sujeitos ao limite menor do GitHub. Erros de autenticação, permissão e acesso aparecem no painel.

O GitHub é consultado aproximadamente a cada 15 segundos enquanto o painel está visível ou há execuções/pushes acompanhados; depois, as consultas param. Há cache limitado com ETag, deduplicação, cancelamento de consultas obsoletas e espera progressiva em falhas de rede ou limites da API. O último resultado continua visível como desatualizado se houver erro. Execuções e jobs têm 50 itens por página (até 100 páginas). Cada aba guarda até 300 tentativas, 30 esperas de push e 64 respostas em cache. Uma execução é acompanhada por até 24 horas. O grafo usa apenas execuções recentes já carregadas: uma lista vazia não prova a ausência de workflows históricos. A duração usa os horários de início/atualização da execução. Esta versão é somente leitura: disparar, aprovar, cancelar, reexecutar ou editar workflows fica fora do escopo. Hosts GitHub Enterprise e leitura dos logs dentro do GitBriar não são suportados.

Para validar a interface sem push nem conta GitHub:

```bash
npm run build
node tests/fixtures/actions-app.mjs
# Opcional: BRIAR_FIXTURE_PHASE=running (ou success) para visualizar os estados.
# Abra http://127.0.0.1:4317 (BRIAR_FIXTURE_PORT troca a porta).
```

A fixture cria repositórios descartáveis com dois remotos GitHub, vários workflows, um SHA de PR fora do grafo e um job que falhou na tentativa 2. Siga indicador do grafo → CI → passo `npm test` com falha. Todas as respostas de Actions são simuladas. `npm test` também cobre descoberta atrasada, separação de tentativas, permissões, limites da API, cache, cancelamento, preferências e isolamento entre repositórios.

## O que ele faz

- **Vários repositórios em abas.**
  - O **+** (ou <kbd>Ctrl</kbd>+<kbd>T</kbd>) mostra os repositórios salvos e permite abrir outro clone. Clicar no cartão do repositório, no alto da lateral, faz o mesmo.
  - Cada aba tem o próprio estado. Um push numa aba não trava as outras.
  - A aba mostra a branch atual, um ponto quando há alterações não commitadas e um aviso quando há merge em andamento.
  - <kbd>Ctrl</kbd>+<kbd>Tab</kbd> troca de aba. O botão do meio do mouse fecha a aba.
- **Clonar repositório.** No **+** (ou <kbd>Ctrl</kbd>+<kbd>T</kbd>), escolha **Clonar**.
  - **URL:** cole o endereço (`https://…`, `git@github.com:…` ou um caminho local), escolha a pasta e o nome. O comando aparece antes, e o andamento (fase, %, velocidade) aparece durante, com **Cancelar**.
  - **GitHub:** conecte a conta e escolha na lista os seus repositórios, os das organizações e aqueles em que você colabora, com filtro. Dá para escolher SSH ou HTTPS; o padrão segue o que o GitHub CLI usa.
  - Para conectar: **Entrar com o GitHub** (abre o navegador com um código para autorizar), o login do **GitHub CLI** (`gh auth login`) ou um **token de acesso pessoal** com o escopo `repo` ([criar token](https://github.com/settings/tokens/new?description=Briar&scopes=repo,workflow,read:org,user:email)).
  - O token fica cifrado pelo cofre do sistema; sem cofre, vale só até fechar o GitBriar. Ele serve para a API do GitHub e para clone, fetch, pull e push em remotos `https://github.com`. Vai para o Git como cabeçalho HTTP e nunca para a URL do remoto nem para o `.git/config`. Remotos SSH e de outros servidores continuam com a autenticação do sistema.
  - Quando termina, o clone abre numa aba nova. Dá para voltar às outras abas enquanto ele roda: o **+** fica girando.

  ![Tela de clone](docs/images/clone.png)
- **Descartar alterações (lixeira vermelha no WIP).**
  - Em cada arquivo (passe o mouse sobre ele), ou em **Descartar** acima da lista para todos de uma vez. Sempre pede confirmação.
  - O arquivo volta a ficar como no último commit: arquivos apagados voltam e arquivos novos somem.
  - Nada se perde de vez. As alterações vão para o stash do Git como "GitBriar: descartado…" e o aviso que aparece depois tem **Desfazer**. Mais tarde dá para recuperar com `git stash list` e `git stash apply`.
- **Stash do WIP.**
  - **Stash**, na barra de ações acima do grafo ou no painel de alterações, guarda as alterações e limpa a área de trabalho. Dá para guardar só o que está marcado para o commit e escolher se os arquivos novos entram.
  - Os stashes ficam na seção **Stashes** da lateral. Clicar num deles abre as opções e mostra os arquivos e o diff: **Pop** (aplica e remove), **Aplicar** (mantém guardado), **Branch** (cria uma branch onde o stash foi feito e o aplica ali) e **Apagar**, que tem **Desfazer** logo depois.
  - **Pop**, ao lado do Stash, traz de volta o stash mais recente.
  - Se aplicar der conflito, os arquivos vão para "Conflitos" no WIP e o stash continua guardado.
- **Conflict Radar.** Use o botão na lateral do repositório para prever conflitos de integração. Por padrão, o GitBriar verifica o que aconteceria se as branches locais e remotas fossem integradas na branch atual, com prioridade para as locais. Em **Configurações**, você também pode comparar a branch atual, todas as locais ou remotas selecionadas contra um destino fixo, ou montar pares de origem → destino. Para o modo com destino fixo, o GitBriar sugere a branch padrão conhecida do remoto ou um nome comum. O monitoramento automático e as notificações são configuráveis por repositório.
  - O radar verifica os commits das branches ao abrir o repositório, depois de um fetch bem-sucedido ou de uma mudança nas referências e quando você pede uma atualização. Ele reutiliza resultados enquanto os commits comparados e as configurações relevantes do Git forem os mesmos. A [previsão local do Git](https://git-scm.com/docs/git-merge-tree) preserva HEAD, index, área de trabalho e referências. As branches remotas refletem o último fetch. Um aviso aparece quando um par já verificado desenvolve um conflito novo ou diferente.
  - **Verde** indica que o Git não detectou conflitos, **azul** indica fast-forward possível e **cinza** indica que a origem já está integrada. **Vermelho** indica conflito. Um contorno tracejado destaca o commit mais recente da origem. Clique no triângulo do grafo ou da lateral para ver caminhos completos, tipos de conflito, autores dos commits, bases comuns e diffs. **Amarelo** indica resultado desatualizado, indisponível, erro ou ausência de ancestral comum no histórico local. O ícone giratório indica verificação em andamento.
  - Cada verificação cobre até 40 pares. Os detalhes mostram até 200 arquivos em conflito e 50 commits exclusivos por lado. Diffs grandes podem aparecer abreviados ou ficar indisponíveis. Clones rasos ou parciais podem não ter todo o histórico ou os objetos necessários. Branches divergentes exigem uma versão do Git com o modo moderno do `merge-tree`. O GitBriar pula simulações que possam executar drivers ou filtros externos. Um resultado limpo cobre conflitos do Git. Revise e teste o código integrado separadamente. O radar nunca faz merge. **Abrir previsão de merge** leva à confirmação habitual para destinos locais elegíveis.
- **Smart Commit com IA local.** No painel **Alterações**, o botão **✨** ao lado da mensagem preenche o resumo e a descrição quando as alterações cabem num commit só; quando não cabem, sugere uma sequência de commits organizados para o WIP: quais trechos vão juntos, tipo, escopo, mensagem (Conventional Commits ou livre, em português, inglês ou espanhol) e ordem.
  - Dá para editar tudo antes: mover trechos entre commits, dividir um arquivo, juntar ou tirar commits do plano, reescrever as mensagens. Nada é commitado sem confirmação.
  - Roda no computador: sem nuvem, sem chave de API, sem telemetria de código. Sem modelo, as sugestões vêm de regras (estrutura do código, imports, testes, docs, lockfiles e o histórico do repositório).
  - Modelos locais opcionais pelo llama.cpp: Qwen2.5-Coder 0.5B e 1.5B (experimentais). Em **Configurações → IA local**, o GitBriar mostra o hardware detectado, recomenda um modelo e só baixa o runtime ou um modelo quando você pede, conferindo o SHA-256. Também dá para importar um GGUF próprio.
  - A análise só lê o repositório. Cada commit é montado num índice temporário, com hooks e assinatura valendo, e o GitBriar confere HEAD, stage e arquivos antes de cada passo. O que fica fora continua no WIP; o que estava preparado continua preparado. Se um commit falhar, ele para e não desfaz nada sozinho.
  - Detalhes, arquitetura e limitações: [docs/smart-commit.md](docs/smart-commit.md).
- **Checkout com duplo clique.** Numa branch remota cuja local já existe (ex.: `origin/main` com `main`), o GitBriar troca para a local e a atualiza até o remoto quando possível. Se elas divergiram, ele avisa para fazer merge.
- **Arrastar para fazer merge.** Arraste uma branch sobre outra: na lateral, num rótulo do grafo ou no seletor de branch acima do grafo.

  ![Prévia do merge com conflitos previstos](docs/images/merge-preview.png)

  - Antes do merge aparece quantos commits entram e quais arquivos vão dar conflito.
  - Se o destino não é a branch atual, o GitBriar faz o checkout dele antes.
  - Se o destino é remoto, o merge vai para a branch local equivalente. Depois é só dar **Push**.
  - **Fast-forward:** se o destino só está atrás, na mesma linha, o GitBriar apenas avança a branch. Quando não é a branch atual, isso acontece sem checkout, e você continua onde está. O WIP não precisa estar limpo nesse caso.
  - Uma branch local atrás do remoto mostra ↓N na lateral. O botão ⏩ (ou **Fast-forward até origin/…** no botão direito) a atualiza sem trocar de branch.
- **Pull request e merge request da feature.** O botão ao lado do **Merge** (ou botão direito numa branch → **Abrir pull request…**) abre um pull request no GitHub ou um merge request no GitLab com todo o trabalho da branch.
  - O GitBriar lista os commits que o destino ainda não tem e sugere título e descrição a partir deles (commits no padrão Conventional Commits ficam agrupados em funcionalidades, correções etc.). Dá para editar tudo, marcar como rascunho e, no GitLab, apagar a branch depois do merge.
  - Se a branch ainda não está no remoto (ou está atrás), ela é enviada antes, sem force push. Se já existe um pedido aberto para ela, aparece o link dele em vez de criar outro.
  - Sem conta conectada, o GitBriar envia a branch e abre a página de criação no navegador, já preenchida.
- **Branch protegida.** Quando o push é recusado porque o destino só aceita alterações por PR/MR (GitHub `GH006` ou rulesets, branches protegidas do GitLab), o GitBriar explica e oferece abrir o pedido a partir da branch de feature que entrou no merge. Se nenhuma branch tem esses commits, ele cria uma a partir do commit atual. O diálogo de merge também avisa antes quando o destino é protegido no GitHub ou no GitLab.
- **Conflitos visíveis até alguém resolver.**
  - Uma faixa vermelha fica acima do grafo e a branch aparece como **CONFLITO**. Isso continua mesmo depois de fechar e abrir o app, porque é o estado do próprio Git.
  - Cada arquivo abre num editor por trecho, com *sua versão* e *recebida* lado a lado e os botões *Usar a minha*, *Usar a recebida* ou *As duas*.
  - Depois, **Concluir merge** ou **Abortar**.

  ![Editor de conflitos](docs/images/conflict-editor.png)
- **Rodar uma branch com um clique.** Salve comandos como `npm run dev` por repositório e dê play na branch atual, em outra branch (com checkout antes) ou numa worktree (na pasta dela, sem checkout). A saída aparece abaixo do grafo, com parar, rodar de novo e o endereço local. Também dá para rodar o comando a cada checkout. Variáveis suas entram no comando como `{{PORT}}` (sem conflito com o `${PORT}` do shell) e no ambiente do programa; se as chaves forem do próprio comando, desligue a troca nele. Os comandos ficam no seu computador e nunca são lidos do repositório.
- **Botão direito em branches, tags e commits** (na lateral, no grafo e na lista "+N").
  - **Branch:** as ações aparecem em relação à branch atual: fast-forward, merge, rebase da atual sobre ela, cherry-pick da ponta dela para a atual, reset da atual até ela, checkout, push (inclusive de uma branch que não é a atual), acompanhar ou parar de acompanhar a branch remota, renomear, criar tag ali, apagar a local, apagar no remoto ou as duas.
    - A branch atual não pode ser apagada.
    - Se os commits dela não estão em nenhuma outra branch, o GitBriar recusa até você marcar "Apagar mesmo assim".
  - **Criar tag:** o nome já vem com o próximo número da última tag criada (`v1.0.4` → `v1.0.5`).
    - Não deixa repetir uma tag que já existe.
    - Com mensagem, vira tag anotada.
    - A caixa "Enviar a tag (push)" vem marcada.
  - **Tag:** push para o remoto, localizar no grafo, apagar local, apagar no remoto ou nos dois.
  - **Commit:** criar branch ou tag ali, checkout do commit (HEAD destacado), cherry-pick para a branch atual, revert, reset da atual até ele (soft, mixed ou hard), copiar o hash ou a mensagem.
    - Cherry-pick, revert e rebase que param em conflito usam o mesmo editor de conflitos do merge, com continuar, pular e abortar.
    - Logo depois de cherry-pick, revert, reset ou rebase, o aviso oferece **Desfazer**. O reset hard guarda o WIP num stash antes.
- **Grafo** colorido, uma faixa por linha de desenvolvimento, em linhas retas com cantos arredondados e as iniciais do autor em cada commit. A branch atual fica sempre na primeira coluna, e os commits que não estão nela aparecem esmaecidos.
  - As colunas têm largura ajustável: arraste a divisa entre os títulos (duplo clique volta ao padrão). Com a janela estreita, a coluna do hash sai para a mensagem caber.
  - As raias do grafo não se espremem: as que não cabem na coluna se recolhem numa faixa fina na borda direita, e voltam ao alargar a coluna.
  - Quando um commit tem várias branches, aparece **+N**. Ao passar o mouse abre a lista delas: clique numa para fazer checkout, ou arraste para fazer merge.
- **WIP:** a linha no topo do grafo mostra os arquivos ainda não commitados. No painel **Alterações** eles aparecem agrupados por pasta, com as linhas somadas e removidas. Marque a bolinha de um arquivo para incluí-lo no commit (stage) e clique no nome para ver o diff. Só a lista de arquivos rola: o resumo, a descrição e o botão de commit ficam sempre visíveis, e <kbd>Ctrl</kbd>+<kbd>Enter</kbd> faz o commit.
- **Pull** (fast-forward ou com merge), **Push** (cria o upstream na primeira vez; quando a branch divergiu depois de um rebase, oferece o push forçado seguro, com `--force-with-lease`, só se você marcar), **Fetch** e **Branch**.
- Histórico das operações Git da sessão (ícone de terminal).
- **Configurações** (engrenagem no canto superior direito ou <kbd>Ctrl</kbd>+<kbd>,</kbd>):
  - **Grafo:** quais colunas aparecem (Branch/Tag, Autor, Data, SHA), foto ou iniciais do autor, data completa ou relativa (há 3 h) e se os commits fora da branch atual ficam esmaecidos. A foto vem da conta do GitHub ligada ao e-mail do commit ou do Gravatar; com ela desligada (o padrão), nada é consultado fora do computador. No painel do commit, a foto e o nome do autor levam ao perfil da pessoa no GitHub ou no Gravatar.
  - **Nome e e-mail** dos commits para todos os repositórios e, se quiser, outros só para o repositório aberto (o e-mail do trabalho num, o pessoal no outro).
  - **GitHub e remoto:** conectar ou desconectar a conta e o intervalo da busca automática no remoto (desligada, 3, 10 ou 30 min).
  - **Git:** as configurações mais usadas com nome em português (branch inicial, fim de linha, pull com rebase ou merge, prune, upstream automático, rerere) e um editor com todas as chaves do `~/.gitconfig` ou do `.git/config` do repositório.
  - **IA local:** hardware detectado, runtime llama.cpp, modelos (baixar, usar, remover, importar, benchmark), onde rodar (CPU/GPU), idioma e formato das mensagens, agrupamento e preferências por repositório.
  - **Idioma:** português, inglês ou espanhol, ou automático (segue o idioma do sistema). Troca na hora, sem reiniciar.

O push forçado só acontece quando você pede, e com `--force-with-lease`: se alguém enviou commits depois do seu último fetch, ele é recusado. A troca de branch é bloqueada quando há alterações em arquivos rastreados (arquivos novos não atrapalham). Push, pull e fetch usam a configuração de Git/SSH já existente: o GitBriar nunca pede senha. O token do GitHub é opcional e serve para listar e clonar repositórios, acompanhar o Actions e abrir pull requests.

Cada pessoa usa o GitBriar no próprio computador, com o próprio clone. O time continua se comunicando pelo remoto Git (push/pull).

## Desenvolver

Requer **Node.js 22.13+** e **Git**.

```bash
npm install
npm run app        # compila a interface e abre o GitBriar numa janela
npm run dev        # modo navegador com recarga automática: http://127.0.0.1:5173
npm test           # testes com repositórios temporários (não tocam no Pindorama)
```

No modo navegador dá para indicar o clone ao iniciar: `npm run dev -- --repo ~/Projetos/projeto-pindorama`. O servidor Git reinicia ao detectar mudanças no código e usa uma porta separada para rodar junto com o aplicativo instalado.

Estrutura:

- `src/`: interface (React).
- `server/`: operações Git, chamando o `git` do sistema (`git.mjs`), clone (`clone.mjs`), conta do GitHub e login pelo navegador (`github.mjs`) e primeiro uso: instalar o Git, nome e e-mail (`setup.mjs`); configurações do Git (`config.mjs`), preferências da interface (`prefs.mjs`) e fotos dos autores (`avatars.mjs`).
- `electron/`: janela do aplicativo.
- `tests/`: testes da camada Git, do primeiro uso, das configurações e do grafo.

O login pelo navegador usa o OAuth App do GitBriar, cujo Client ID fica em `OAUTH_CLIENT_ID` (`server/github.mjs`). Para testar com outro app: `BRIAR_GITHUB_CLIENT_ID=… npm run app`.

## Publicar uma versão

Os links de download e a atualização automática usam sempre a Release mais recente do repositório `JoaoManieri/projeto-briar`.

O workflow **CI** executa os testes no Linux e no Windows e depois compila a interface, em pushes na `main` e pull requests com destino à `main`. Ele usa apenas permissão de leitura do repositório e não publica artefatos nem releases.

**Por padrão, um push na `main` também publica uma versão nova.** O workflow **Instaladores** (`.github/workflows/build.yml`) faz o seguinte:

1. Calcula a versão com `scripts/next-version.mjs`. Normalmente é a última tag mais 1 no patch (`v0.6.2` → `0.6.3`).
2. Gera os instaladores de Windows e Linux com essa versão.
3. Publica a Release `vX.Y.Z` com os instaladores e os arquivos da atualização automática. A tag é criada nesse momento.

- **Subir minor ou major:** mude a versão no `package.json` (ex.: `0.7.0`) e faça o push. Se ela for maior que a última tag, vale ela. Depois disso o patch volta a subir sozinho.
- **Push com CI, sem Release:** ponha `[skip release]` na mensagem do commit enviado (o commit de merge, quando houver). Assim, os testes e o build rodam sem criar release, tag ou alterar a versão. `[skip ci]` pula todos os workflows disparados pelo push. Pushes que só mexem em arquivos `.md`, `LICENSE` ou `.gitignore` também não geram Release.
- **Versão automática:** o workflow cria a tag ao publicar; normalmente não é preciso criar tags `v*` à mão.
- **Publicar uma tag existente:** execute **Instaladores** manualmente a partir da `main` e preencha `tag` (por exemplo, `v1.0.1`). Os instaladores usam o commit exato e a versão dessa tag, sem avançá-la nem movê-la. Deixe o campo vazio para calcular a próxima versão. Uma release já publicada não é substituída.
- Se o build falhar, a Release fica como rascunho e nada chega aos usuários. O próximo push tenta de novo com o mesmo número.
- **Microsoft Store:** com as variáveis `MSSTORE_*` cadastradas, o workflow também gera o pacote `.appx` (artefato `briar-store`), que é enviado pelo Partner Center. Veja [docs/microsoft-store.md](docs/microsoft-store.md).
- **Assinatura do Windows:** quando a SignPath estiver configurada, o workflow assina o `Briar.exe`, o instalador e o portátil e espera aprovação no site da SignPath. Veja [docs/assinatura-windows.md](docs/assinatura-windows.md).

Para gerar e publicar à mão (só se o GitHub Actions estiver fora do ar):

1. Suba a versão em `package.json` (ex.: `0.4.1`).
2. Gere os instaladores. Eles saem em `release/`, sem a versão no nome, para os links continuarem valendo.
   - **No Windows:** `npm ci` e depois `npm run dist:win`. Gera `Briar-Setup.exe`, `GitBriar-Portable.exe`, `Briar-Setup.exe.blockmap` e `latest.yml`. O instalador não aparece nos links do README (no Windows o caminho é a Store ou o portátil), mas continua na Release para a atualização automática de quem já o instalou.
   - **No Linux:** `npm ci` e depois `npm run dist:linux`. Gera `GitBriar-x86_64.AppImage`, `GitBriar-amd64.deb` e `latest-linux.yml`.
   - Os arquivos `.yml` e `.blockmap` são o que a atualização automática lê. Envie-os junto com os instaladores.
3. Crie a Release e envie os arquivos. Com o GitHub CLI:

   ```bash
   gh release create v0.4.1 --title "GitBriar 0.4.1" --notes "O que mudou…"
   gh release upload v0.4.1 release/Briar-Setup.exe release/GitBriar-Portable.exe release/Briar-Setup.exe.blockmap release/latest.yml   # do Windows
   gh release upload v0.4.1 release/GitBriar-x86_64.AppImage release/GitBriar-amd64.deb release/latest-linux.yml                          # do Linux
   ```

   Também dá para arrastar os arquivos na página da Release, no site do GitHub.

O ícone sai de `public/favicon.svg`. Para regenerar: `npx electron scripts/make-icon.mjs`.

## Limites

- **Histórico carregado:**
  - O grafo carrega até 300 commits recentes de todas as referências e até 300 ancestrais do HEAD. Pontas tracejadas indicam ancestrais fora desse recorte.
  - Commits de merge mostram os pais em vez de um diff.
- **Diffs:** a revisão é por arquivo inteiro e cada diff vai até 250 KB.
- **Atualização:**
  - O estado é relido a cada 15 s, ao voltar à janela e após cada operação.
  - Fetch só acontece quando você clica nele ou num pull.
