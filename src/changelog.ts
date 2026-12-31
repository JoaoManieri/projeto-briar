// Novidades de cada versão, em Configurações → Novidades (a mais nova primeiro).
// Como acrescentar uma versão:
// - Cada push na main vira uma Release com o número de scripts/next-version.mjs (última tag + 1 no
//   patch, ou o package.json se for maior). Use esse número e a data do push.
// - Escreva em português, dentro de msg(), só o que a pessoa nota no app (nada de CI, docs ou refatoração).
//   Pode usar <b> e <kbd>. Cada item precisa de inglês e espanhol em locales/changelog.json: o teste
//   de i18n (npm test) acusa o que faltar.
// - Versões sem nada visível (só CI, por exemplo) ficam de fora.
import {msg} from './i18n';

export type Release={version:string;date:string;items:string[]};

// Compara versões x.y.z: negativo se a vier antes de b.
export function compareVersions(a:string,b:string){
  const x=a.split('.').map(Number),y=b.split('.').map(Number);
  for(let i=0;i<3;i++)if((x[i]||0)!==(y[i]||0))return (x[i]||0)-(y[i]||0);
  return 0;
}
// Versões que a pessoa ainda não viu nas Novidades. Sem nenhuma vista, só a mais nova (quem acabou de instalar
// não precisa do histórico inteiro).
export function unseenReleases(seen:string,list:Release[]=CHANGELOG){
  if(!list.length)return [];
  if(!seen)return [list[0]];
  return list.filter(r=>compareVersions(r.version,seen)>0);
}

