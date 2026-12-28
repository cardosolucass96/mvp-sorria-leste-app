import { getSqlUtcInstantExpression } from '@/lib/time';

// O vínculo é único por item. Uma edição do texto não muda a competência.
export function vinculoClinico(item: string, atendimento: string, opcional = false) {
  const join = opcional ? 'LEFT JOIN' : 'INNER JOIN';
  return `${join} prontuario_evolucao_itens vinc ON vinc.item_atendimento_id = ${item}
    ${join} prontuario_evolucoes registro ON registro.id = vinc.evolucao_id
      AND registro.atendimento_id = ${atendimento}
      AND length(trim(registro.descricao, char(9,10,13,32))) > 0
      AND julianday(registro.created_at) IS NOT NULL`;
}

// Recalcula a competência na leitura para incluir lançamentos antigos sem regravar o histórico.
export const comissoesElegiveis = `(
  SELECT comissao.*, CASE WHEN comissao.tipo = 'execucao'
    THEN ${getSqlUtcInstantExpression('registro.created_at')}
    ELSE ${getSqlUtcInstantExpression('comissao.created_at')} END AS competencia
  FROM comissoes comissao
  ${vinculoClinico('comissao.item_atendimento_id', 'comissao.atendimento_id', true)}
  WHERE comissao.tipo <> 'execucao' OR registro.id IS NOT NULL
)`;
