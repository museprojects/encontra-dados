/**
 * Números OFICIAIS de pessoas desaparecidas e localizadas no Brasil, por
 * mês e por estado, da base pública do Ministério da Justiça e Segurança
 * Pública (Sinesp VDE — dados enviados pelos gestores estaduais):
 *   https://www.gov.br/mj/pt-br/assuntos/sua-seguranca/seguranca-publica/estatistica/dados-nacionais-1/base-de-dados-e-notas-metodologicas-dos-gestores-estaduais-sinesp-vde-2022-e-2023
 *
 * O governo publica UMA planilha por ano (bancovde-AAAA.xlsx) e a troca
 * mais ou menos uma vez por mês, sem dia certo. O robô confere todo dia;
 * quando sai mês novo, ele só publica depois de passar pela PROVA abaixo.
 *
 * PROVA (se qualquer item falhar, o arquivo de ontem continua valendo e
 * o robô fica vermelho no GitHub, para alguém olhar):
 *  1. as colunas esperadas existem na planilha (acha pelo nome);
 *  2. cada linha é coerente: números inteiros, sem negativos, e
 *     feminino + masculino + não informado = total da linha;
 *  3. nenhuma linha repetida (mesmo estado, mês, tipo e faixa de idade);
 *  4. os 12 meses mostrados estão completos: os 27 estados, os 2 tipos
 *     (desaparecida / localizada) e as 3 faixas de idade, sem buraco;
 *  5. o mês mais novo é PLAUSÍVEL: total do país entre metade e o dobro
 *     da média dos outros meses, e nenhum estado zerado quando ele
 *     costuma ter casos (estado zerado = provavelmente ainda não mandou
 *     os dados). Mês novo que não passa NÃO é publicado: o robô espera o
 *     governo completar e avisa no registro;
 *  6. comparado com o que já estava publicado: o mês mais novo nunca
 *     volta para trás, e os meses que já estavam no ar não mudaram mais
 *     do que o normal de uma correção (o governo corrige meses antigos
 *     quando a polícia completa os registros).
 *
 * Gera dados/numeros.json. Roda todo dia no GitHub (robô):
 *   node scripts/numeros-sinesp.mjs
 * Teste com planilhas já baixadas: SINESP_PASTA=/pasta node scripts/numeros-sinesp.mjs
 * (a pasta tem vde2025.xlsx, vde2026.xlsx...).
 * Sem bibliotecas: lê o .xlsx (um zip com XML) aos pedaços, com o zlib do
 * próprio Node — a planilha aberta tem uns 300 MB.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { createInflateRaw } from 'node:zlib';
import { hojeBrasil } from './comum.mjs';

const PAGINA =
  'https://www.gov.br/mj/pt-br/assuntos/sua-seguranca/seguranca-publica/estatistica/dados-nacionais-1/base-de-dados-e-notas-metodologicas-dos-gestores-estaduais-sinesp-vde-2022-e-2023';
const PLANILHA = (ano) =>
  `https://www.gov.br/mj/pt-br/assuntos/sua-seguranca/seguranca-publica/estatistica/download/dnsp-base-de-dados/bancovde-${ano}.xlsx/@@download/file`;
const SAIDA = new URL('../dados/numeros.json', import.meta.url);
const MESES = 12;

const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA',
  'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
];
const EVENTOS = { 'pessoa desaparecida': 'desaparecidas', 'pessoa localizada': 'localizadas' };
const FAIXAS = { 'menor de idade': 0, 'maior de idade': 1, 'idade nao informada': 2 };
/** Ordem dos 6 números de cada estado/mês no arquivo. */
const CAMPOS = [
  'menorDeIdade',
  'maiorDeIdade',
  'idadeNaoInformada',
  'feminino',
  'masculino',
  'sexoNaoInformado',
];

const semAcento = (s) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const desfazerXml = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

function falhar(msg) {
  throw new Error(`${msg} O arquivo publicado antes continua valendo.`);
}

// ---------------------------------------------------------------------------
// Baixar a planilha de um ano (404 = o governo ainda não publicou esse ano).
// ---------------------------------------------------------------------------
async function baixar(ano) {
  if (process.env.SINESP_PASTA) {
    const arq = join(process.env.SINESP_PASTA, `vde${ano}.xlsx`);
    return existsSync(arq) ? readFileSync(arq) : null;
  }
  let ultimoErro;
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const resp = await fetch(PLANILHA(ano), { signal: AbortSignal.timeout(300_000) });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length < 1_000_000 || buf.toString('latin1', 0, 2) !== 'PK') {
        throw new Error(`arquivo estranho (${buf.length} bytes)`);
      }
      return buf;
    } catch (e) {
      ultimoErro = e;
      console.log(`Planilha ${ano}: tentativa ${tentativa} falhou (${e.message}).`);
      await new Promise((r) => setTimeout(r, tentativa * 15_000));
    }
  }
  falhar(`Não consegui baixar a planilha de ${ano} (${ultimoErro?.message}).`);
}

