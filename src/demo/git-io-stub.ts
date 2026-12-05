// Modo demonstração: server/smart-commit/history.mjs importa git-io.mjs (processos e disco do Node).
// No navegador só as funções puras do histórico são usadas; o vite.config.ts troca o import por este arquivo.
const none=()=>{throw new Error('git-io indisponível no navegador');};
export const gitText=none;
export const gitRaw=none;
