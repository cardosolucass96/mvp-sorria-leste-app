import 'server-only';
import { execute, queryOne } from '@/lib/db';
import { garantirProntuarioEvolucoesSchema } from '@/lib/helpers/garantirProntuarioEvolucoesSchema';
import { prepararVinculos } from '@/lib/helpers/termoExecucao';
import { prepararQuitacoes } from '@/lib/helpers/quitacaoDinheiro';
import type { CreditoTransacao } from './credito-transacao';

export async function prepararTrocaClinica() {
  await garantirProntuarioEvolucoesSchema();
  await prepararVinculos();
  await prepararQuitacoes();
  await execute(`CREATE TABLE IF NOT EXISTS trocas_clinicas (
    origem_id INTEGER PRIMARY KEY REFERENCES itens_atendimento(id),
    destino_id INTEGER NOT NULL UNIQUE REFERENCES itens_atendimento(id),
    atendimento_id INTEGER NOT NULL REFERENCES atendimentos(id),
    autor_id INTEGER NOT NULL REFERENCES usuarios(id),
    justificativa TEXT NOT NULL CHECK(length(trim(justificativa))>0),
    termo_anterior TEXT, quitacao_anterior TEXT,
    operacao_id TEXT NOT NULL UNIQUE REFERENCES financeiro_operacoes(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);
  // Outra aba pode ter começado a salvar a evolução antes da troca.
  for (const tabela of ['prontuarios', 'prontuario_evolucao_itens']) {
    await execute(`CREATE TRIGGER IF NOT EXISTS impedir_evolucao_substituido_${tabela}
      BEFORE INSERT ON ${tabela}
      WHEN EXISTS(SELECT 1 FROM trocas_clinicas WHERE origem_id=NEW.item_atendimento_id)
      BEGIN SELECT RAISE(ABORT,'Procedimento substituído'); END`);
  }
  const anteriores = await queryOne(
    "SELECT name FROM sqlite_master WHERE name='execucoes_anteriores' AND type='table'",
  );
  return `AND NOT EXISTS (SELECT 1 FROM prontuarios WHERE item_atendimento_id=i.id)
    AND NOT EXISTS (SELECT 1 FROM prontuario_evolucao_itens WHERE item_atendimento_id=i.id)
    AND NOT EXISTS (SELECT 1 FROM comissoes WHERE item_atendimento_id=i.id AND tipo='execucao')
    AND NOT EXISTS (SELECT 1 FROM trocas_clinicas WHERE origem_id=i.id)
    AND CASE WHEN json_valid(i.etapas_valores) THEN
      coalesce(json_array_length(i.etapas_valores,'$.tratamento.historico'),0)=0
      AND json_extract(i.etapas_valores,'$.tratamento.raiz') IS NULL
      AND coalesce(json_extract(i.etapas_valores,'$.tratamento.numero'),1)<=1
      ELSE 1 END
    ${anteriores ? 'AND NOT EXISTS (SELECT 1 FROM execucoes_anteriores WHERE item_id=i.id)' : ''}`;
}

export function registrarTrocaClinica(
  tx: CreditoTransacao,
  atendimento: number,
  origem: number,
  destino: number,
  autor: number,
  motivo: string,
  cobrar: boolean,
  exigirTermo: boolean,
) {
  tx.add(
    `INSERT INTO trocas_clinicas (origem_id,destino_id,atendimento_id,autor_id,justificativa,operacao_id,termo_anterior,quitacao_anterior)
    VALUES (?,?,?,?,?,?,(SELECT documento FROM termos_atendimento WHERE atendimento_id=?),
      (SELECT dia FROM quitacoes_dinheiro WHERE item_id=?))`,
    [origem, destino, atendimento, autor, motivo, tx.id, atendimento, origem],
  );
  tx.add('DELETE FROM quitacoes_dinheiro WHERE item_id=?', [origem]);
  if (exigirTermo) tx.add('DELETE FROM termos_atendimento WHERE atendimento_id=?', [atendimento]);
  // O substituto começa sem data clínica ou evolução. Reaproveitar o responsável só na mesma fila.
  tx.add(
    `UPDATE itens_atendimento SET executor_id=(
    SELECT o.executor_id FROM itens_atendimento o JOIN procedimentos p ON p.id=o.procedimento_id
    JOIN procedimentos novo ON novo.id=itens_atendimento.procedimento_id
    WHERE o.id=? AND p.categoria_id IS novo.categoria_id) WHERE id=?`,
    [origem, destino],
  );
  if (cobrar) {
    tx.add(
      `UPDATE atendimentos SET status='aguardando_pagamento',liberado_por_id=NULL,liberado_em=NULL WHERE id=?`,
      [atendimento],
    );
  } else {
    tx.add(
      `INSERT INTO itens_atendimento_destinos(atendimento_id,item_atendimento_id,destino_status,executor_id)
      SELECT atendimento_id,id,'fazer_hoje',executor_id FROM itens_atendimento WHERE id=?`,
      [destino],
    );
  }
}
