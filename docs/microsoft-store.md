# Microsoft Store

Na Store, a Microsoft assina o pacote depois da aprovação: quem instala por lá não vê o aviso do SmartScreen e recebe as atualizações pela própria Store. O instalador das Releases (`Briar-Setup.exe`) continua existindo; a assinatura dele é a da SignPath ([assinatura-windows.md](assinatura-windows.md)).

O repositório já está pronto:

- `package.json` → `build.appx`: id do aplicativo, cor de fundo, idiomas e nome do arquivo.
- [`build/appx/`](../build/appx/): imagens dos blocos e do logo da Store, feitas a partir de `build/icon.png`.
- [`scripts/store-build.mjs`](../scripts/store-build.mjs): gera o `.appx` com a identidade do Partner Center.
- [`.github/workflows/build.yml`](../.github/workflows/build.yml): gera o `.appx` no runner do Windows quando a variável `MSSTORE_IDENTITY_NAME` existe e, com `MSSTORE_SUBMIT=true`, envia para a Store (veja "Envio automático").
- [`electron/updater.mjs`](../electron/updater.mjs): na versão da Store (`process.windowsStore`), o Briar não procura nem baixa atualizações.

## 1. Identidade do pacote

Depois de reservar o nome no Partner Center, abra o app e vá em **Gerenciamento do produto → Identidade do produto**. Copie:

| Partner Center | Variável |
|---|---|
| `Package/Identity/Name` | `MSSTORE_IDENTITY_NAME` |
| `Package/Identity/Publisher` (começa com `CN=`) | `MSSTORE_PUBLISHER` |
| `Package/Properties/PublisherDisplayName` | `MSSTORE_PUBLISHER_NAME` |
| o nome reservado, se não for `Briar` | `MSSTORE_DISPLAY_NAME` |

O nome exibido no pacote tem de ser igual a um nome reservado na conta, senão a Store recusa o envio.

Esses valores não são secretos (vão dentro do pacote publicado). No GitHub, cadastre-os em **Settings → Secrets and variables → Actions → Variables**.

## 2. Gerar o pacote

- **Pelo GitHub Actions:** com as variáveis cadastradas, cada push na `main` gera o artefato `briar-store` (o `.appx`) na execução do workflow **Instaladores**. Ele não vai para a Release, porque sem a assinatura da Store não instala.
- **Num Windows:** defina as variáveis e rode `npm run dist:store`. O arquivo sai em `release/GitBriar-Store-x64.appx`.

## 3. Enviar

No Partner Center, abra o app → **Iniciar envio** → **Pacotes** e envie o `.appx`. A versão do pacote acompanha a da Release (`1.0.8` vira `1.0.8.0`); cada envio precisa de uma versão maior que a anterior.

### Envio automático pelo GitHub Actions

Com o app já publicado na Store, o job `store` do workflow **Instaladores** envia o pacote sozinho depois que a Release do GitHub sai. Ele usa o Microsoft Store Developer CLI (`msstore`), que só aceita `.msix`: o job copia o `.appx` com essa extensão (é o mesmo pacote). A certificação da Microsoft continua valendo; o job não espera por ela.

Configuração, uma vez só:

1. No Partner Center, **Configurações da conta → Gerenciamento de locatários**: associe um diretório do Microsoft Entra ID ou crie um novo (sem custo).
2. No [portal do Entra](https://entra.microsoft.com), **Registros de aplicativo → Novo registro** (ex.: `gitbriar-store-ci`). Em **Certificados e segredos**, crie um segredo do cliente e copie o valor na hora.
3. No Partner Center, **Configurações da conta → Gerenciamento de usuários → Aplicativos do Microsoft Entra**: adicione esse registro com a função **Gerente**.
4. No GitHub, **Settings → Secrets and variables → Actions**:

| Onde | Nome | Valor |
|---|---|---|
| Secrets | `MSSTORE_TENANT_ID` | ID do locatário (Entra → Visão geral) |
| Secrets | `MSSTORE_CLIENT_ID` | ID do aplicativo (cliente) do registro |
| Secrets | `MSSTORE_CLIENT_SECRET` | o segredo criado no passo 2 |
| Secrets | `MSSTORE_SELLER_ID` | Seller ID (Partner Center → Configurações da conta → Configurações do desenvolvedor) |
| Variables | `MSSTORE_SUBMIT` | `true` (liga o envio; apague para voltar ao envio manual) |
| Variables | `MSSTORE_PRODUCT_ID` | opcional; padrão `9NR694XNJF3D` |

O segredo do cliente expira (o Entra oferece até 24 meses): quando o job começar a falhar no `msstore reconfigure`, crie outro e troque o `MSSTORE_CLIENT_SECRET`.

## 4. O que testar antes do primeiro envio

O pacote MSIX roda com confiança total, mas redireciona a gravação na AppData para uma pasta do pacote. Num Windows, instale a versão da Store (ou um pacote de teste) e confira:

- [ ] o Briar abre e guarda as configurações e as abas entre uma execução e outra;
- [ ] encontra o Git instalado e o assistente de primeiro uso funciona;
- [ ] clone, fetch, pull e push com o GitHub conectado;
- [ ] IA local: instalar o runtime do llama.cpp, baixar um modelo e rodar uma análise (o executável é baixado depois da instalação; é o ponto de maior risco dentro do pacote);
- [ ] a barra de status mostra a versão sem o botão de procurar atualização;
- [ ] links externos abrem no navegador.
