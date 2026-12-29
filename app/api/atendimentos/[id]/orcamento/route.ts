import { quitacaoSql } from '@/lib/helpers/quitacaoDinheiro';
import { NextResponse } from 'next/server';
import { withUnitRole } from '@/lib/auth/middleware';
import { batch, queryOne } from '@/lib/db';
import { itemDesistidoSql, orcamentoRetomavelSql, itemEmOrcamentoSql, itemForaDaVisitaSql, saldoPendenteSql } from '@/lib/helpers/itensOrcamento';
import { nowUtcIso } from '@/lib/time';

const temSaldo = 'COALESCE(i.valor_pago, 0) + 0.001 < COALESCE(i.valor_final, i.valor)';
// Somente previsões sem horário, sem crédito e sem visita vinculada são substituíveis.
const previsaoLivre = `ag.status='pendente' AND ag.data_agendada IS NULL
  AND ag.tipo='procedimento' AND ag.atendimento_sessao_id IS NULL
  AND ag.atendimento_origem_id=a.id AND ag.cliente_id=a.cliente_id AND ag.unidade_id=a.unidade_id
  AND ag.procedimento_id=i.procedimento_id AND ag.item_atendimento_origem_id=i.id
  AND COALESCE(ag.pago,0)=0 AND COALESCE(ag.valor_pago,0)=0
  AND NOT EXISTS(SELECT 1 FROM pagamentos_alocacoes pa WHERE pa.agendamento_id=ag.id)
  AND NOT EXISTS(SELECT 1 FROM itens_atendimento j WHERE j.origem_agendamento_id=ag.id)`;

function lerItens(body: unknown): number[] | null {
  if (!body || typeof body !== 'object' || !('itens' in body) || !Array.isArray(body.itens)
    || !body.itens.length || body.itens.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    return null;
  }
  return [...new Set<number>(body.itens)];
}

export const POST = withUnitRole(['admin', 'atendente'], async (request, context) => {
  const { id } = await context.params!;
  const atendimentoId = Number(id);
  const body = await request.json().catch(() => null);
  const todos = body?.todos === true;
  const itens = lerItens(body);
  if (!todos && !itens) {
    return NextResponse.json({ error: 'Selecione os procedimentos para enviar ao orçamento.' }, { status: 400 });
  }

  const atendimento = await queryOne<{ status: string }>(
    'SELECT status FROM atendimentos WHERE id = ? AND unidade_id = ?', [atendimentoId, context.unidadeId]
  );
  if (!atendimento) {
    return NextResponse.json({ error: 'Atendimento não encontrado.' }, { status: 404 });
  }
  // Atualizar o atendimento no mesmo lote também invalida cobranças concorrentes
  // que tenham sido preparadas antes do envio ao orçamento.
  const programado = await quitacaoSql();
  const foraDaVisita = await itemForaDaVisitaSql();
  const [enviados] = await batch([
    {
      sql: `WITH elegiveis AS MATERIALIZED (
        SELECT i.id
        FROM itens_atendimento i JOIN atendimentos a ON a.id = i.atendimento_id
        WHERE a.id = ? AND a.unidade_id = ? AND a.status = ?
          AND i.status IN ('pendente','pago') AND ${saldoPendenteSql}
          AND NOT ${foraDaVisita} AND NOT ${programado}
          AND (? OR i.id IN (SELECT value FROM json_each(?)))
      )
      INSERT INTO itens_atendimento_destinos (atendimento_id, item_atendimento_id, destino_status)
      SELECT ?, id, 'nao_pago_sem_data' FROM elegiveis
      WHERE ? OR (SELECT COUNT(*) FROM elegiveis) = ?`,
      params: [atendimentoId, context.unidadeId, atendimento.status, Number(todos), JSON.stringify(itens ?? []),
        atendimentoId, Number(todos), itens?.length ?? 0],
    },
    {
      sql: `WITH restantes AS MATERIALIZED (
        SELECT i.id FROM itens_atendimento i WHERE i.atendimento_id = ?
          AND NOT ${foraDaVisita} AND (i.status <> 'concluido' OR ${temSaldo})
      )
      UPDATE atendimentos SET
        status = CASE WHEN EXISTS (SELECT 1 FROM restantes) THEN status ELSE 'finalizado' END,
        motivo_saida = CASE WHEN EXISTS (SELECT 1 FROM restantes) THEN motivo_saida ELSE 'continuacao' END,
        finalizado_at = CASE WHEN EXISTS (SELECT 1 FROM restantes) THEN finalizado_at ELSE ? END
      WHERE id = ? AND unidade_id = ? AND status = ? AND status IN ('avaliacao','aguardando_pagamento') AND changes() > 0`,
      params: [atendimentoId, nowUtcIso(), atendimentoId, context.unidadeId, atendimento.status],
    },
  ]);
  const count = enviados.meta?.changes ?? 0;
  if (!count) {
    return NextResponse.json({ error: 'Selecione apenas procedimentos pendentes com saldo em aberto. Itens quitados não podem ser enviados. Se a situação mudou, atualize a página.' }, { status: 409 });
  }
  const atualizado = await queryOne<{ status: string }>(
    'SELECT status FROM atendimentos WHERE id = ? AND unidade_id = ?', [atendimentoId, context.unidadeId]
  );
  return NextResponse.json({ enviados: count, finalizado: atualizado?.status === 'finalizado' });
});

