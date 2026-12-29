import 'server-only';
import { query, queryOne } from '@/lib/db';
import { itemForaDaVisitaSql } from '@/lib/helpers/itensOrcamento';
import { quitacaoSql } from '@/lib/helpers/quitacaoDinheiro';
import { prepararTrocas } from './troca-procedimento';
import { carregarCobertura, liberarCredito } from './credito-saldo';
import { CreditoErro, transacionarCredito } from './credito-transacao';

// Legado: uma exclusão física podia apagar as alocações. Apenas um administrador
// pode confirmar a diferença integral de um recebimento ainda sem crédito.
export async function diferencas(id: number, unidade: number) {
  return query<{ pagamento: number; cliente: number; centavos: number }>(
    `
    SELECT p.id pagamento,a.cliente_id cliente,round(p.valor*100) -
      coalesce((SELECT sum(round(pa.valor_alocado*100)) FROM pagamentos_alocacoes pa WHERE pa.pagamento_id=p.id),0) centavos
    FROM pagamentos p JOIN atendimentos a ON a.id=p.atendimento_id
    WHERE a.id=? AND a.unidade_id=? AND p.cancelado=0 AND a.cliente_id IS NOT NULL
      AND p.metodo IN ('dinheiro','pix','cartao_credito','cartao_debito','afins_sorria')
      AND centavos>0 AND centavos<=round(p.valor*100)
      AND NOT EXISTS (SELECT 1 FROM movimentacoes_saldo m WHERE m.pagamento_id=p.id
        OR (m.cliente_id=a.cliente_id AND m.tipo IN ('credito','estorno') AND m.pagamento_id IS NULL))
      AND NOT EXISTS (SELECT 1 FROM pagamentos_alocacoes pa WHERE pa.pagamento_id=p.id AND
        (pa.agendamento_id IS NOT NULL OR pa.valor_alocado<=0 OR NOT EXISTS
          (SELECT 1 FROM itens_atendimento i WHERE i.id=pa.item_atendimento_id AND i.atendimento_id=a.id)))
      AND NOT EXISTS (SELECT 1 FROM itens_atendimento i WHERE i.atendimento_id=a.id AND
        round(coalesce(i.valor_pago,0)*100)<>coalesce((SELECT sum(round(pa.valor_alocado*100))
          FROM pagamentos_alocacoes pa JOIN pagamentos pg ON pg.id=pa.pagamento_id
          WHERE pa.item_atendimento_id=i.id AND pg.cancelado=0 AND pg.atendimento_id=a.id),0))
    `,
    [id, unidade],
  );
}

export async function conciliarDiferenca(
  id: number,
  unidade: number,
  autor: number,
  dados: { cliente: number; pagamento: number; centavos: number },
) {
  const { cliente, pagamento, centavos } = dados;
  await prepararTrocas();
  return transacionarCredito(
    cliente,
    'conciliar_pagamento',
    { id, unidade, autor, pagamento, centavos },
    String(pagamento),
    async (tx) => {
      const atual = (await diferencas(id, unidade)).find((d) => d.pagamento === pagamento);
      if (
        !atual ||
        atual.cliente !== cliente ||
        atual.centavos !== centavos ||
        (await queryOne('SELECT id FROM financeiro_creditos WHERE pagamento_origem_id=?', [pagamento]))
      )
        throw new CreditoErro('Pagamento ou crédito alterado. Atualize o atendimento.');
      const mov = await tx.movimento(cliente, 'credito', centavos, {
        atendimentoId: id,
        pagamentoId: pagamento,
        observacoes: 'Conciliação de valor sem procedimento no atendimento #' + id + ' por usuário #' + autor,
      });
      tx.novoCredito(cliente, centavos, 'pagamento', mov.id, pagamento);
      return { status: 200, body: { saldo: mov.saldo } };
    },
  );
}

export async function retirarComCredito(
  id: number,
  unidade: number,
  autor: number,
  cliente: number,
  ids: number[],
) {
  await prepararTrocas();
  return transacionarCredito(cliente, 'remocao', { id, unidade, autor, ids }, undefined, async (tx) => {
    const ativos = `SELECT count(*) FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
      WHERE a.id=? AND a.unidade_id=? AND a.cliente_id=? AND a.status IN ('avaliacao','triagem')
      AND i.id IN (SELECT value FROM json_each(?)) AND i.status IN ('pendente','pago')
      AND i.concluido_at IS NULL AND i.origem_agendamento_id IS NULL
      AND NOT ${await itemForaDaVisitaSql()} AND NOT (${await quitacaoSql()})
      AND NOT EXISTS(SELECT 1 FROM agendamentos ag WHERE ag.item_atendimento_origem_id=i.id AND ag.status<>'cancelado')
      AND NOT EXISTS(SELECT 1 FROM prontuario_evolucao_itens pe WHERE pe.item_atendimento_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM prontuarios pr WHERE pr.item_atendimento_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM pagamentos_alocacoes pa WHERE pa.item_atendimento_id=i.id AND pa.agendamento_id IS NOT NULL)`;
    const params = [id, unidade, cliente, JSON.stringify(ids), ids.length];
    if (!(await queryOne('SELECT 1 WHERE (' + ativos + ')=?', params)))
      throw new CreditoErro('Confira execução, agendamento, prontuário e quitação antes de remover.');
    tx.add('UPDATE financeiro_operacoes SET validado=0 WHERE id=? AND (' + ativos + ')<>?', [
      tx.id,
      ...params,
    ]);
    let total = 0;
    for (const item of ids) {
      const origem = await carregarCobertura(item, cliente, unidade);
      if (origem.pago > 0) {
        await liberarCredito(tx, origem, 'Remoção no atendimento #' + id + ' por usuário #' + autor);
        total += origem.pago;
      }
      // A desistência tem uma operação única por item, inclusive na remoção em grupo.
      const op = item === ids[0] ? tx.id : crypto.randomUUID();
      if (op !== tx.id)
        tx.add(
          `INSERT INTO financeiro_operacoes(id,chave,assinatura,tipo,cliente_id,resposta,status,validado)
        SELECT ?,?,assinatura,tipo,cliente_id,resposta,status,1 FROM financeiro_operacoes WHERE id=?`,
          [op, op, tx.id],
        );
      tx.add('DELETE FROM itens_atendimento_destinos WHERE item_atendimento_id=?', [item]);
      tx.add('INSERT INTO financeiro_desistencias(item_id,operacao_id) VALUES (?,?)', [item, op]);
    }
    if (total <= 0) throw new CreditoErro('Confira a origem do pagamento antes de remover.');
    return {
      status: 200,
      body: { message: 'Procedimento removido e valor pago liberado em saldo.', credito: total / 100 },
    };
  });
}
