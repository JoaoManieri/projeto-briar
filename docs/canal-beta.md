# Canal beta (Linux)

A branch `beta` serve para testar correções e melhorias no próprio app antes de irem para a `main`.

- **Cada push na `beta`** roda o workflow **Beta (Linux)** ([`.github/workflows/beta.yml`](../.github/workflows/beta.yml)) e publica uma pré-release só com o AppImage e o .deb.
- **A versão** é a próxima estável com `-beta.N` ([`scripts/beta-version.mjs`](../scripts/beta-version.mjs)). Com a última estável em `1.0.17`, as betas saem como `1.0.18-beta.1`, `1.0.18-beta.2` e assim por diante.
- **Pré-releases nunca viram a "Latest" do GitHub.** Quem usa a versão estável, o Windows e a Microsoft Store não veem nada disso.
- **A `main` continua como antes:** cada push gera a Release completa e o envio para a Store.

## Receber as betas no app

No AppImage ou no .deb, ligue **Configurações → Novidades → Receber versões beta**. O atualizador passa a pegar a mais nova entre as betas e as estáveis.

Quando uma estável mais nova sai na `main` (por exemplo, `1.0.18` depois de `1.0.18-beta.3`), ela chega normalmente e o canal beta continua ligado. Para sair do beta, desligue a opção. O app volta para a estável na próxima versão estável, sem voltar de versão.

## Fluxo sugerido

1. Trabalhe na `beta`.
2. Faça push e teste no app.
3. Quando estiver bom, junte na `main`:

```bash
git switch main && git merge --ff-only beta && git push
```

Um cuidado com a Store: cada push na `main` envia uma versão nova. Se a anterior ainda estiver em certificação, o envio novo a substitui e a certificação recomeça do zero. Para subir algo na `main` sem gerar Release, use `[skip release]` na mensagem do commit.
