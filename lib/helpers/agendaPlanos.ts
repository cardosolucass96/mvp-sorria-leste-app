import { query, queryOne } from '@/lib/db';
import { itemDesistidoSql } from './itensOrcamento';
import { lerTratamento, beneficiosDaSessao, beneficiosAnuais } from '@/lib/procedimentos/tratamentos';
import { addDaysToClinicDateKey, getClinicDateKey } from '@/lib/time';
import type { ControlePlano } from './planosAntigos';

type Base = Pick<ControlePlano,'raiz'|'cliente_id'|'cliente'|'plano'|'atendimento_id'|'saldo'|'total'|'inicioPrevisao'|'visita'>;
type Atual = Base & {roteiro:string; montagem:number; agendamento:number|null; status:string};
export function prever(p:Base & {roteiro?:string;usados?:string|null}) {
  const t=lerTratamento(p.roteiro);
  const extras=p.total===12 ? beneficiosAnuais(/prime/i.test(p.plano),p.usados) : /^pacote orto semestral$/i.test(p.plano.trim()) ? ['Profilaxia'] : [];
  return Array.from({length:p.inicioPrevisao ? p.saldo??0 : 0},(_,idx)=>{
    const numero=p.total-p.saldo!+idx+1;
    const beneficios=t ? beneficiosDaSessao(t,numero).map(b=>b==='Limpeza'?'Profilaxia':b)
      : extras.filter(b=>b==='Profilaxia'||numero===p.total);
    return {numero,dia:t?.programadas?.[numero] ? getClinicDateKey(new Date(t.programadas[numero])) : addDaysToClinicDateKey(p.inicioPrevisao,idx*30),beneficios};
  });
}

// A projeção acompanha o pagamento e a evolução. Não cria reservas de horário
// nem replica vendas. Durante o check-in, o retorno continua visível até a baixa.
export async function planosDaAgenda(unidade:number,cliente:number|null) {
  const credito=await queryOne("SELECT name FROM sqlite_master WHERE type='table' AND name='financeiro_liberacoes'");
  return query<Atual>(`WITH pagos AS (
    SELECT i.id raiz,i.atendimento_id,a.cliente_id,c.nome cliente,p.nome plano,
      i.etapas_valores roteiro,i.status,
      json_array_length(i.etapas_valores,'$.tratamento.etapas') total,
      json_extract(i.etapas_valores,'$.tratamento.numero') numero
    FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
    JOIN clientes c ON c.id=a.cliente_id JOIN procedimentos p ON p.id=i.procedimento_id
    WHERE a.unidade_id=? AND (? IS NULL OR a.cliente_id=?)
      AND coalesce(i.valor_final,i.valor)>0 AND i.valor_pago+0.001>=coalesce(i.valor_final,i.valor)
      AND CASE WHEN json_valid(i.etapas_valores) THEN json_extract(i.etapas_valores,'$.tratamento.tipo') END='manutencao'
      AND NOT ${await itemDesistidoSql()}
  ), datas AS (
    SELECT pa.item_atendimento_id raiz,pg.created_at dia FROM pagamentos_alocacoes pa
    JOIN pagamentos pg ON pg.id=pa.pagamento_id WHERE coalesce(pg.cancelado,0)=0 AND pa.valor_alocado>0
    ${credito ? `AND NOT EXISTS(SELECT 1 FROM financeiro_liberacoes l WHERE l.alocacao_id=pa.id)
      UNION ALL SELECT c.item_id,op.created_at FROM financeiro_coberturas c
      JOIN financeiro_consumos u ON u.id=c.consumo_id JOIN financeiro_operacoes op ON op.id=u.operacao_id
      WHERE c.liberada=0` : ''}
  )
  SELECT p.raiz,p.atendimento_id,p.cliente_id,p.cliente,p.plano,p.total,p.total saldo,p.roteiro,
    1 montagem,NULL agendamento,NULL visita,p.status,date(max(julianday(d.dia)),'-3 hours','+30 days') inicioPrevisao
    FROM pagos p JOIN datas d ON d.raiz=p.raiz WHERE p.status<>'concluido' AND p.numero IN (0,1)
    GROUP BY p.raiz
  UNION ALL
  SELECT p.raiz,p.atendimento_id,p.cliente_id,p.cliente,p.plano,p.total,p.total-r.numero+1 saldo,
    r.roteiro,0 montagem,g.id agendamento,s.atendimento_id visita,g.status,
    coalesce(date(g.data_agendada,'-3 hours'),date(e.concluido_em,'-3 hours','+30 days')) inicioPrevisao
    FROM pagos p JOIN tratamento_retornos r ON r.raiz=p.raiz JOIN agendamentos g ON g.id=r.agendamento_id
    JOIN tratamento_execucoes e ON e.raiz=r.raiz AND e.numero=r.numero-1
    LEFT JOIN itens_atendimento s ON s.id=r.item_id
    WHERE g.unidade_id=? AND p.cliente_id=g.cliente_id AND p.status='concluido' AND r.ativo=1
      AND ((r.item_id IS NULL AND g.status IN ('pendente','agendado','faltou')) OR s.status<>'concluido')`,
    [unidade,cliente,cliente,unidade]);
}
