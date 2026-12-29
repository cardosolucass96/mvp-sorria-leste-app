import 'server-only';
import { query, queryOne } from '@/lib/db';
import { itemForaDaVisitaSql } from '@/lib/helpers/itensOrcamento';
import { quitacaoSql } from '@/lib/helpers/quitacaoDinheiro';
import { serviceResult } from '@/shared/result';
import { prepararTrocas } from './troca-procedimento';
import { carregarCobertura, aplicarCredito } from './credito-saldo';
import { centavos, CreditoErro, transacionarCredito } from './credito-transacao';

export async function saldoDaVisita(id: number, unidade: number) {
  const row = await queryOne<{ cliente_id: number; saldo: number }>(
    `SELECT a.cliente_id,coalesce(s.saldo,0) saldo
    FROM atendimentos a LEFT JOIN saldo_clientes s ON s.cliente_id=a.cliente_id WHERE a.id=? AND a.unidade_id=?`,
    [id, unidade],
  );
  if (!row) return null;
  const usos = await query(
    `SELECT m.id,m.valor,m.created_at,p.nome FROM movimentacoes_saldo m
    JOIN itens_atendimento i ON i.id=m.item_atendimento_id JOIN procedimentos p ON p.id=i.procedimento_id
    WHERE m.atendimento_id=? AND m.cliente_id=? AND m.tipo='debito' ORDER BY m.id DESC`,
    [id, row.cliente_id],
  );
  return { ...row, usos };
}

type Linha = { item: number; etapa: number | null; devido: number; usar: number };
function positivo(v: unknown): v is number {
  return Number.isSafeInteger(v) && Number(v) > 0;
}

export async function usarSaldoNaVisita(
  id: number,
  unidade: number,
  autor: number,
  body: unknown,
  chave?: string,
) {
  const dados = body as { cliente: number; disponivel: number; linhas: Linha[] };
  const linhas = dados?.linhas;
  if (
    !chave?.trim() ||
    !positivo(id) ||
    !positivo(dados?.cliente) ||
    !positivo(dados?.disponivel) ||
    !Array.isArray(linhas) ||
    !linhas.length ||
    linhas.length > 100 ||
    linhas.some(
      (l) =>
        !positivo(l?.item) ||
        (l.etapa !== null && !positivo(l.etapa)) ||
        !positivo(l.devido) ||
        !positivo(l.usar) ||
        l.usar > l.devido,
    ) ||
    new Set(linhas.map((l) => l.item + ':' + l.etapa)).size !== linhas.length
  ) {
    return serviceResult({ error: 'Confira os procedimentos e o valor do saldo.' }, { status: 400 });
  }
  const total = linhas.reduce((s, l) => s + l.usar, 0);
  if (!positivo(total) || total > dados.disponivel)
    return serviceResult({ error: 'Saldo insuficiente.' }, { status: 400 });
  const cliente = dados.cliente;
  if (
    !(await queryOne('SELECT id FROM atendimentos WHERE id=? AND unidade_id=? AND cliente_id=?', [
      id,
      unidade,
      cliente,
    ]))
  ) {
    return serviceResult({ error: 'Atendimento não encontrado nesta unidade.' }, { status: 404 });
  }
  await prepararTrocas();
  return transacionarCredito(cliente, 'pagamento_saldo', { id, unidade, autor, dados }, chave, async (tx) => {
    const ids = [...new Set(linhas.map((l) => l.item))];
    const elegiveis = `SELECT COUNT(*) FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
      WHERE i.id IN (SELECT value FROM json_each(?)) AND a.id=? AND a.unidade_id=? AND a.cliente_id=?
      AND a.status='aguardando_pagamento' AND i.status IN ('pendente','pago')
      AND (i.status<>'pago' OR i.valor_pago>0) AND i.concluido_at IS NULL
      AND NOT ${await itemForaDaVisitaSql()} AND NOT (${await quitacaoSql()})`;
    const params = [JSON.stringify(ids), id, unidade, cliente];
    if (!(await queryOne(`SELECT 1 WHERE (${elegiveis})=?`, [...params, ids.length]))) {
      throw new CreditoErro('Selecione itens ativos sem quitação programada em Aguardando Pagamento.');
    }
    tx.add(`UPDATE financeiro_operacoes SET validado=0 WHERE id=? AND (${elegiveis})<>?`, [
      tx.id,
      ...params,
      ids.length,
    ]);
    if ((await tx.conta(cliente)) !== dados.disponivel)
      throw new CreditoErro('O crédito mudou. Atualize o atendimento.');
    for (const item of ids) {
      const cobertura = await carregarCobertura(item, cliente, unidade);
      const grupo = linhas.filter((l) => l.item === item);
      const usar = grupo.reduce((s, l) => s + l.usar, 0);
      const restante = centavos(cobertura.item.valor_final ?? cobertura.item.valor) - cobertura.pago;
      if (usar > restante) throw new CreditoErro('O valor devido mudou. Atualize o atendimento.');
      await aplicarCredito(
        tx,
        cobertura,
        usar,
        'Uso de saldo no atendimento #' + id,
        undefined,
        new Map(grupo.map((l) => [l.etapa, l])),
      );
    }
    return { status: 200, body: { aplicado: total / 100, saldo: (dados.disponivel - total) / 100 } };
  });
}
