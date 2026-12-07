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

/**
 * Público, particular ou filantrópico, pela natureza jurídica do CNES
 * (tabela da Receita Federal, 4 dígitos, ex.: 1244 = Município):
 *  - 1xxx (administração pública) e 2011/2038 (empresa pública e
 *    sociedade de economia mista, ex.: hospitais da EBSERH) → 'publico';
 *  - outros 2xxx (empresas, cooperativas como a Unimed) e 4xxx (pessoa
 *    física) → 'particular';
 *  - 3xxx (sem fins lucrativos: associações, fundações privadas, Santas
 *    Casas, organizações sociais) → 'filantropico';
 *  - código vazio ou desconhecido → null (o app não mostra nada).
 */
export function naturezaDe(codigo) {
  const c = String(codigo ?? '').trim();
  if (!/^\d{4}$/.test(c)) return null;
  if (c[0] === '1' || c === '2011' || c === '2038') return 'publico';
  if (c[0] === '2' || c[0] === '4') return 'particular';
  if (c[0] === '3') return 'filantropico';
  return null;
}
