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

/**
 * O CNES escreve tudo em MAIÚSCULAS e SEM ACENTO ("PRACA SAO JOAO").
 * Esta lista põe o acento só em palavras em que não há dúvida.
 * Palavras que mudam de sentido com ou sem acento ficam de fora
 * de propósito, por exemplo e/é, para/Pará, secretaria/secretária,
 * pe/pé, tome/Tomé e Luis/Luís. Na dúvida, fica sem acento.
 */
const ACENTOS = Object.fromEntries(
  `
  são joão josé antônio sebastião conceição misericórdia getúlio vitória união glória
  república fátima praça saúde clínica clínicas policlínica médico médica médicos
  família coração núcleo serviço serviços emergência urgência região município
  estabilização associação fundação criança esperança graças
  capitão barão cristóvão magalhães guimarães gonçalves araújo universitário
  universitária paraná brasília goiás ribeirão chácara área mãe irmã água câncer
  paraíso rosário lourenço nazaré andré álvaro américo inácio cândido césar júlio
  mário otávio mônica lúcia sérgio flávio fábio cláudio patrícia ângelo emílio
  eugênio aurélio vinícius simões simão leão falcão brandão galvão aragão mourão
  jordão salomão abraão estêvão assunção anunciação ressurreição reabilitação
  atenção básica básico ambulatório sanatório laboratório diagnóstico terapêutico
  diálise hemodiálise psiquiátrico pediátrico ortopédico cirúrgico oncológico
  odontológico cardiológico neurológico oftalmológico obstetrícia beneficência
  santíssima evangélico espírita católica sírio libanês alemão
  japonês independência condomínio edifício prédio térreo cônego niterói maringá
  jundiaí taubaté itajaí goiânia florianópolis petrópolis belém maceió cuiabá
  uberlândia macapá maranhão ceará piauí amapá não
  américa cecília maurício efigênia visão sílvio antônia público nações colônia júlia
  bonifácio abílio jaraguá osório cássia patrocínio lúcio epitácio providência amélia
  hélio estação comércio terapêutica cesário jacarepaguá quitéria sítio centenário
  leitão virgílio boqueirão pátria olímpia emília ceilândia estância plástica olímpio
  botânico teotônio referência aeronáutica virgínia dionísio venâncio mauá rondônia
  amazônia basílio operária operário polícia olívio capão rogério angélica psiquiátrica
  horácio alípio tarcísio aloísio silvério hercílio otacílio honório indústria clínico
  pádua rodoviária itália araguaína márcio damião sertão guarnição gestão pacífico
  octávio gusmão florêncio benício sayão julião eustáquio gregório paranaguá taboão
  paulínia assistência intermédica juruá bárbara ortopédica comunitário comunitária
  seminário gastão câmara mercês pediátrica cirúrgica odontológica médicas
  `
    .trim()
    .split(/\s+/)
    .map((certa) => [certa.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), certa]),
);

/** "sao" → "são"; palavra fora da lista volta igual. Recebe minúsculas. */
export function acentuar(palavra) {
  return palavra.replace(/[a-z]+/g, (p) => ACENTOS[p] ?? p);
}
