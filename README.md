# Encontra — listas oficiais

Este repositório guarda **só listas públicas do governo**, copiadas todo dia
por um robô (GitHub Actions), para o app Encontra mostrar endereços e
telefones atualizados. Não há aqui nenhum dado de usuário nem código do app.

O Encontra é um app independente: **não é do governo**.

| Arquivo | O que tem | Fonte oficial |
|---|---|---|
| `dados/hospitais.json` | Hospitais, prontos-socorros e UPAs ativos, com endereço, telefone e posição no mapa | Ministério da Saúde — CNES, pela [API de Dados Abertos](https://apidadosabertos.saude.gov.br/cnes/estabelecimentos) |
| `dados/conselhos-tutelares.json` | Conselhos Tutelares com endereço e telefone | Governo Federal — [lista oficial de Conselhos Tutelares](https://www.gov.br/cnca/pt-br/para-o-cidadao/conselhos-tutelares) |

Nomes das cidades: [API de localidades do IBGE](https://servicodados.ibge.gov.br/api/docs/localidades).

## Como funciona

- Todo dia o robô (`.github/workflows/atualizar.yml`) roda os programas da
  pasta `scripts/` e grava as listas novas, se algo mudou.
- Cada arquivo traz `verificadoEm` (o dia em que o robô conferiu a fonte).
- Trava de segurança: se a fonte do governo cair ou devolver menos de 80% da
  lista anterior, o robô **não** troca a lista; a anterior continua valendo.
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
```