export const PATCH = withUnitRole(['admin', 'atendente'], async (request, context) => {
  const { id } = await context.params!;
  const atendimentoId = Number(id);
  const itens = lerItens(await request.json().catch(() => null));
  if (!itens) {
    return NextResponse.json({ error: 'Selecione os procedimentos para retomar.' }, { status: 400 });
  }

  const desistido = `(${await itemDesistidoSql()} OR ${await quitacaoSql()})`;
  const tabela = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='execucoes_anteriores'");
  const anterior = tabela?.name === 'execucoes_anteriores'
    ? "OR (ativo.status <> 'concluido' AND EXISTS (SELECT 1 FROM execucoes_anteriores e WHERE e.item_id=ativo.id))"
    : '';
  const ids = JSON.stringify(itens);
  const elegiveis = `SELECT i.id
    FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
    WHERE a.id=? AND a.unidade_id=? AND a.status IN ('triagem','avaliacao','aguardando_pagamento','finalizado','encerrado','em_execucao')
      AND i.id IN (SELECT value FROM json_each(?)) AND ${orcamentoRetomavelSql}
      AND NOT ${desistido} AND i.concluido_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM agendamentos ag WHERE ag.item_atendimento_origem_id=i.id
        AND ag.status IN ('pendente','agendado') AND COALESCE((${previsaoLivre}),0)=0)
      AND NOT EXISTS (SELECT 1 FROM atendimentos outro WHERE outro.cliente_id=a.cliente_id
        AND outro.unidade_id=a.unidade_id AND outro.id<>a.id AND outro.status NOT IN ('finalizado','encerrado'))
      AND NOT EXISTS (SELECT 1 FROM itens_atendimento ativo
        WHERE ativo.atendimento_id=a.id AND (ativo.status='executando' ${anterior}))`;
  const params = [atendimentoId, context.unidadeId, ids, itens.length];
  const [,retomados] = await batch([
    // Antes de reabrir, preservar também os saldos antigos não selecionados.
    {
      sql: `WITH elegiveis AS MATERIALIZED (${elegiveis})
        INSERT INTO itens_atendimento_destinos (atendimento_id,item_atendimento_id,destino_status)
        SELECT a.id,i.id,'nao_pago_sem_data' FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
        WHERE (SELECT COUNT(*) FROM elegiveis)=? AND a.id=? AND a.unidade_id=?
          AND ${orcamentoRetomavelSql} AND NOT ${itemEmOrcamentoSql} AND NOT ${desistido}`,
      params: [...params, atendimentoId, context.unidadeId],
    },
    {
      sql: `WITH elegiveis AS MATERIALIZED (${elegiveis})
        DELETE FROM itens_atendimento_destinos
        WHERE (SELECT COUNT(*) FROM elegiveis)=? AND atendimento_id=?
          AND etapa_modelo_id IS NULL AND destino_status='nao_pago_sem_data'
          AND item_atendimento_id IN (SELECT id FROM elegiveis)`,
      params: [...params, atendimentoId],
    },
    {
      sql: `UPDATE atendimentos SET status='aguardando_pagamento', motivo_saida=NULL,
        finalizado_at=NULL, liberado_por_id=NULL, liberado_em=NULL
        WHERE id=? AND unidade_id=? AND changes()>0`,
      params: [atendimentoId, context.unidadeId],
    },
    {
      sql: `UPDATE agendamentos AS ag SET status='cancelado', updated_at=?,
        motivo_cancelamento='Previsão sem horário substituída pela retomada do orçamento'
        WHERE changes()>0 AND EXISTS (SELECT 1 FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
          WHERE a.id=? AND a.unidade_id=? AND i.id IN (SELECT value FROM json_each(?)) AND ${previsaoLivre})`,
      params: [nowUtcIso(), atendimentoId, context.unidadeId, ids],
    },
  ]);
  if (!retomados.meta?.changes) {
    return NextResponse.json({ error: 'Não foi possível retomar os itens. Verifique se ainda estão no orçamento, se há horário reservado, execução em andamento ou outro atendimento ativo do cliente.' }, { status: 409 });
  }
  return NextResponse.json({ retomados: itens.length });
});
