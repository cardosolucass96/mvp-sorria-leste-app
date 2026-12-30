import { query } from "@/lib/db";
import {
  itemDesistidoSql,
  orcamentoRetomavelSql,
} from "@/lib/helpers/itensOrcamento";
import { quitacaoSql } from "@/lib/helpers/quitacaoDinheiro";
import { nomePessoa } from "@/lib/utils/nomePessoa";

// Paginação por pessoa, sem cortar o histórico de uma pessoa entre páginas.
export async function lerUnidade(uid: number, cursor: number) {
  const limit = 1200;
  const [clients, ignored, scheduled] = await Promise.all([
    query<{
      id: number;
      nome: string;
      origem: string;
      endereco: string;
      sexo: string;
      nasc: string;
      saldo: number;
    }>(
      `WITH ids AS (
 SELECT cliente_id id FROM atendimentos WHERE unidade_id=? AND cliente_id>?
 UNION SELECT cliente_id FROM agendamentos WHERE unidade_id=? AND cliente_id>?
 UNION SELECT cliente_id FROM followup_tarefas WHERE unidade_id=? AND cliente_id>? AND excluida_em IS NULL
 ) SELECT c.id,c.nome,coalesce(nullif(trim(c.origem),''),'Sem origem') origem,coalesce(c.endereco,'') endereco,
 coalesce(c.sexo,'') sexo,coalesce(c.data_nascimento,'') nasc,coalesce(s.saldo,0) saldo
 FROM ids JOIN clientes c ON c.id=ids.id LEFT JOIN saldo_clientes s ON s.cliente_id=c.id
 ORDER BY c.id LIMIT ?`,
      [uid, cursor, uid, cursor, uid, cursor, limit],
    ),
    itemDesistidoSql(),
    quitacaoSql(),
  ]);
  const max = clients.at(-1)?.id ?? cursor,
    params = [uid, cursor, max];
  const [visits, items, receipts, appointments, tasks] = await Promise.all([
    query<{
      id: number;
      c: number;
      dia: string;
      avaliador: string;
      status: string;
      tipo: string;
    }>(
      `SELECT a.id,a.cliente_id c,date(a.created_at,'-3 hours') dia,
 coalesce(u.nome,'') avaliador,a.status,a.tipo FROM atendimentos a LEFT JOIN usuarios u ON u.id=a.avaliador_id
 WHERE a.unidade_id=? AND a.cliente_id>? AND a.cliente_id<=?`,
      params,
    ),
    query<{
      id: number;
      c: number;
      a: number;
      nome: string;
      executor: string;
      status: string;
      dia: string;
      feito: string | null;
      valor: number;
      pago: number;
      aberto: number;
      grupo: string | null;
    }>(
      `SELECT i.id,a.cliente_id c,a.id a,p.nome,coalesce(u.nome,'') executor,i.status,
 date(i.created_at,'-3 hours') dia,CASE WHEN i.status='concluido' THEN date(i.concluido_at,'-3 hours') END feito,
 coalesce(i.valor_final,i.valor,0) valor,coalesce(i.valor_pago,0) pago,
 CASE WHEN ${orcamentoRetomavelSql} AND NOT (${scheduled}) THEN 1 ELSE 0 END aberto,i.group_id grupo
 FROM atendimentos a JOIN itens_atendimento i ON i.atendimento_id=a.id JOIN procedimentos p ON p.id=i.procedimento_id
 LEFT JOIN usuarios u ON u.id=i.executor_id WHERE a.unidade_id=? AND a.cliente_id>? AND a.cliente_id<=? AND NOT (${ignored})`,
      params,
    ),
    query<{ c: number; a: number; dia: string; valor: number }>(
      `SELECT a.cliente_id c,a.id a,date(p.created_at,'-3 hours') dia,round(sum(p.valor),2) valor
 FROM pagamentos p JOIN atendimentos a ON a.id=p.atendimento_id WHERE a.unidade_id=? AND a.cliente_id>? AND a.cliente_id<=?
 AND coalesce(p.cancelado,0)=0 GROUP BY a.id,dia,coalesce('g'||p.pagamento_grupo_id,'p'||p.id)`,
      params,
    ),
    query<{
      c: number;
      dia: string;
      hora: string;
      criado: string;
      tipo: string;
      status: string;
    }>(
      `SELECT cliente_id c,date(data_agendada,'-3 hours') dia,time(data_agendada,'-3 hours') hora,
 date(created_at,'-3 hours') criado,tipo,status FROM agendamentos WHERE unidade_id=? AND cliente_id>? AND cliente_id<=? AND data_agendada IS NOT NULL`,
      params,
    ),
    query<{
      c: number;
      dia: string;
      fim: string | null;
      nome: string;
      titulo: string;
      prazo: string;
    }>(
      `SELECT f.cliente_id c,date(f.created_at,'-3 hours') dia,
 date(f.concluida_em,'-3 hours') fim,u.nome,f.titulo,date(f.vencimento_em,'-3 hours') prazo
 FROM followup_tarefas f JOIN usuarios u ON u.id=f.responsavel_usuario_id
 WHERE f.unidade_id=? AND f.cliente_id>? AND f.cliente_id<=? AND f.excluida_em IS NULL`,
      params,
    ),
  ]);
  return {
    clients: clients.map((c) => ({ ...c, nome: nomePessoa(c.nome) })),
    visits,
    items,
    receipts,
    appointments,
    tasks,
    next: clients.length === limit ? max : null,
  };
}
export type Dados = Awaited<ReturnType<typeof lerUnidade>>;
