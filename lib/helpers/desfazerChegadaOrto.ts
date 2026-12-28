import { batch } from '@/lib/db';

// Só visitas avulsas geradas por orto_visitas. Preservar integralmente o item
// e a reserva no arquivo antes de devolver o número da sessão ao plano.
export async function desfazerChegadaOrto(raiz:number,visita:number,unidade:number,usuario:number) {
  const copia=`SELECT i.*,v.raiz plano_raiz,v.numero plano_numero,v.usuario_id reservado_por,
    v.criado_em reservado_em,v.valido reserva_valida,a.status estado_anterior,
    a.motivo_saida motivo_anterior,a.observacoes_encerramento observacao_anterior,
    a.finalizado_at fim_anterior,CURRENT_TIMESTAMP arquivado_em
    FROM orto_visitas v JOIN itens_atendimento i ON i.id=v.item_id
    JOIN atendimentos a ON a.id=i.atendimento_id
    JOIN itens_atendimento original ON original.id=v.raiz
    JOIN atendimentos venda ON venda.id=original.atendimento_id`;
  const resultados=await batch([
    {sql:`CREATE TABLE IF NOT EXISTS orto_chegadas_arquivadas AS SELECT 0 arquivado_por,x.*
      FROM (${copia}) x WHERE 0`},
    {sql:'CREATE UNIQUE INDEX IF NOT EXISTS orto_arquivo_visita ON orto_chegadas_arquivadas(atendimento_id)'},
    {sql:`INSERT INTO orto_chegadas_arquivadas SELECT ?,x.* FROM (${copia}
      WHERE v.raiz=? AND a.id=? AND a.unidade_id=? AND venda.unidade_id=a.unidade_id
        AND venda.cliente_id=a.cliente_id AND venda.id<>a.id AND i.procedimento_id=original.procedimento_id
        AND a.tipo='sessao' AND a.status='em_execucao' AND a.agendamento_id IS NULL
        AND a.finalizado_at IS NULL AND i.status='pago' AND i.executor_id IS NULL AND i.concluido_at IS NULL
        AND i.valor=0 AND i.valor_final=0 AND i.valor_pago=0 AND i.origem_agendamento_id IS NULL
        AND json_extract(i.etapas_valores,'$.tratamento.legado')=1
        AND NOT EXISTS(SELECT 1 FROM itens_atendimento j WHERE j.atendimento_id=a.id AND j.id<>i.id)
        AND NOT EXISTS(SELECT 1 FROM tratamento_execucoes WHERE item_id=i.id)
        AND NOT EXISTS(SELECT 1 FROM prontuario_evolucoes WHERE atendimento_id=a.id)
        AND NOT EXISTS(SELECT 1 FROM prontuarios WHERE item_atendimento_id=i.id)
        AND NOT EXISTS(SELECT 1 FROM pagamentos WHERE atendimento_id=a.id)
        AND NOT EXISTS(SELECT 1 FROM pagamentos_alocacoes WHERE item_atendimento_id=i.id)
        AND NOT EXISTS(SELECT 1 FROM comissoes WHERE atendimento_id=a.id OR item_atendimento_id=i.id)
        AND NOT EXISTS(SELECT 1 FROM agendamentos WHERE atendimento_origem_id=a.id OR atendimento_sessao_id=a.id)
      ) x`,params:[usuario,raiz,visita,unidade]},
    {sql:`DELETE FROM orto_visitas WHERE changes()=1 AND raiz=?
      AND item_id=(SELECT id FROM orto_chegadas_arquivadas WHERE atendimento_id=?)`,params:[raiz,visita]},
    {sql:`DELETE FROM itens_atendimento WHERE changes()=1 AND atendimento_id=?
      AND id=(SELECT id FROM orto_chegadas_arquivadas WHERE atendimento_id=?)`,params:[visita,visita]},
    {sql:`UPDATE atendimentos SET status='encerrado',motivo_saida='sem_tratamento',
      observacoes_encerramento='Chegada de Ortodontia desfeita antes do início da sessão.',
      finalizado_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE changes()=1 AND id=? AND unidade_id=?`,params:[visita,unidade]},
  ]);
  return resultados[resultados.length-1].meta?.changes===1;
}
