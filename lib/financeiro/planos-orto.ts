import { query, queryOne } from '@/lib/db';
import { planosOrto } from '@/lib/procedimentos/tratamentos';
import { getClinicDayUtcRange } from '@/lib/time';

export interface ResumoPlano {
  nome: string; vendidos: number; contratado: number; recebido: number; realizadas: number;
  ativos: number; restantes: number; ultima: number; concluidos: number; profissionais: string | null;
}

export async function listarPlanos(unidade: number, inicio: string, fim: string) {
  const de = getClinicDayUtcRange(inicio).start;
  const ate = getClinicDayUtcRange(fim).endExclusive;
  const financeiro = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='financeiro_liberacoes'");
  const credito = financeiro?.name === 'financeiro_liberacoes';
  // Um pagamento parcelado conta no primeiro recebimento. O crédito cobre a
  // contratação sem criar uma nova entrada em caixa.
  return query<ResumoPlano>(`WITH periodo AS (SELECT julianday(?) de, julianday(?) ate),
    planos AS (SELECT value nome FROM json_each(?)),
    itens AS (
      SELECT i.id, planos.nome, COALESCE(i.valor_final,i.valor) valor, i.status,i.executor_id,
        CASE WHEN json_valid(i.etapas_valores) THEN COALESCE(json_extract(i.etapas_valores,'$.tratamento.raiz'),i.id) END raiz,
        CASE WHEN json_valid(i.etapas_valores) THEN json_array_length(i.etapas_valores,'$.tratamento.etapas') END total,
        julianday(i.concluido_at) conclusao, CASE WHEN json_valid(i.etapas_valores) THEN json_extract(i.etapas_valores,'$.tratamento.numero')>0 END AS rastreado
      FROM itens_atendimento i JOIN procedimentos p ON i.procedimento_id=p.id
      JOIN atendimentos a ON a.id=i.atendimento_id JOIN planos ON planos.nome=p.nome COLLATE NOCASE
      WHERE a.unidade_id=?
    ), receitas AS (
      SELECT i.id, julianday(pg.created_at) dia, ROUND(pa.valor_alocado*100) centavos
      FROM itens i JOIN pagamentos_alocacoes pa ON pa.item_atendimento_id=i.id
      JOIN pagamentos pg ON pg.id=pa.pagamento_id
      WHERE pg.cancelado=0 AND pa.valor_alocado>0
      ${credito ? `AND NOT EXISTS(SELECT 1 FROM financeiro_liberacoes l WHERE l.alocacao_id=pa.id)
      UNION ALL
      SELECT i.id,julianday(op.created_at),0 FROM itens i JOIN financeiro_coberturas c ON c.item_id=i.id
        JOIN financeiro_consumos u ON u.id=c.consumo_id JOIN financeiro_operacoes op ON op.id=u.operacao_id
        WHERE c.liberada=0` : ''}
    ), compras AS (
      SELECT id, MIN(dia) venda, SUM(CASE WHEN dia>=de AND dia<ate THEN centavos ELSE 0 END) recebido
      FROM receitas CROSS JOIN periodo GROUP BY id
    ), saldos AS (
      SELECT i.raiz, i.total-COUNT(CASE WHEN i.rastreado AND i.status='concluido' AND i.conclusao<ate THEN 1 END) saldo,
        MAX(i.conclusao) ultima_data
      FROM itens i JOIN compras v ON v.id=i.raiz CROSS JOIN periodo
      WHERE i.total IS NOT NULL AND v.venda<ate GROUP BY i.raiz,i.total
    ), equipe AS (
      SELECT i.nome,u.nome profissional,COUNT(*) quantidade
      FROM itens i JOIN usuarios u ON u.id=i.executor_id CROSS JOIN periodo
      WHERE i.rastreado AND i.status='concluido' AND i.conclusao>=de AND i.conclusao<ate
      GROUP BY i.nome,u.id,u.nome ORDER BY u.nome,u.id
    )
    SELECT planos.nome,
      (SELECT GROUP_CONCAT(profissional || ' (' || quantidade || ')', ' · ') FROM equipe WHERE equipe.nome=planos.nome) profissionais,
      COUNT(CASE WHEN saldo>0 THEN 1 END) ativos, COALESCE(SUM(saldo),0) restantes,
      COUNT(CASE WHEN saldo=1 THEN 1 END) ultima,
      COUNT(CASE WHEN saldo=0 AND ultima_data>=de AND ultima_data<ate THEN 1 END) concluidos, COUNT(CASE WHEN venda>=de AND venda<ate THEN 1 END) vendidos,
      SUM(CASE WHEN venda>=de AND venda<ate THEN ROUND(i.valor*100) ELSE 0 END)/100.0 contratado,
      COALESCE(SUM(recebido),0)/100.0 recebido,
      COUNT(CASE WHEN i.rastreado AND i.status='concluido' AND conclusao>=de AND conclusao<ate THEN 1 END) realizadas
    FROM planos CROSS JOIN periodo LEFT JOIN itens i ON i.nome=planos.nome LEFT JOIN compras c ON c.id=i.id LEFT JOIN saldos s ON s.raiz=i.id
    GROUP BY planos.nome ORDER BY planos.nome`, [de,ate,JSON.stringify(Object.keys(planosOrto)),unidade]);
}
