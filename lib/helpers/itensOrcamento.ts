import { queryOne } from '@/lib/db';

// Consultas com alias i. Um pago sem valor pode ser um acréscimo em execução.
// Só tratamos um "pago" como parcial se existir pagamento positivo e saldo.
export const saldoPendenteSql = `(COALESCE(i.valor_pago, 0) + 0.001 < COALESCE(i.valor_final, i.valor)
  AND (i.status <> 'pago' OR i.valor_pago > 0))`;
export const itemEmOrcamentoSql = `EXISTS (
  SELECT 1 FROM itens_atendimento_destinos d
  WHERE ${saldoPendenteSql}
    AND d.item_atendimento_id = i.id
    AND d.atendimento_id = i.atendimento_id
    AND d.etapa_modelo_id IS NULL
    AND d.destino_status = 'nao_pago_sem_data'
)`;

// A tabela é criada na primeira troca. Não exige migração para consultar o legado.
export async function itemDesistidoSql() {
  const tabela = await queryOne<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name='financeiro_desistencias'");
  return tabela?.name === 'financeiro_desistencias'
    ? 'EXISTS (SELECT 1 FROM financeiro_desistencias des WHERE des.item_id = i.id)'
    : '0';
}

export async function itemForaDaVisitaSql() {
  return `(${itemEmOrcamentoSql} OR ${await itemDesistidoSql()})`;
}

// Os atendimentos antigos podem ter saldo na lista sem um destino explícito.
// Usa os mesmos aliases i e a do repositório de Orçamentos em Aberto.
export const orcamentoLegadoSql = `(COALESCE(a.tipo, 'normal') != 'sessao'
  AND i.adicionado_em_execucao = 0 AND a.status IN ('finalizado','encerrado','em_execucao'))`;

export const orcamentoRetomavelSql = `(i.status IN ('pendente','pago') AND ${saldoPendenteSql}
  AND (${itemEmOrcamentoSql} OR ${orcamentoLegadoSql}))`;
