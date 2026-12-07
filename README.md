# Encontra — listas oficiais

Este repositório guarda **só listas públicas do governo**, copiadas todo dia
por um robô (GitHub Actions), para o app Encontra mostrar endereços e
telefones atualizados. Não há aqui nenhum dado de usuário nem código do app.

O Encontra é um app independente: **não é do governo**.

| Arquivo | O que tem | Fonte oficial |
|---|---|---|
| `dados/hospitais.json` | Hospitais, prontos-socorros e UPAs ativos, com endereço, telefone, posição no mapa e se é público, particular ou filantrópico (pela natureza jurídica do CNES) | Ministério da Saúde — CNES, base mensal completa no [FTP do DATASUS](ftp://ftp.datasus.gov.br/cnes/) |
| `dados/conselhos-tutelares.json` | Conselhos Tutelares com endereço e telefone | Governo Federal — [lista oficial de Conselhos Tutelares](https://www.gov.br/cnca/pt-br/para-o-cidadao/conselhos-tutelares) |
| `dados/numeros.json` | Pessoas desaparecidas e localizadas por mês (últimos 12 meses completos), por estado, faixa de idade e sexo — só números, nenhum nome | Ministério da Justiça e Segurança Pública — [Sinesp, base dos gestores estaduais](https://www.gov.br/mj/pt-br/assuntos/sua-seguranca/seguranca-publica/estatistica/dados-nacionais-1/base-de-dados-e-notas-metodologicas-dos-gestores-estaduais-sinesp-vde-2022-e-2023) |

Nomes das cidades: cópia fixa da [lista de municípios do IBGE](https://servicodados.ibge.gov.br/api/docs/localidades) (`scripts/municipios-ibge.json`).

## Como funciona

- Todo dia o robô (`.github/workflows/atualizar.yml`) roda os programas da
  pasta `scripts/` e grava as listas novas, se algo mudou.
- Cada arquivo traz `verificadoEm` (o dia em que o robô conferiu a fonte).
- O CNES sai uma vez por mês: o robô só baixa a base quando sai um mês novo
  (`competencia`); nos outros dias só confirma a data.
- Trava de segurança: se a fonte do governo cair ou devolver menos de 80% da
  lista anterior, o robô **não** troca a lista; a anterior continua valendo.
- Números (Sinesp): o governo troca a planilha mais ou menos uma vez por
  mês, sem dia certo, e o robô confere todo dia. Antes de publicar, os
  números passam por uma **prova**: os 27 estados e os 12 meses completos,
  cada linha coerente, o mês novo parecido com os anteriores (nenhum estado
  zerado quando costuma ter casos) e os meses que já estavam no ar sem
  mudança grande. Mês novo que ainda parece incompleto espera; qualquer
  outra falha deixa o arquivo anterior no ar e o robô fica vermelho. Os
  detalhes estão no começo de `scripts/numeros-sinesp.mjs`.
- O CNES vem em maiúsculas e sem acento. O robô põe acento só nas palavras
  em que não há dúvida (São, João, Saúde, Praça...), pela lista em
  `scripts/comum.mjs`. Na dúvida, a palavra fica como veio.
- O governo corrige meses antigos quando as polícias completam os
  registros: por isso os números de um mês podem mudar um pouco.
- O app baixa o arquivo do Brasil inteiro e escolhe os lugares perto da
  pessoa **dentro do celular**: ninguém fica sabendo onde ela está.

## Avisos

- Endereços e telefones vêm de fora (das fontes acima) e podem mudar.
  **Ligue antes de ir.**
- Nunca entram aqui endereços de abrigos de crianças ou de casas de
  acolhimento: esses endereços são protegidos por lei.

Para rodar à mão (Node 22 ou mais novo, sem instalar nada):

```
node scripts/conselhos-tutelares.mjs
node scripts/hospitais.mjs
node scripts/numeros-sinesp.mjs
```
