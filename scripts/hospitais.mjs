/**
 * Hospitais, prontos-socorros e UPAs do Brasil inteiro, da fonte OFICIAL:
 * base completa do CNES (Cadastro Nacional de Estabelecimentos de Saúde) que
 * o Ministério da Saúde publica TODO MÊS no FTP do DATASUS:
 *   ftp://ftp.datasus.gov.br/cnes/BASE_DE_DADOS_CNES_AAAAMM.ZIP
 *
 * Por que o FTP e não a API de dados abertos: a API e o IBGE recusam acesso
 * de fora do Brasil, e o robô do GitHub roda fora do Brasil. O FTP aceita.
 * Os dados são os mesmos (conferido em 07/12/2026: 9.216 de 9.216 iguais).
 *
 * Só baixa quando sai um mês novo, e só a tabela de estabelecimentos
 * (~92 MB, por pedaço do zip). Nos outros dias, só confirma a data.
 * Nomes das cidades com acento: scripts/municipios-ibge.json (cópia fixa
 * da lista do IBGE; o código do município é o mesmo do CNES).
 *
 * Uso: node scripts/hospitais.mjs   (precisa do curl instalado)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { acentuar, conferirTotal, hojeBrasil, naturezaDe } from './comum.mjs';

/** Muda quando o arquivo ganha campo novo: o robô refaz a lista na hora. */
const FORMATO = 3; // 2 = com 'natureza' (público, particular, filantrópico); 3 = com acentos

const FTP = 'ftp://ftp.datasus.gov.br/cnes/';
const SAIDA = new URL('../dados/hospitais.json', import.meta.url);
const MUNICIPIOS = JSON.parse(
  readFileSync(new URL('./municipios-ibge.json', import.meta.url), 'utf8'),
);

/** Tipos de unidade do CNES que recebem pessoas em emergência. */
const TIPOS = {
  '05': 'Hospital geral',
  '07': 'Hospital especializado',
  '15': 'Unidade mista',
  '20': 'Pronto-socorro geral',
  '21': 'Pronto-socorro especializado',
  '73': 'Pronto atendimento (UPA)',
};

/** curl com tentativas (o FTP do DATASUS às vezes corta a conexão). */
function curl(args) {
  return execFileSync(
    'curl',
    ['-sS', '--fail', '--retry', '5', '--retry-delay', '10', '--retry-all-errors', '--connect-timeout', '60', '--max-time', '900', ...args],
    { maxBuffer: 64 * 1024 * 1024 },
  );
}

/** Baixa um pedaço do arquivo (início e fim, em bytes) e confere o tamanho. */
function pedaco(url, inicio, fim, destino) {
  for (let tentativa = 1; tentativa <= 5; tentativa++) {
    curl(['-r', `${inicio}-${fim}`, url, '-o', destino]);
    if (readFileSync(destino).length === fim - inicio + 1) return readFileSync(destino);
  }
  throw new Error(`Pedaço incompleto de ${url} (${inicio}-${fim}).`);
}

// 1) Qual é a base mais nova no FTP?
// A lista do FTP é pequena: 2 minutos por tentativa bastam (o último --max-time vale).
const listagem = curl(['--max-time', '120', '--list-only', FTP]).toString('latin1');
const bases = [...listagem.matchAll(/BASE_DE_DADOS_CNES_(\d{6})\.ZIP/gi)].map((m) => m[1]).sort();
const competencia = bases.at(-1);
if (!competencia) throw new Error('Nenhuma BASE_DE_DADOS_CNES no FTP do DATASUS.');
const mesAno = `${competencia.slice(4)}/${competencia.slice(0, 4)}`;

const atual = existsSync(SAIDA) ? JSON.parse(readFileSync(SAIDA, 'utf8')) : null;
// FORCAR=1 baixa de novo mesmo sem mês novo (botão do robô, para testar).
if (atual?.competencia === competencia && atual?.formato === FORMATO && !process.env.FORCAR) {
  // Nada novo: só registra que o robô conferiu hoje.
  atual.verificadoEm = hojeBrasil();
  writeFileSync(SAIDA, JSON.stringify(atual));
  console.log(`Base ${mesAno} já está na lista. Conferido hoje.`);
  process.exit(0);
}

