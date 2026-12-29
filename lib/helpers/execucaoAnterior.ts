import { batch, execute, query, queryOne } from '@/lib/db';
import { clinicDateTimeInputToUtcIso, getClinicDateKey } from '@/lib/time';
import { itemForaDaVisitaSql } from './itensOrcamento';
import { garantirProntuarioEvolucoesSchema } from './garantirProntuarioEvolucoesSchema';

export function diaAnteriorValido(dia: unknown): dia is string {
  if (typeof dia !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia >= getClinicDateKey()) return false;
  const data = new Date(dia+'T12:00:00Z');
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0,10) === dia;
}

export function diaRealizacaoValido(dia: unknown): dia is string {
  return dia === getClinicDateKey() || diaAnteriorValido(dia);
}

// A escolha do executor fica separada do histórico informado pela recepção.
export async function datasDoExecutor(ids: number[]) {
  const datas = new Map<number,string>();
  if (!ids.length) return datas;
  const tabela = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='datas_execucao'");
  if (tabela?.name !== 'datas_execucao') return datas;
  const rows = await query<{item_id:number;dia:string}>(
    'SELECT item_id,dia FROM datas_execucao WHERE item_id IN (SELECT value FROM json_each(?))',[JSON.stringify(ids)]);
  for (const row of rows) datas.set(row.item_id,row.dia);
  return datas;
}

export async function registrarDiaExecucao(id:number, executor:number, dia:string) {
  await execute(`CREATE TABLE IF NOT EXISTS datas_execucao (
    item_id INTEGER PRIMARY KEY REFERENCES itens_atendimento(id) ON DELETE CASCADE,
    executor_id INTEGER NOT NULL REFERENCES usuarios(id), dia TEXT NOT NULL,
    registrado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, valido INTEGER NOT NULL CHECK(valido=1)
  )`);
  return {sql:`INSERT INTO datas_execucao(item_id,executor_id,dia,valido)
    VALUES(?,?,?,EXISTS(SELECT 1 FROM itens_atendimento WHERE id=? AND executor_id=?
      AND status IN ('pago','pendente','executando') AND concluido_at IS NULL))
    ON CONFLICT(item_id) DO UPDATE SET dia=excluded.dia,executor_id=excluded.executor_id,
      registrado_em=CURRENT_TIMESTAMP,valido=excluded.valido`,params:[id,executor,dia,id,executor]};
}

// A data clínica é um dia local. A criação do prontuário e a liberação preservam a hora real.
export function instanteClinico(dia: string | undefined, agora: string) {
  return dia && dia !== getClinicDateKey() ? clinicDateTimeInputToUtcIso(dia+'T00:00:00')! : agora;
}

type Anterior = {item_id:number; dia:string; executor_id:number};
export async function anteriores(ids:number[]) {
  const mapa = new Map<number,Anterior>();
  if (!ids.length) return mapa;
  const existe = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='execucoes_anteriores'");
  if (existe?.name !== 'execucoes_anteriores') return mapa;
  const rows = await query<Anterior>('SELECT item_id,dia,executor_id FROM execucoes_anteriores WHERE item_id IN (SELECT value FROM json_each(?))',[JSON.stringify(ids)]);
  for (const row of rows) mapa.set(row.item_id,row);
  return mapa;
}

export async function identificarAnteriores(itens:{id:number;etapa_label:string|null}[]) {
  const mapa = await anteriores(itens.map(i=>i.id));
  const datas = await datasDoExecutor(itens.map(i=>i.id));
  for (const item of itens) {
    const dia = datas.get(item.id) ?? mapa.get(item.id)?.dia;
    if (datas.has(item.id)) Object.assign(item,{data_execucao:dia});
    if (!dia || !mapa.has(item.id)) continue;
    Object.assign(item,{realizado_em:dia});
    if (dia === getClinicDateKey()) continue;
    item.etapa_label = [item.etapa_label,'Realizado anteriormente · '+dia.split('-').reverse().join('/')].filter(Boolean).join(' · ');
  }
}

export async function prepararAnteriores() {
  await garantirProntuarioEvolucoesSchema();
  await batch([{sql:`CREATE TABLE IF NOT EXISTS execucoes_anteriores (
    item_id INTEGER PRIMARY KEY REFERENCES itens_atendimento(id),
    dia TEXT NOT NULL, executor_id INTEGER NOT NULL REFERENCES usuarios(id),
    registrado_por INTEGER NOT NULL REFERENCES usuarios(id), registrado_em TEXT NOT NULL,
    valido INTEGER NOT NULL CHECK(valido=1))`}]);
}

// Executar dentro do lote que libera a fila. Uma alteração concorrente cancela todo o lote.
export function vincularAnterior(item:number, atendimento:number, unidade:number, dia:string, executor:number, autor:number, agora:string) {
  return {sql:`INSERT INTO execucoes_anteriores(item_id,dia,executor_id,registrado_por,registrado_em,valido)
    VALUES(?,?,?,?,?,EXISTS(
      SELECT 1 FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
      WHERE i.id=? AND a.id=? AND a.unidade_id=? AND a.status='aguardando_pagamento'
        AND i.status IN ('pago','pendente') AND i.valor_pago+0.001>=COALESCE(i.valor_final,i.valor)
        AND NOT EXISTS(SELECT 1 FROM agendamentos g WHERE g.item_atendimento_origem_id=i.id AND g.status IN ('pendente','agendado'))
        AND NOT EXISTS(SELECT 1 FROM prontuario_evolucao_itens e WHERE e.item_atendimento_id=i.id)
    ))`,params:[item,dia,executor,autor,agora,item,atendimento,unidade]};
}

export const comProntuario = `EXISTS (SELECT 1 FROM prontuario_evolucao_itens vinculo
  JOIN prontuario_evolucoes ev ON ev.id=vinculo.evolucao_id
  WHERE vinculo.item_atendimento_id=i.id AND ev.atendimento_id=i.atendimento_id AND length(trim(ev.descricao))>0)`;

export async function semPendenciaClinicaSql() {
  await garantirProntuarioEvolucoesSchema();
  return `NOT EXISTS (SELECT 1 FROM itens_atendimento i WHERE i.atendimento_id=atendimentos.id
    AND NOT ${await itemForaDaVisitaSql()} AND (i.status<>'concluido' OR NOT ${comProntuario}))`;
}
