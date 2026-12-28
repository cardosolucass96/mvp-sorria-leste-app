import { batch, queryOne } from '@/lib/db';

// Só visitas avulsas geradas por orto_visitas. Preservar integralmente o item
// e a reserva no arquivo antes de devolver o número da sessão ao plano.
export async function desfazerChegadaOrto(raiz:number,visita:number,unidade:number,usuario:number) {
  const joins=`FROM orto_visitas v JOIN itens_atendimento i ON i.id=v.item_id
    JOIN atendimentos a ON a.id=i.atendimento_id
    JOIN itens_atendimento original ON original.id=v.raiz
    JOIN atendimentos venda ON venda.id=original.atendimento_id`;
  const copia=`SELECT i.*,v.raiz plano_raiz,v.numero plano_numero,v.usuario_id reservado_por,
    v.criado_em reservado_em,v.valido reserva_valida,a.status estado_anterior,
    a.motivo_saida motivo_anterior,a.observacoes_encerramento observacao_anterior,
    a.finalizado_at fim_anterior,CURRENT_TIMESTAMP arquivado_em
    ${joins}`;
  const motivo=`CASE
    WHEN venda.unidade_id<>a.unidade_id OR venda.cliente_id<>a.cliente_id OR venda.id=a.id OR i.procedimento_id<>original.procedimento_id THEN 'Compra divergente'
    WHEN a.tipo<>'sessao' OR a.status NOT IN ('em_execucao','aguardando_pagamento') OR a.finalizado_at IS NOT NULL THEN 'Situação da visita mudou'
    WHEN i.status<>'pago' OR i.executor_id IS NOT NULL OR i.concluido_at IS NOT NULL THEN 'Sessão já assumida'
    WHEN i.valor<>0 OR coalesce(i.valor_final,i.valor)<>0 OR i.valor_pago<>0 THEN 'Visita possui valor'
    WHEN a.agendamento_id IS NOT NULL OR i.origem_agendamento_id IS NOT NULL THEN 'Visita vinculada a agendamento'
    WHEN coalesce(json_extract(i.etapas_valores,'$.tratamento.legado'),0)<>1 THEN 'Plano incompatível'
    WHEN EXISTS(SELECT 1 FROM itens_atendimento j WHERE j.atendimento_id=a.id AND j.id<>i.id) THEN 'Outros itens na visita'
    WHEN EXISTS(SELECT 1 FROM tratamento_execucoes WHERE item_id=i.id) OR EXISTS(SELECT 1 FROM prontuario_evolucoes WHERE atendimento_id=a.id)
      OR EXISTS(SELECT 1 FROM prontuarios WHERE item_atendimento_id=i.id) OR EXISTS(SELECT 1 FROM anexos_execucao WHERE item_atendimento_id=i.id) THEN 'Registro clínico vinculado'
    WHEN EXISTS(SELECT 1 FROM pagamentos WHERE atendimento_id=a.id) OR EXISTS(SELECT 1 FROM pagamentos_alocacoes WHERE item_atendimento_id=i.id) THEN 'Pagamento vinculado'
    WHEN EXISTS(SELECT 1 FROM comissoes WHERE atendimento_id=a.id OR item_atendimento_id=i.id) THEN 'Comissão vinculada'
    WHEN EXISTS(SELECT 1 FROM agendamentos WHERE atendimento_origem_id=a.id OR atendimento_sessao_id=a.id) THEN 'Outro agendamento vinculado'
    END`;
  const filtro=' WHERE v.raiz=? AND a.id=? AND a.unidade_id=?';
  const args=[raiz,visita,unidade];
  const bloqueio=await queryOne<{motivo:string|null}>('SELECT '+motivo+' motivo '+joins+filtro,args);
  if(!bloqueio || bloqueio.motivo) return bloqueio?.motivo || 'Visita não localizada';
  const resultados=await batch([
    {sql:`CREATE TABLE IF NOT EXISTS orto_chegadas_arquivadas AS SELECT 0 arquivado_por,x.*
      FROM (${copia}) x WHERE 0`},
    {sql:'CREATE UNIQUE INDEX IF NOT EXISTS orto_arquivo_visita ON orto_chegadas_arquivadas(atendimento_id)'},
    {sql:`INSERT INTO orto_chegadas_arquivadas SELECT ?,x.* FROM (${copia}
      ${filtro} AND (${motivo}) IS NULL) x`,params:[usuario,...args]},
    {sql:`DELETE FROM orto_visitas WHERE changes()=1 AND raiz=?
      AND item_id=(SELECT id FROM orto_chegadas_arquivadas WHERE atendimento_id=?)`,params:[raiz,visita]},
    {sql:`DELETE FROM itens_atendimento WHERE changes()=1 AND atendimento_id=?
      AND id=(SELECT id FROM orto_chegadas_arquivadas WHERE atendimento_id=?)`,params:[visita,visita]},
    {sql:`UPDATE atendimentos SET status='encerrado',motivo_saida='sem_tratamento',
      observacoes_encerramento='Chegada de Ortodontia desfeita antes do início da sessão.',
      finalizado_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE changes()=1 AND id=? AND unidade_id=?`,params:[visita,unidade]},
  ]);
  if(resultados[resultados.length-1].meta?.changes===1) return null;
  return 'A visita mudou. Atualize a ficha';
}
