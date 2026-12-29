import { execute, query, queryOne } from '@/lib/db';
import { getClinicDateKey } from '@/lib/time';
import { itemForaDaVisitaSql } from './itensOrcamento';

export function dataQuitacaoValida(dia: unknown): dia is string {
  if (typeof dia !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia <= getClinicDateKey()) return false;
  const data = new Date(dia + 'T00:00:00Z');
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0,10) === dia;
}

export async function prepararQuitacoes() {
  await execute(`CREATE TABLE IF NOT EXISTS quitacoes_dinheiro (
    item_id INTEGER PRIMARY KEY REFERENCES itens_atendimento(id) ON DELETE CASCADE,
    dia TEXT NOT NULL, registrado_por INTEGER NOT NULL REFERENCES usuarios(id),
    atualizado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
}

export type Quitacao = {
  item_id: number;
  atendimento_id: number;
  cliente: string;
  procedimento: string;
  saldo: number;
  dia: string;
};

// O saldo sempre vem do item. Uma previsão nunca é uma entrada no caixa.
export async function listarQuitacoes(unidade: number, atendimento?: number) {
  const existe = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='quitacoes_dinheiro'");
  if (existe?.name !== 'quitacoes_dinheiro') return [];
  return query<Quitacao>(`SELECT q.item_id, q.dia, i.atendimento_id, c.nome AS cliente, p.nome AS procedimento,
      ROUND(COALESCE(i.valor_final,i.valor)-COALESCE(i.valor_pago,0),2) AS saldo
    FROM quitacoes_dinheiro q JOIN itens_atendimento i ON i.id=q.item_id
    JOIN atendimentos a ON a.id=i.atendimento_id
    JOIN clientes c ON c.id=a.cliente_id JOIN procedimentos p ON p.id=i.procedimento_id
    WHERE a.unidade_id=? ${atendimento === undefined ? '' : 'AND a.id=?'}
      AND COALESCE(i.valor_final,i.valor)>COALESCE(i.valor_pago,0)+0.001
      AND NOT ${await itemForaDaVisitaSql()}
    ORDER BY q.dia, q.item_id`, atendimento === undefined ? [unidade] : [unidade,atendimento]);
}

export async function comandoQuitacao(item: number, atendimento: number, unidade: number, dia: string, operador: number, entrada: number) {
  return {
    sql: `INSERT INTO quitacoes_dinheiro(item_id,dia,registrado_por)
      SELECT i.id,?,? FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
      WHERE i.id=? AND a.id=? AND a.unidade_id=? AND a.status='aguardando_pagamento'
        AND i.status IN ('pago','pendente') AND i.concluido_at IS NULL
        AND ROUND(COALESCE(i.valor_final,i.valor)-COALESCE(i.valor_pago,0),2)>?
        AND NOT ${await itemForaDaVisitaSql()}
      ON CONFLICT(item_id) DO NOTHING`,
    params: [dia,operador,item,atendimento,unidade,entrada],
  };
}

// Apenas o estado exibido à equipe clínica muda. O item continua com o valor pago real.
export async function quitacaoSql(alias = 'i') {
  const existe = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='quitacoes_dinheiro'");
  if (existe?.name !== 'quitacoes_dinheiro') return '0';
  return `EXISTS (SELECT 1 FROM quitacoes_dinheiro qd WHERE qd.item_id=${alias}.id
    AND coalesce(${alias}.valor_pago,0)+0.001<coalesce(${alias}.valor_final,${alias}.valor))`;
}

export function statusClinicoSql(programado: string) {
  return programado === '0' ? 'i.status' :
    `CASE WHEN i.status='pendente' AND ${programado} THEN 'programado' ELSE i.status END`;
}
