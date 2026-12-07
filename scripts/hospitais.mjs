/**
 * Hospitais, prontos-socorros e UPAs do Brasil inteiro, da fonte OFICIAL:
 * API de Dados Abertos do Ministério da Saúde — CNES (Cadastro Nacional de
 * Estabelecimentos de Saúde): https://apidadosabertos.saude.gov.br/cnes/estabelecimentos
 * Nomes das cidades: API de localidades do IBGE.
 *
 * Gera dados/hospitais.json. Roda todo dia no GitHub (robô) e também à mão:
 *   node scripts/hospitais.mjs
 */
import { writeFileSync } from 'node:fs';
import { conferirTotal, hojeBrasil } from './comum.mjs';

const API = 'https://apidadosabertos.saude.gov.br/cnes/estabelecimentos';
const POR_PAGINA = 20; // a API devolve no máximo 20 por pedido
const PAUSA_MS = 200; // educado com o servidor do governo
const SAIDA = new URL('../dados/hospitais.json', import.meta.url);

/** Tipos de unidade do CNES que recebem pessoas em emergência. */
const TIPOS = {
  5: 'Hospital geral',
  7: 'Hospital especializado',
  15: 'Unidade mista',
  20: 'Pronto-socorro geral',
  21: 'Pronto-socorro especializado',
  73: 'Pronto atendimento (UPA)',
};

const UFS = {
  11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO',
  21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA',
  31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS',
  50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF',
};

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function pegarJson(url) {
  for (let tentativa = 1; ; tentativa++) {
    try {
      const resp = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } catch (erro) {
      if (tentativa >= 6) throw new Error(`${url}: ${String(erro)}`);
      await esperar(3000 * tentativa);
    }
  }
}

/** Siglas que ficam em maiúsculas ("Upa" → "UPA"). */
const SIGLAS = new Set([
  'upa', 'ubs', 'ama', 'uti', 'sus', 'hu', 'hc', 'caps', 'samu', 'pa', 'ps', 'ses', 'smsa', 'sms',
  'ii', 'iii', 'iv', 'vi', 'vii', 'viii', 'ix', 'xi', 'xii', 'cer', 'ame', 'aps', 'ltda', 'me', 'sa',
]);

/** "AV SETE DE SETEMBRO" → "Av Sete de Setembro"; "UPA 24H" → "UPA 24h". */
function capitalizar(texto) {
  const minusculas = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  return (texto ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((p, i) => {
      if (SIGLAS.has(p.replace(/[^a-z]/g, '')) && /^[a-z]+[^a-z]*$/.test(p)) return p.toUpperCase();
      if (i > 0 && minusculas.has(p)) return p;
      return p.charAt(0).toUpperCase() + p.slice(1);
    })
    .join(' ');
}

/** "41 32405000" → "(41) 3240-5000". Devolve '' se não parecer telefone. */
function formatarTelefone(bruto) {
  const d = (bruto ?? '').replace(/\D/g, '');
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  return '';
}

const dentroDoBrasil = (lat, lng) => lat > -34.5 && lat < 5.5 && lng > -74.5 && lng < -28.5;

const municipios = await pegarJson('https://servicodados.ibge.gov.br/api/v1/localidades/municipios');
// IBGE usa código de 7 dígitos; o CNES usa os 6 primeiros.
const nomeCidade = new Map(municipios.map((m) => [Math.floor(m.id / 10), m.nome]));

const itens = [];
const vistos = new Set();
let semPosicao = 0;
for (const [codigoUf, uf] of Object.entries(UFS)) {
  let doEstado = 0;
  for (const [tipo, rotulo] of Object.entries(TIPOS)) {
    for (let offset = 0; ; offset += POR_PAGINA) {
      const url = `${API}?codigo_uf=${codigoUf}&codigo_tipo_unidade=${tipo}&status=1&limit=${POR_PAGINA}&offset=${offset}`;
      const { estabelecimentos = [] } = await pegarJson(url);
      await esperar(PAUSA_MS);
      for (const e of estabelecimentos) {
        if (vistos.has(e.codigo_cnes)) continue;
        vistos.add(e.codigo_cnes);
        const lat = e.latitude_estabelecimento_decimo_grau;
        const lng = e.longitude_estabelecimento_decimo_grau;
        // Sem posição no mapa não dá para mostrar nem medir distância.
        if (lat == null || lng == null || !dentroDoBrasil(lat, lng)) {
          semPosicao++;
          continue;
        }
        const rua = capitalizar(e.endereco_estabelecimento);
        const numero = (e.numero_estabelecimento ?? '').trim();
        const bairro = capitalizar(e.bairro_estabelecimento);
        const vinteQuatroHoras = /24 HORAS/i.test(e.descricao_turno_atendimento ?? '');
        itens.push({
          id: `cnes-${e.codigo_cnes}`,
          nome: capitalizar(e.nome_fantasia || e.nome_razao_social || 'Estabelecimento de saúde'),
          detalhe: vinteQuatroHoras ? `${rotulo} · 24 horas` : rotulo,
          endereco: [rua && numero && !/^s\/?n$/i.test(numero) ? `${rua}, ${numero}` : rua, bairro]
            .filter(Boolean)
            .join(' — '),
          cidade: nomeCidade.get(e.codigo_municipio) ?? '',
          estado: uf,
          latitude: Math.round(lat * 1e5) / 1e5,
          longitude: Math.round(lng * 1e5) / 1e5,
          telefone: formatarTelefone(e.numero_telefone_estabelecimento),
        });
        doEstado++;
      }
      if (estabelecimentos.length < POR_PAGINA) break;
    }
  }
  console.log(`${uf}: ${doEstado}`);
}

itens.sort(
  (a, b) =>
    a.estado.localeCompare(b.estado) ||
    a.cidade.localeCompare(b.cidade, 'pt-BR') ||
    a.nome.localeCompare(b.nome, 'pt-BR'),
);

conferirTotal(SAIDA, itens.length);
writeFileSync(
  SAIDA,
  JSON.stringify({
    tipo: 'hospitais',
    fonte: 'Ministério da Saúde — CNES (Cadastro Nacional de Estabelecimentos de Saúde)',
    fonteUrl: 'https://cnes.datasus.gov.br/',
    verificadoEm: hojeBrasil(),
    total: itens.length,
    itens,
  }),
);
console.log(`\nTOTAL: ${itens.length} (sem posição no mapa, de fora: ${semPosicao})`);
