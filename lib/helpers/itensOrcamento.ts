// Um destino sem etapa representa o adiamento do procedimento inteiro.
// As consultas que usam esta expressão devem usar o alias "i" para o item.
export const itemEmOrcamentoSql = `EXISTS (
  SELECT 1 FROM itens_atendimento_destinos d
  WHERE i.status <> 'pago'
    AND d.item_atendimento_id = i.id
    AND d.atendimento_id = i.atendimento_id
    AND d.etapa_modelo_id IS NULL
    AND d.destino_status = 'nao_pago_sem_data'
)`;