export const CHANGELOG:Release[]=[
  {version:'1.1.4',date:'2026-12-31',items:[
    msg("<b>Rodar uma branch com um clique</b>: salve comandos como <b>npm run dev</b> no repositório e dê play na branch atual, em outra branch (com checkout antes) ou numa worktree, na pasta dela. A saída aparece abaixo do grafo, com o endereço local para abrir."),
    msg("Dá para rodar o comando sozinho a cada checkout: ligue a opção em <b>Configurar comandos</b>."),
    msg("Os comandos aceitam <b>variáveis</b> suas, como a porta: escreva o nome entre chaves duplas no comando. O programa também as recebe como variáveis de ambiente."),
  ]},
  {version:'1.1.3',date:'2026-12-25',items:[
    msg("Agora dá para fazer <b>checkout de worktrees</b>: duplo clique na worktree, ou em uma branch aberta nela. Em Configurações, Barra de projetos, escolha se ela abre em <b>outra aba</b> ou na <b>mesma aba</b>, com uma moldura laranja para lembrar onde você está."),
    msg("As worktrees aparecem na lateral e no grafo, e dá para convertê-las em branch ou limpar o registro das que perderam a pasta."),
    msg("<b>WIP automático</b>: checkout, merge, rebase e pull guardam suas alterações não commitadas num stash e as devolvem depois."),
  ]},
  {version:'1.1.2',date:'2026-12-10',items:[
    msg("<b>Merge</b> agora sempre cria um commit de merge, mesmo quando a branch de destino só está atrás. Quando dá para só avançar, o diálogo de merge oferece <b>Fast-forward</b> como opção à parte."),
  ]},
  {version:'1.1.1',date:'2026-12-08',items:[
    msg("Editor de conflitos novo: cada trecho em conflito vira um cartão com a sua versão, a recebida e a <b>base</b>, com as diferenças destacadas por palavra. Escolha um lado, os dois, ou <b>monte</b> o resultado clicando nas palavras ou linhas que devem ficar de cada lado, e ajuste o resultado à mão se quiser."),
    msg("<b>Sugerir com IA</b>: a IA local propõe uma resolução que combina os dois lados, com uma explicação curta, para você revisar antes de salvar. Trechos simples (só um lado mudou, ou só espaços diferem) se resolvem com um clique."),
    msg("Também dá para editar o arquivo inteiro como texto ou abrir o conflito no editor do sistema ou numa ferramenta de merge (Meld, KDiff3, VS Code…). Atalhos: <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> escolhem o lado, <kbd>M</kbd> monta, <kbd>E</kbd> edita e <kbd>J</kbd> <kbd>K</kbd> passam de um trecho a outro."),
    msg("Pull requests e merge requests abertos aparecem como um selo (<b>#12</b> ou <b>!12</b>) nas branches, na lista e no grafo. Um clique abre o pedido no navegador, e o menu da branch oferece abrir o que já existe em vez de criar outro."),
    msg("Ao abrir um pull request ou merge request, dá para escolher <b>revisores</b>, <b>responsáveis</b> e <b>etiquetas</b> (com sugestão pelo tipo da mudança), além de rascunho e apagar a branch depois do merge."),
  ]},
  {version:'1.1.0',date:'2026-12-08',items:[
    msg("Botão direito em branches e commits com ferramentas avançadas: <b>rebase</b>, <b>cherry-pick</b>, <b>revert</b>, <b>reset</b> (soft, mixed ou hard), checkout de um commit, renomear branch, acompanhar ou parar de acompanhar a branch remota e push de uma branch que não é a atual."),
    msg("Logo depois de cherry-pick, revert, reset ou rebase, o aviso oferece <b>Desfazer</b>. Quando param em conflito, eles usam o mesmo editor de conflitos do merge, com continuar, pular e abortar. O reset hard guarda suas alterações num stash antes."),
    msg("<b>Push forçado seguro</b> quando a branch divergiu depois de um rebase: só acontece se você marcar, e é recusado se alguém enviou commits depois do seu último fetch."),
    msg("Soltar uma branch sobre outra abre um menu com <b>fast-forward</b> (quando dá), <b>merge</b>, <b>rebase</b> e <b>abrir pull request / merge request</b>."),
    msg("<b>Abrir pull request</b> (GitHub) ou <b>merge request</b> (GitLab) pelo menu da branch. Quando o push é recusado porque a branch é protegida, o GitBriar oferece abrir um."),
    msg("Dar checkout numa branch remota quando a local tem commits que não estão lá agora mostra quais commits sairiam e oferece <b>Voltar para a origem</b>, com Desfazer logo depois."),
    msg("Barra de projetos configurável em Configurações → <b>Barra de projetos</b>: o que cada aba mostra, botão de fechar sempre visível, ordem e nomes. As abas também mudam de ordem arrastando, ganham <b>Renomear aba</b> no botão direito e se movem com <kbd>Ctrl+Shift+PageUp</kbd> e <kbd>Ctrl+Shift+PageDown</kbd>."),
    msg("Configurações reorganizadas em grupos (GitBriar, Git e Conexões), com a seção <b>Geral</b> nova e uma busca no menu. <b>Receber versões beta</b> agora fica em Configurações → Geral."),
  ]},
  {version:'1.0.18',date:'2026-12-07',items:[
    msg("No Linux (AppImage e .deb), dá para testar as novidades antes: ligue <b>Receber versões beta</b> em Configurações → Novidades. As versões estáveis continuam chegando normalmente."),
    msg("Botões <b>Criar token no GitLab</b> e <b>Criar token na Vercel</b> nas Configurações, com <b>Copiar link</b> para quando o navegador não abre."),
  ]},
  {version:'1.0.15',date:'2026-12-06',items:[
    msg("<b>GitLab</b> integrado: conecte pelo GitLab CLI ou com um token, no gitlab.com ou num servidor próprio, e clone, faça fetch, pull e push sem digitar senha."),
    msg("O painel de <b>CI/CD</b> acompanha também os pipelines do GitLab CI e os deploys da <b>Vercel</b> de cada commit, com aviso ao terminar e as linhas do log quando o build falha."),
    msg("Um repositório sem remoto pode ser publicado no GitHub ou no <b>GitLab</b>, na sua conta ou num grupo."),
    msg("Na versão da Microsoft Store, um aviso mostra quando sai uma versão nova na Store, com um botão que abre a página do GitBriar lá."),
  ]},
  {version:'1.0.9',date:'2026-12-05',items:[
    msg("O Briar agora se chama <b>GitBriar</b>. Suas configurações, abas e repositórios salvos continuam iguais."),
    msg("No Windows, o GitBriar chega pela <b>Microsoft Store</b>: assinado pela Microsoft, sem aviso do SmartScreen e com atualização pela própria Store. Quem prefere não instalar continua com o executável portátil."),
  ]},
  {version:'1.0.8',date:'2026-12-05',items:[
    msg("O botão <b>Novidades</b> no canto superior esquerdo abre a lista do que mudou em cada versão. Quando sai uma versão nova, ele pulsa e um balão resume o que chegou."),
  ]},
  {version:'1.0.7',date:'2026-12-05',items:[
    msg("Barra do GitHub Actions redesenhada: recolhida, mostra o estado, o progresso de cada job, o passo atual, o tempo corrido e quantos outros workflows rodaram no commit."),
    msg("Expandida, ela estima quanto falta pelas últimas execuções da branch, mostra os passos do job em destaque e, quando um job falha, abre direto no passo que quebrou com as últimas linhas do log."),
    msg("Depois de um push, a barra mostra a espera pelo GitHub com uma contagem regressiva."),
  ]},
  {version:'1.0.6',date:'2026-12-05',items:[
    msg("Depois que o Smart Commit cria os commits, a janela fecha sozinha e um aviso no canto inferior direito resume o resultado. Clique nele para ver a lista completa."),
    msg("A barra do GitHub Actions aparece só sobre o grafo e pode ser desligada em Configurações → Grafo."),
  ]},
  {version:'1.0.5',date:'2026-12-05',items:[
    msg("O Smart Commit agora fica no botão <b>✨</b> ao lado do resumo do commit: quando as alterações cabem num commit só, ele preenche o resumo e a descrição. Quando sugere vários commits, o plano abre numa janela por cima do app."),
    msg("As listas de opções dos menus suspensos ficaram legíveis no tema escuro."),
  ]},
  {version:'1.0.4',date:'2026-12-05',items:[
    msg("Smart Commit no painel Alterações: o GitBriar lê o WIP e sugere uma sequência de commits, com tipo, escopo, mensagem, ordem e o motivo de cada grupo. Nada é commitado antes da sua confirmação."),
    msg("Edite o plano antes de executar: mensagens, ordem, juntar commits, mover trechos entre commits, dividir arquivos, tirar commits do plano ou fazer um commit único."),
    msg("O que você já tinha preparado e ficou fora do plano continua preparado. Se um commit falhar, o GitBriar para ali sem desfazer nada."),
    msg("Configurações → IA local: hardware detectado, modelos Qwen2.5-Coder via llama.cpp (experimentais), benchmark e importação de GGUF. Tudo roda no computador, e os downloads só acontecem quando você pede."),
  ]},
  {version:'1.0.3',date:'2026-12-04',items:[
    msg("A barra de Actions fica oculta em branches sem execuções nem espera ativa, mesmo quando o repositório tem workflows cadastrados. A coluna do grafo também fica oculta quando não há resultados para os commits exibidos."),
  ]},
  {version:'1.0.2',date:'2026-12-04',items:[
    msg("A barra de progresso fica oculta nos repositórios sem workflows ativos do GitHub Actions."),
    msg("Coluna GitHub Actions no grafo, com opção de exibir ou ocultar em Configurações → Grafo → Colunas. A escolha fica salva neste computador."),
    msg("A barra do GitHub Actions começa recolhida, com o workflow e o estado à vista. Expanda para ver os jobs e o progresso."),
  ]},
  {version:'1.0.1',date:'2026-12-04',items:[
    msg("GitHub Actions na lateral do repositório: acompanhe workflows, veja jobs e passos com falha e abra a execução no GitHub."),
    msg("Indicadores no grafo mostram as execuções do commit exato, com escolha de remoto para separar o fork do repositório de origem."),
    msg("Barra flutuante com os jobs reais do workflow como estágios, seus estados e o progresso, incluindo jobs paralelos."),
    msg("Depois de um push, o GitBriar acompanha a execução e avisa sobre sucesso ou falha mesmo depois de trocar de aba. Os avisos podem ser desativados por repositório."),
    msg("Conflict Radar: previsão de conflitos entre branches, com indicadores no grafo e detalhes de arquivos, commits e diferenças, sem alterar o trabalho local."),
    msg("Botão direito nos arquivos para copiar nomes e caminhos ou localizar o arquivo no explorador."),
  ]},
  {version:'0.7.1',date:'2026-12-04',items:[
    msg('Novidades de cada versão nas Configurações.'),
    msg('Mensagens longas de commit rolam dentro de uma caixa própria: o autor, as branches e os arquivos continuam à vista.'),
    msg('Links compridos na mensagem do commit quebram a linha em vez de empurrar o painel para o lado.'),
  ]},
  {version:'0.7.0',date:'2026-12-03',items:[
    msg('Tela de Configurações (engrenagem ou <kbd>Ctrl+,</kbd>): colunas do grafo, formato da data, nome e e-mail, conta do GitHub e opções do Git.'),
    msg('Interface em português, inglês e espanhol, com troca na hora.'),
    msg('Foto dos autores pelo GitHub ou pelo Gravatar, com link para o perfil no painel do commit.'),
    msg('Raias do grafo com espaçamento fixo: as que não cabem se recolhem na borda.'),
  ]},
  {version:'0.6.10',date:'2026-12-02',items:[
    msg('Visual novo: painéis translúcidos, abas em pílula e a fonte Geist embutida no app.'),
    msg('Grafo em linhas retas com cantos arredondados e as iniciais do autor em cada commit.'),
    msg('Colunas com largura ajustável: arraste a divisa; duplo clique restaura.'),
    msg('Alterações numa lista só, agrupada por pasta, com as linhas somadas e removidas de cada arquivo e <kbd>Ctrl+Enter</kbd> para commitar.'),
  ]},
  {version:'0.6.9',date:'2026-11-23',items:[
    msg('Login no GitHub pelo navegador, sem precisar criar um token.'),
  ]},
  {version:'0.6.8',date:'2026-11-23',items:[
    msg('Assistente de primeiro uso: instala o Git, conecta o GitHub e configura o nome e o e-mail dos commits.'),
  ]},
  {version:'0.6.7',date:'2026-11-11',items:[
    msg('Clonar um repositório por URL ou escolhendo na lista da sua conta do GitHub, inclusive os privados.'),
    msg('Tela inicial com <b>Abrir</b> e <b>Clonar</b>.'),
    msg('O token do GitHub fica guardado no cofre do sistema.'),
    msg('Caixa de commit fixa no rodapé do painel e bloco de conflito que não fica espremido em arquivo longo.'),
  ]},
  {version:'0.6.6',date:'2026-11-05',items:[
    msg('Fast-forward de branch atrasada: a lateral mostra ↓N e um botão para avançar, e o merge por arrastar só avança a branch quando ela está atrás.'),
  ]},
  {version:'0.6.5',date:'2026-11-05',items:[
    msg('Arrastar para merge funciona quando várias branches apontam para o mesmo commit.'),
  ]},
  {version:'0.6.4',date:'2026-11-05',items:[
    msg('Stash: guardar, aplicar, pop, apagar e criar uma branch a partir de um stash.'),
  ]},
  {version:'0.6.1',date:'2026-11-05',items:[
    msg('Fetch automático em segundo plano.'),
  ]},
  {version:'0.6.0',date:'2026-11-04',items:[
    msg('Criar tags, com push opcional.'),
    msg('Atualização automática pelo próprio app.'),
  ]},
  {version:'0.3.0',date:'2026-11-04',items:[
    msg('Primeira versão: grafo de commits, checkout, merge arrastando uma branch sobre a outra, com prévia dos conflitos, e resolução de conflitos por trecho.'),
    msg('Instaladores para Windows e Linux.'),
  ]},
];