// 2) Lê o índice do zip (no fim do arquivo) para achar a tabela.
const url = `${FTP}BASE_DE_DADOS_CNES_${competencia}.ZIP`;
const tamanhoTotal = Number(/Content-Length:\s*(\d+)/i.exec(curl(['-I', url]).toString())?.[1]);
if (!Number.isFinite(tamanhoTotal) || tamanhoTotal < 1e6) {
  throw new Error(`Tamanho da base ${competencia} desconhecido.`);
}
const pasta = mkdtempSync(join(tmpdir(), 'cnes-'));
try {
  const inicioFim = Math.max(0, tamanhoTotal - 1024 * 1024);
  const fimArquivo = pedaco(url, inicioFim, tamanhoTotal - 1, join(pasta, 'fim.bin'));
  const eocd = fimArquivo.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('Índice do zip não encontrado.');
  const quantos = fimArquivo.readUInt16LE(eocd + 10);
  let p = fimArquivo.readUInt32LE(eocd + 16) - inicioFim;
  let entrada = null;
  for (let i = 0; i < quantos; i++) {
    const tamNome = fimArquivo.readUInt16LE(p + 28);
    const nome = fimArquivo.toString('latin1', p + 46, p + 46 + tamNome);
    if (/^tbEstabelecimento\d{6}\.csv$/i.test(nome)) {
      entrada = {
        metodo: fimArquivo.readUInt16LE(p + 10),
        comprimido: fimArquivo.readUInt32LE(p + 20),
        local: fimArquivo.readUInt32LE(p + 42),
      };
    }
    p += 46 + tamNome + fimArquivo.readUInt16LE(p + 30) + fimArquivo.readUInt16LE(p + 32);
  }
  if (!entrada || entrada.metodo !== 8) throw new Error('Tabela tbEstabelecimento não encontrada no zip.');

  // 3) Baixa só a tabela de estabelecimentos e descompacta.
  const cabecalho = pedaco(url, entrada.local, entrada.local + 29, join(pasta, 'cab.bin'));
  const inicioDados = entrada.local + 30 + cabecalho.readUInt16LE(26) + cabecalho.readUInt16LE(28);
  const comprimido = pedaco(url, inicioDados, inicioDados + entrada.comprimido - 1, join(pasta, 'estab.bin'));
  const csv = inflateRawSync(comprimido).toString('latin1');

  // 4) Lê o CSV ("campo";"campo";...).
  const linhas = csv.split(/\r?\n/);
  const campos = (linha) =>
    [...linha.matchAll(/"((?:[^"]|"")*)"(?:;|$)/g)].map((m) => m[1].replace(/""/g, '"'));
  const titulo = campos(linhas[0]);
  const col = Object.fromEntries(titulo.map((n, i) => [n, i]));
  for (const n of ['CO_CNES', 'NO_FANTASIA', 'NO_RAZAO_SOCIAL', 'NO_LOGRADOURO', 'NU_ENDERECO', 'NO_BAIRRO',
    'NU_TELEFONE', 'TP_UNIDADE', 'CO_TURNO_ATENDIMENTO', 'CO_MUNICIPIO_GESTOR', 'CO_MOTIVO_DESAB',
    'NU_LATITUDE', 'NU_LONGITUDE', 'CO_NATUREZA_JUR']) {
    if (!(n in col)) throw new Error(`Coluna ${n} sumiu da base do CNES: conferir o formato novo.`);
  }

  const SIGLAS = new Set([
    'upa', 'ubs', 'ama', 'uti', 'sus', 'hu', 'hc', 'caps', 'samu', 'pa', 'ps', 'ses', 'smsa', 'sms',
    'ii', 'iii', 'iv', 'vi', 'vii', 'viii', 'ix', 'xi', 'xii', 'cer', 'ame', 'aps', 'ltda', 'me', 'sa',
  ]);
  const minusculas = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  /** "AV SETE DE SETEMBRO" → "Av Sete de Setembro"; "UPA 24H" → "UPA 24h". */
  const capitalizar = (texto) =>
    (texto ?? '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .map((w, i) => {
        w = acentuar(w);
        if (SIGLAS.has(w.replace(/[^a-z]/g, '')) && /^[a-z]+[^a-z]*$/.test(w)) return w.toUpperCase();
        if (i > 0 && minusculas.has(w)) return w;
        return w.charAt(0).toUpperCase() + w.slice(1);
      })
      .join(' ');
  const formatarTelefone = (bruto) => {
    const d = (bruto ?? '').replace(/\D/g, '');
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    return '';
  };
  const dentroDoBrasil = (lat, lng) => lat > -34.5 && lat < 5.5 && lng > -74.5 && lng < -28.5;

  const itens = [];
  let semPosicao = 0;
  for (let i = 1; i < linhas.length; i++) {
    if (!linhas[i]) continue;
    const c = campos(linhas[i]);
    const rotulo = TIPOS[c[col.TP_UNIDADE]];
    if (!rotulo || c[col.CO_MOTIVO_DESAB]) continue; // só os tipos certos e ATIVOS
    const lat = Number(c[col.NU_LATITUDE]);
    const lng = Number(c[col.NU_LONGITUDE]);
    if (!c[col.NU_LATITUDE] || !Number.isFinite(lat) || !Number.isFinite(lng) || !dentroDoBrasil(lat, lng)) {
      semPosicao++;
      continue;
    }
    const municipio = MUNICIPIOS[c[col.CO_MUNICIPIO_GESTOR]];
    if (!municipio) {
      semPosicao++;
      continue;
    }
    const rua = capitalizar(c[col.NO_LOGRADOURO]);
    const numero = (c[col.NU_ENDERECO] ?? '').trim();
    const bairro = capitalizar(c[col.NO_BAIRRO]);
    itens.push({
      id: `cnes-${Number(c[col.CO_CNES])}`,
      nome: capitalizar(c[col.NO_FANTASIA] || c[col.NO_RAZAO_SOCIAL] || 'Estabelecimento de saúde'),
      detalhe: c[col.CO_TURNO_ATENDIMENTO] === '06' ? `${rotulo} · 24 horas` : rotulo,
      endereco: [rua && numero && !/^s\/?n$/i.test(numero) ? `${rua}, ${numero}` : rua, bairro]
        .filter(Boolean)
        .join(' — '),
      cidade: municipio[0],
      estado: municipio[1],
      latitude: Math.round(lat * 1e5) / 1e5,
      longitude: Math.round(lng * 1e5) / 1e5,
      telefone: formatarTelefone(c[col.NU_TELEFONE]),
      natureza: naturezaDe(c[col.CO_NATUREZA_JUR]),
    });
  }
  itens.sort(
    (a, b) =>
      a.estado.localeCompare(b.estado) ||
      a.cidade.localeCompare(b.cidade, 'pt-BR') ||
      a.nome.localeCompare(b.nome, 'pt-BR'),
  );

  conferirTotal(SAIDA, itens.length);
  // Trava: se a natureza sumir de muitos lugares, a coluna mudou de formato.
  const semNatureza = itens.filter((i) => !i.natureza).length;
  if (semNatureza > itens.length * 0.05) {
    throw new Error(`${semNatureza} lugares sem natureza (público/particular): conferir a coluna CO_NATUREZA_JUR.`);
  }
  writeFileSync(
    SAIDA,
    JSON.stringify({
      tipo: 'hospitais',
      fonte: `Ministério da Saúde — CNES (Cadastro Nacional de Estabelecimentos de Saúde), base de ${mesAno}`,
      fonteUrl: 'https://cnes.datasus.gov.br/',
      competencia,
      formato: FORMATO,
      verificadoEm: hojeBrasil(),
      total: itens.length,
      itens,
    }),
  );
  console.log(`Base ${mesAno}: ${itens.length} (sem posição ou cidade, de fora: ${semPosicao})`);
} finally {
  rmSync(pasta, { recursive: true, force: true });
}