// ---------------------------------------------------------------------------
// Abrir o zip e ler a folha linha por linha, sem montar 300 MB de texto.
// ---------------------------------------------------------------------------
function entradasDoZip(buf) {
  let fim = buf.length - 22;
  while (fim >= 0 && buf.readUInt32LE(fim) !== 0x06054b50) fim--;
  if (fim < 0) falhar('A planilha baixada não é um .xlsx válido.');
  const quantos = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const entradas = new Map();
  for (let i = 0; i < quantos; i++) {
    const metodo = buf.readUInt16LE(p + 10);
    const tamComprimido = buf.readUInt32LE(p + 20);
    const tamNome = buf.readUInt16LE(p + 28);
    const tamExtra = buf.readUInt16LE(p + 30);
    const tamComent = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.toString('utf8', p + 46, p + 46 + tamNome);
    const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    entradas.set(nome, { metodo, bruto: buf.subarray(inicio, inicio + tamComprimido) });
    p += 46 + tamNome + tamExtra + tamComent;
  }
  return entradas;
}

function fluxo({ metodo, bruto }) {
  const s = Readable.from([bruto]);
  return metodo === 8 ? s.pipe(createInflateRaw()) : s;
}

async function textoInteiro(entrada) {
  const partes = [];
  for await (const p of fluxo(entrada)) partes.push(p);
  return Buffer.concat(partes).toString('utf8');
}

