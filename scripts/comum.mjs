/** Funções usadas pelos dois robôs. */
import { existsSync, readFileSync } from 'node:fs';

/** Data de hoje no horário de Brasília, no formato dd/mm/aaaa. */
export function hojeBrasil() {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

/**
 * Trava de segurança: se a fonte do governo estiver fora do ar ou devolver
 * só parte da lista, NÃO troca a lista boa por uma pela metade. O robô
 * para com erro e a lista de ontem continua valendo.
 */
export function conferirTotal(arquivo, totalNovo) {
  if (totalNovo === 0) throw new Error('A fonte devolveu 0 itens: lista antiga mantida.');
  if (!existsSync(arquivo)) return;
  const antigo = JSON.parse(readFileSync(arquivo, 'utf8')).total ?? 0;
  if (antigo > 0 && totalNovo < antigo * 0.8) {
    throw new Error(
      `A fonte devolveu ${totalNovo} itens; antes eram ${antigo}. Queda grande demais: lista antiga mantida.`,
    );
  }
}
