/**
 * Conselhos Tutelares do Brasil inteiro, da lista OFICIAL publicada pelo
 * governo federal (gov.br — CNCA, página "Conselhos Tutelares"):
 *   https://www.gov.br/cnca/pt-br/para-o-cidadao/conselhos-tutelares
 * A planilha não traz a posição no mapa: o app usa o centro da cidade e
 * avisa que a posição é aproximada; o endereço é o oficial.
 *
 * Gera dados/conselhos-tutelares.json. Roda todo dia no GitHub (robô):
 *   node scripts/conselhos-tutelares.mjs
 * Sem bibliotecas: lê o .xlsx (um zip com XML) com o zlib do próprio Node.
 */
import { writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { conferirTotal, hojeBrasil } from './comum.mjs';

const PLANILHA =
  'https://www.gov.br/cnca/pt-br/arquivos/conselhos_tutelares_brasil.xlsx/@@download/file';
const PAGINA = 'https://www.gov.br/cnca/pt-br/para-o-cidadao/conselhos-tutelares';
const SAIDA = new URL('../dados/conselhos-tutelares.json', import.meta.url);

/** Lê os arquivos de dentro de um zip (diretório central no fim do arquivo). */
function abrirZip(buf) {
  let fim = buf.length - 22;
  while (fim >= 0 && buf.readUInt32LE(fim) !== 0x06054b50) fim--;
  if (fim < 0) throw new Error('A planilha baixada não é um arquivo .xlsx válido.');
  const quantos = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const arquivos = new Map();
  for (let i = 0; i < quantos; i++) {
    const metodo = buf.readUInt16LE(p + 10);
    const tamComprimido = buf.readUInt32LE(p + 20);
    const tamNome = buf.readUInt16LE(p + 28);
    const tamExtra = buf.readUInt16LE(p + 30);
    const tamComent = buf.readUInt16LE(p + 32);
    const inicioLocal = buf.readUInt32LE(p + 42);
    const nome = buf.toString('utf8', p + 46, p + 46 + tamNome);
    const dados = inicioLocal + 30 + buf.readUInt16LE(inicioLocal + 26) + buf.readUInt16LE(inicioLocal + 28);
    const bruto = buf.subarray(dados, dados + tamComprimido);
    arquivos.set(nome, () => (metodo === 8 ? inflateRawSync(bruto) : bruto).toString('utf8'));
    p += 46 + tamNome + tamExtra + tamComent;
  }
  return arquivos;
}

const desfazerXml = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

const textoDe = (xml) =>
  desfazerXml([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')).trim();

function lerPlanilha(arquivos) {
  const compartilhados = arquivos.has('xl/sharedStrings.xml')
    ? [...arquivos.get('xl/sharedStrings.xml')().matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoDe(m[1]))
    : [];
  const folha = arquivos.get('xl/worksheets/sheet1.xml')();
  const linhas = [];
  for (const [, linha] of folha.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const celulas = {};
    for (const [, attrs, corpo] of linha.matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /r="([A-Z]+)\d+"/.exec(attrs)?.[1];
      if (!ref || corpo === undefined) continue;
      const tipo = /t="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1];
      celulas[ref] =
        tipo === 's' ? compartilhados[Number(v)] : tipo === 'inlineStr' ? textoDe(corpo) : desfazerXml(v ?? '').trim();
    }
    linhas.push(celulas);
  }
  return linhas;
}

const resp = await fetch(PLANILHA);
if (!resp.ok) throw new Error(`Planilha: HTTP ${resp.status}`);
const linhas = lerPlanilha(abrirZip(Buffer.from(await resp.arrayBuffer())));

// Acha as colunas pelo cabeçalho (se o governo mudar a ordem, continua certo).
const cabecalho = linhas.shift() ?? {};
const coluna = (padrao) => {
  const achada = Object.entries(cabecalho).find(([, nome]) => padrao.test(nome ?? ''));
  if (!achada) throw new Error(`Coluna ${padrao} sumiu da planilha: conferir o formato novo.`);
  return achada[0];
};
const C = {
  uf: coluna(/^UF$/i),
  cidade: coluna(/^Cidade/i),
  nome: coluna(/^Conselho/i),
  endereco: coluna(/^Endere/i),
  bairro: coluna(/^Bairro$/i),
  telefones: coluna(/^Telefone/i),
};

const limpar = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const itens = [];
for (const l of linhas) {
  const uf = limpar(l[C.uf]).toUpperCase();
  const cidade = limpar(l[C.cidade]);
  const endereco = limpar(l[C.endereco]);
  if (!/^[A-Z]{2}$/.test(uf) || !cidade || !endereco) continue;
  const bairro = limpar(l[C.bairro]);
  const telefones = limpar(l[C.telefones]);
  itens.push({
    id: `ct-${uf}-${itens.length + 1}`,
    nome: limpar(l[C.nome]) || `Conselho Tutelar de ${cidade}`,
    endereco: bairro ? `${endereco} — ${bairro}` : endereco,
    cidade,
    estado: uf,
    // Pode ter mais de um número ("(68) 3235-1102 / (68) 98102-8871"): o app liga no primeiro.
    telefone: telefones,
  });
}

conferirTotal(SAIDA, itens.length);
writeFileSync(
  SAIDA,
  JSON.stringify({
    tipo: 'conselho-tutelar',
    fonte: 'Governo Federal (gov.br) — lista oficial de Conselhos Tutelares do Brasil',
    fonteUrl: PAGINA,
    verificadoEm: hojeBrasil(),
    total: itens.length,
    itens,
  }),
);
console.log(`Conselhos Tutelares: ${itens.length}`);