/** Células de uma linha: { A: 'AC', D: '46023', ... } (texto já desfeito). */
function celulas(xmlLinha) {
  const c = {};
  for (const [, attrs, corpo] of xmlLinha.matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const col = /r="([A-Z]+)\d+"/.exec(attrs)?.[1];
    if (!col || corpo === undefined) continue;
    const t = /t="(\w+)"/.exec(attrs)?.[1];
    if (t === 'inlineStr') {
      c[col] = desfazerXml([...corpo.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')).trim();
    } else if (t === 's') {
      falhar('A planilha passou a usar textos compartilhados (formato novo): conferir o robô.');
    } else {
      c[col] = desfazerXml(/<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1] ?? '').trim();
    }
  }
  return c;
}

/** Mês 'AAAA-MM' de uma data do Excel (número de dias desde 30/12/1899) ou texto. */
function mesDe(valor) {
  if (/^\d+(\.\d+)?$/.test(valor)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(valor)) * 86_400_000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  const m = /^(\d{4})-(\d{2})/.exec(valor);
  if (m) return `${m[1]}-${m[2]}`;
  falhar(`Data de referência que não entendi: "${valor}".`);
}

/**
 * Lê uma planilha anual e soma em `base` as linhas de pessoas
 * desaparecidas e localizadas. Devolve a data em que o governo gerou o
 * arquivo (propriedade "modificado" do próprio .xlsx).
 */
async function lerPlanilha(buf, ano, base, vistos) {
  const entradas = entradasDoZip(buf);
  const folha = entradas.get('xl/worksheets/sheet1.xml');
  if (!folha) falhar(`A planilha de ${ano} não tem a folha esperada.`);
  const core = entradas.get('docProps/core.xml');
  const geradaEm = core
    ? /<dcterms:modified[^>]*>([^<]+)</.exec(await textoInteiro(core))?.[1]?.slice(0, 10) ?? null
    : null;

  const dec = new StringDecoder('utf8');
  let resto = '';
  let col = null;
  let linhasUsadas = 0;

  const tratar = (xml) => {
    if (!col) {
      // Primeira linha: cabeçalho. Acha cada coluna pelo nome.
      const cab = celulas(xml);
      const achar = (nome) => {
        const c = Object.keys(cab).find((k) => semAcento(cab[k]) === nome);
        if (!c) falhar(`A coluna "${nome}" sumiu da planilha de ${ano}: conferir o formato novo.`);
        return c;
      };
      col = {
        uf: achar('uf'),
        evento: achar('evento'),
        data: achar('data_referencia'),
        faixa: achar('faixa_etaria'),
        fem: achar('feminino'),
        masc: achar('masculino'),
        ni: achar('nao_informado'),
        total: achar('total_vitima'),
      };
      return;
    }
    // Atalho: só abre as linhas que falam de pessoa desaparecida/localizada.
    if (!xml.includes('Pessoa ')) return;
    const c = celulas(xml);
    const evento = EVENTOS[semAcento(c[col.evento] ?? '')];
    if (!evento) return;

    const uf = (c[col.uf] ?? '').toUpperCase();
    if (!UFS.includes(uf)) falhar(`Estado desconhecido na planilha de ${ano}: "${uf}".`);
    const faixa = FAIXAS[semAcento(c[col.faixa] ?? '')];
    if (faixa === undefined) falhar(`Faixa de idade nova na planilha de ${ano}: "${c[col.faixa]}".`);
    const mes = mesDe(c[col.data] ?? '');
    if (!mes.startsWith(String(ano))) falhar(`A planilha de ${ano} trouxe uma linha de ${mes}.`);

    const num = (k) => {
      const v = c[col[k]] ?? '0';
      if (!/^\d+$/.test(v)) falhar(`Número estranho na planilha de ${ano} (${uf}, ${mes}): "${v}".`);
      return Number(v);
    };
    const [fem, masc, ni, total] = [num('fem'), num('masc'), num('ni'), num('total')];
    if (fem + masc + ni !== total) {
      falhar(`Linha incoerente (${uf}, ${mes}, ${evento}): ${fem}+${masc}+${ni} ≠ ${total}.`);
    }

    const chave = `${uf}|${mes}|${evento}|${faixa}`;
    if (vistos.has(chave)) falhar(`Linha repetida na planilha: ${chave}.`);
    vistos.add(chave);

    const alvo = ((base[mes] ??= {})[uf] ??= {})[evento] ??= [0, 0, 0, 0, 0, 0];
    alvo[faixa] += total;
    alvo[3] += fem;
    alvo[4] += masc;
    alvo[5] += ni;
    linhasUsadas++;
  };

  for await (const pedaco of fluxo(folha)) {
    resto += dec.write(pedaco);
    let fim;
    while ((fim = resto.indexOf('</row>')) >= 0) {
      tratar(resto.slice(resto.indexOf('<row'), fim));
      resto = resto.slice(fim + 6);
    }
  }
  if (!col) falhar(`A planilha de ${ano} veio vazia.`);
  console.log(`Planilha ${ano}: ${linhasUsadas} linhas de pessoas desaparecidas/localizadas (gerada em ${geradaEm ?? '?'}).`);
  return geradaEm;
}

// ---------------------------------------------------------------------------
// Meses, completude e plausibilidade.
// ---------------------------------------------------------------------------
const mesAnterior = (m) => {
  const [a, mm] = m.split('-').map(Number);
  return mm === 1 ? `${a - 1}-12` : `${a}-${String(mm - 1).padStart(2, '0')}`;
};

/** Mês completo = os 27 estados, os 2 tipos e as 3 faixas de idade. */
function mesCompleto(base, vistos, mes) {
  if (!base[mes]) return false;
  for (const uf of UFS)
    for (const ev of Object.values(EVENTOS))
      for (const f of Object.values(FAIXAS)) if (!vistos.has(`${uf}|${mes}|${ev}|${f}`)) return false;
  return true;
}

const totalDe = (v) => v[0] + v[1] + v[2];
const totalPais = (base, mes, ev) => UFS.reduce((s, uf) => s + totalDe(base[mes][uf][ev]), 0);
const mediana = (xs) => {
  const o = [...xs].sort((a, b) => a - b);
  return o.length ? (o[Math.floor((o.length - 1) / 2)] + o[Math.ceil((o.length - 1) / 2)]) / 2 : 0;
};

/** Problemas de um mês comparado com os meses de referência (vazio = ok). */
function problemasDoMes(base, mes, referencia) {
  const problemas = [];
  for (const ev of Object.values(EVENTOS)) {
    const media = referencia.reduce((s, m) => s + totalPais(base, m, ev), 0) / referencia.length;
    const t = totalPais(base, mes, ev);
    if (t < media * 0.5 || t > media * 2) {
      problemas.push(`${ev} no país: ${t}, longe da média de ${Math.round(media)}`);
    }
  }
  for (const uf of UFS) {
    for (const ev of Object.values(EVENTOS)) {
      const t = totalDe(base[mes][uf][ev]);
      const costume = mediana(referencia.map((m) => totalDe(base[m][uf][ev])));
      if (t === 0 && costume >= 10) problemas.push(`${uf} com 0 ${ev} (costuma ter uns ${costume} por mês)`);
    }
  }
  return problemas;
}

// ---------------------------------------------------------------------------
// Programa.
// ---------------------------------------------------------------------------
const anoAtual = Number(
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric' }).format(new Date()),
);
const base = {};
const vistos = new Set();
const arquivos = [];

for (const ano of [anoAtual, anoAtual - 1, anoAtual - 2]) {
  const buf = await baixar(ano);
  if (!buf) {
    // Ano atual sem planilha é normal em janeiro/fevereiro. Ano passado, não.
    if (ano === anoAtual) {
      console.log(`Planilha ${ano}: o governo ainda não publicou.`);
      continue;
    }
    falhar(`A planilha de ${ano} não está mais no site do governo.`);
  }
  const geradaEm = await lerPlanilha(buf, ano, base, vistos);
  arquivos.push({ ano, url: PLANILHA(ano), geradaEm });
  // Já tem 12 meses completos seguidos? Então não precisa de ano mais velho.
  const completos = Object.keys(base).filter((m) => mesCompleto(base, vistos, m)).sort();
  if (completos.length >= MESES + 3) break;
}

const anterior = existsSync(SAIDA) ? JSON.parse(readFileSync(SAIDA, 'utf8')) : null;

// Mês mais novo: o último mês completo. Mês novo (ainda não publicado)
// que não passa na prova de plausibilidade fica de fora até o governo
// completar; mês que já estava publicado e agora falha = erro.
const completos = Object.keys(base).filter((m) => mesCompleto(base, vistos, m)).sort();
if (completos.length < MESES + 1) falhar(`Só ${completos.length} meses completos na base.`);
let dadosAte = completos[completos.length - 1];
const incompletos = Object.keys(base).filter((m) => m > dadosAte);
if (incompletos.length) console.log(`Meses ainda incompletos (não publicados): ${incompletos.join(', ')}.`);

for (;;) {
  const referencia = [];
  for (let m = mesAnterior(dadosAte); referencia.length < MESES - 1; m = mesAnterior(m)) {
    if (!completos.includes(m)) falhar(`Falta o mês ${m} completo na base.`);
    referencia.push(m);
  }
  const problemas = problemasDoMes(base, dadosAte, referencia);
  if (!problemas.length) break;
  const jaPublicado = anterior && dadosAte <= anterior.dadosAte;
  if (jaPublicado) falhar(`O mês ${dadosAte} não passou na prova: ${problemas.join('; ')}.`);
  console.log(`::warning::Mês ${dadosAte} ainda parece incompleto (${problemas.join('; ')}). Esperando o governo completar.`);
  dadosAte = mesAnterior(dadosAte);
  if (!completos.includes(dadosAte)) falhar('Não sobrou mês completo para publicar.');
}

const meses = [];
for (let m = dadosAte; meses.length < MESES; m = mesAnterior(m)) {
  if (!completos.includes(m)) falhar(`Falta o mês ${m} completo na base.`);
  meses.unshift(m);
}

const estados = {};
for (const uf of UFS) {
  estados[uf] = {};
  for (const ev of Object.values(EVENTOS)) estados[uf][ev] = meses.map((m) => base[m][uf][ev]);
}

// Comparação com o que já estava no ar.
if (anterior) {
  if (dadosAte < anterior.dadosAte) {
    falhar(`A base nova vai só até ${dadosAte}; a publicada ia até ${anterior.dadosAte}.`);
  }
  for (const [i, m] of anterior.meses.entries()) {
    const j = meses.indexOf(m);
    if (j < 0) continue;
    for (const ev of Object.values(EVENTOS)) {
      const antes = UFS.reduce((s, uf) => s + totalDe(anterior.estados[uf][ev][i]), 0);
      const agora = UFS.reduce((s, uf) => s + totalDe(estados[uf][ev][j]), 0);
      if (Math.abs(agora - antes) > antes * 0.2) {
        falhar(`${ev} de ${m} mudou de ${antes} para ${agora} no país: mudança grande demais para uma correção.`);
      }
      for (const uf of UFS) {
        const a = totalDe(anterior.estados[uf][ev][i]);
        const b = totalDe(estados[uf][ev][j]);
        if (Math.abs(b - a) > Math.max(20, a * 0.5)) {
          falhar(`${ev} de ${uf} em ${m} mudou de ${a} para ${b}: mudança grande demais para uma correção.`);
        }
      }
    }
  }
}

writeFileSync(
  SAIDA,
  JSON.stringify({
    fonte:
      'Ministério da Justiça e Segurança Pública — Sinesp (dados enviados pelas Secretarias de Segurança dos estados)',
    fonteUrl: PAGINA,
    verificadoEm: hojeBrasil(),
    planilhas: arquivos,
    dadosAte,
    meses,
    campos: CAMPOS,
    estados,
  }),
);

const ultimo = (ev) => UFS.reduce((s, uf) => s + totalDe(estados[uf][ev][MESES - 1]), 0);
console.log(
  `Números: ${meses[0]} a ${dadosAte}. No último mês, ${ultimo('desaparecidas')} pessoas desaparecidas e ${ultimo('localizadas')} localizadas no país.`,
);
