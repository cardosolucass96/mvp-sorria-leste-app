import { avulsoSemTermo } from '@/lib/helpers/avulsosTermo';
import { prepararTrocaClinica, registrarTrocaClinica } from './troca-clinica';
import { antesDaObrigatoriedade } from '@/lib/helpers/vigenciaTermo';
import { tratamentoDoCadastro } from '@/lib/helpers/sessoesCatalogo';
import { gravarTratamento } from '@/lib/procedimentos/tratamentos';
import 'server-only';
import { batch, queryOne } from '@/lib/db';
import { validarDentesProcedimento } from '@/lib/helpers/dentesProcedimento';
import { itemEmOrcamentoSql } from '@/lib/helpers/itensOrcamento';
import { serviceResult } from '@/shared/result';
import { obterValorEfetivoItem } from '../public';
import { aplicarCredito, carregarCobertura, liberarCredito } from './credito-saldo';
import { centavos, CreditoErro, transacionarCredito } from './credito-transacao';
import schema from './schema-credito.json';

export async function prepararTrocas() {
  if (await queryOne("SELECT name FROM sqlite_master WHERE type='table' AND name='financeiro_desistencias'")) return;
  // A migração existente é aditiva. Não liga a configuração de crédito de outras unidades.
  await batch([...schema, `CREATE TABLE IF NOT EXISTS financeiro_desistencias (
    item_id INTEGER PRIMARY KEY REFERENCES itens_atendimento(id),
    operacao_id TEXT NOT NULL UNIQUE REFERENCES financeiro_operacoes(id)
  )`].map(sql => ({ sql })));
}

type Catalogo = { id: number; nome: string; valor: number; por_dente: number; tem_face: number;
  comissao_venda: number; comissao_acrescimo: number };
type Entrada = {
  justificativa?: string; clinica?: boolean; item_id: number; destino_original: 'orcamento' | 'desistencia';
  item_destino_id?: number; procedimento_id?: number; dentes?: unknown;
  pago_centavos: number; saldo_destino_centavos: number;
};
const idValido = (n: unknown) => Number.isSafeInteger(n) && Number(n) > 0;
const erro = (error: string, status = 400) => serviceResult({ error }, { status });

export async function trocarProcedimento(atendimentoId: number, unidadeId: number, usuarioId: number, body: unknown, chave: string | null, somenteResponsavel = false) {
  const dados = body as Entrada;
  if (!chave?.trim() || chave.length > 128 || !idValido(atendimentoId) || !idValido(dados?.item_id)
      || !['orcamento', 'desistencia'].includes(dados.destino_original)
      || !idValido(dados.pago_centavos) || !idValido(dados.saldo_destino_centavos)
      || idValido(dados.item_destino_id) === idValido(dados.procedimento_id)
      || dados.item_destino_id === dados.item_id) return erro('Escolha o novo procedimento e o destino do original.');

  const visita = await queryOne<{ cliente_id: number; status: string; created_at:string }>(
    'SELECT cliente_id,status,created_at FROM atendimentos WHERE id=? AND unidade_id=?', [atendimentoId, unidadeId]);
  if (!visita) return erro('Atendimento não encontrado.', 404);
  const clinica = dados.clinica === true;
  const motivo = typeof dados.justificativa==='string' ? dados.justificativa.trim() : '';
  if (somenteResponsavel && !clinica) return erro('Acesso restrito à recepção.',403);
  if (clinica && (dados.destino_original!=='desistencia' || !dados.procedimento_id || dados.item_destino_id ||
      !motivo || motivo.length>1000)) return erro('Escolha o novo procedimento e justifique a troca em até 1.000 caracteres.');
  if (clinica && visita.status!=='em_execucao') return erro('Atualize o atendimento. A troca clínica exige Em Execução.',409);
  if (!clinica && visita.status !== 'aguardando_pagamento') return erro('Retome o atendimento em Aguardando Pagamento para trocar.', 409);
  const clienteId = visita.cliente_id;
  if (!await queryOne('SELECT id FROM itens_atendimento WHERE id=? AND atendimento_id=?', [dados.item_id, atendimentoId])) {
    return erro('Procedimento não encontrado neste atendimento.', 409);
  }
  if (somenteResponsavel && !await queryOne('SELECT id FROM itens_atendimento WHERE id=? AND executor_id=?',[dados.item_id,usuarioId])) {
    return erro('Somente o dentista responsável pode trocar este procedimento.',403);
  }
  await prepararTrocas();
  const restricoes = clinica ? await prepararTrocaClinica() : '';
  const exigirTermo = clinica && !antesDaObrigatoriedade(visita.created_at);

  return transacionarCredito(clienteId, 'troca', { atendimentoId, unidadeId, usuarioId, dados }, chave, async tx => {
    const ids = [dados.item_id];
    if (dados.item_destino_id) ids.push(dados.item_destino_id);
    const disponiveis = `SELECT COUNT(*) FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
      WHERE a.id=? AND a.unidade_id=? AND a.cliente_id=? AND a.status=?
        ${restricoes}
        ${somenteResponsavel ? 'AND i.executor_id=?' : ''}
        AND i.id IN (SELECT value FROM json_each(?)) AND i.status IN ('pendente','pago'${clinica ? ",'executando'" : ''})
        AND (i.status='pendente' OR i.valor_pago>0) AND i.concluido_at IS NULL
        AND NOT ${itemEmOrcamentoSql}
        AND NOT EXISTS (SELECT 1 FROM financeiro_desistencias d WHERE d.item_id=i.id)
        AND NOT EXISTS (SELECT 1 FROM agendamentos ag WHERE ag.item_atendimento_origem_id=i.id
          AND ag.status IN ('pendente','agendado','realizado'))`;
    const params = [atendimentoId, unidadeId, clienteId, visita.status, ...(somenteResponsavel ? [usuarioId] : []), JSON.stringify(ids)];
    if (!await queryOne(`SELECT 1 WHERE (${disponiveis})=?`, [...params, ids.length])) {
      throw new CreditoErro(clinica ? 'Confira se o item continua ativo, sem evolução, realização anterior ou agendamento vinculado.' : 'Use procedimentos ativos da mesma visita, sem agendamento ou execução iniciada.');
    }
    // Revalidar dentro do lote também protege contra agendamento ou arquivamento concorrente.
    tx.add(`UPDATE financeiro_operacoes SET validado=0 WHERE id=? AND (${disponiveis})<>?`, [tx.id, ...params, ids.length]);
    const origem = await carregarCobertura(dados.item_id, clienteId, unidadeId);
    const { item, pago } = origem;
    if (pago !== dados.pago_centavos || (!clinica && pago >= centavos(obterValorEfetivoItem(item)))) {
      throw new CreditoErro(clinica ? 'O valor pago mudou. Atualize o atendimento.' : 'Só é possível trocar um procedimento parcialmente pago. Atualize os valores.');
    }
    let destino: typeof origem;
    if (dados.item_destino_id) {
      destino = await carregarCobertura(dados.item_destino_id, clienteId, unidadeId);
    } else {
      const proc = await queryOne<Catalogo>('SELECT * FROM procedimentos WHERE id=? AND ativo=1', [dados.procedimento_id]);
      if (!proc || proc.id === item.procedimento_id) throw new CreditoErro('Selecione outro procedimento ativo.', 400);
      const selecao = proc.por_dente ? validarDentesProcedimento(dados.dentes, { exigirFaces: !!proc.tem_face }) : null;
      if (selecao && !selecao.ok) throw new CreditoErro(selecao.error, 400);
      if (selecao && selecao.dentes.length !== 1) throw new CreditoErro('Selecione um dente para a troca.', 400);
      const id = await tx.proximoId('itens_atendimento');
      const roteiro = gravarTratamento(await tratamentoDoCadastro(proc));
      const vendedor = item.criado_por_id || usuarioId;
      tx.add(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_original,valor_final,dentes,dente_unico,etapa_label,etapas_valores)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [id, atendimentoId, proc.id, vendedor, proc.valor, proc.valor, proc.valor,
        selecao ? JSON.stringify(selecao.dentes) : null, selecao?.dentes[0].dente ?? null, roteiro.etapa_label, roteiro.etapas_valores]);
      destino = { caixa: [], creditos: [], pago: 0, item: {
        id, cliente_id: clienteId, unidade_id: unidadeId, atendimento_id: atendimentoId, procedimento_id: proc.id,
        criado_por_id: vendedor, valor: proc.valor, valor_final: proc.valor, valor_pago: 0, status: 'pendente',
        etapa_modelo_id: null, etapas_valores: roteiro.etapas_valores, adicionado_em_execucao: 0,
        comissao_venda: proc.comissao_venda, comissao_acrescimo: proc.comissao_acrescimo,
      } };
    }
    const saldo = centavos(obterValorEfetivoItem(destino.item)) - destino.pago;
    if (saldo !== dados.saldo_destino_centavos) throw new CreditoErro('O saldo do novo procedimento mudou. Atualize a página.');
    const nomes = await queryOne<{ antigo: string; novo: string }>(
      'SELECT p.nome antigo,n.nome novo FROM procedimentos p JOIN procedimentos n ON n.id=? WHERE p.id=?',
      [destino.item.procedimento_id, item.procedimento_id]);
    const orcar = dados.destino_original === 'orcamento';
    const resumo = `Troca #${atendimentoId}: ${nomes?.antigo} → ${nomes?.novo} (${clinica ? 'substituição clínica' : orcar ? 'original em orçamento' : 'desistência'}). Operador #${usuarioId}.`;
    const { lotes } = await liberarCredito(tx, origem, resumo);
    const usar = Math.min(pago, saldo);
    const movimento = await aplicarCredito(tx, destino, usar, `Crédito aplicado em ${nomes?.novo} pela troca do item #${item.id}.`, lotes);
    tx.add('DELETE FROM itens_atendimento_destinos WHERE item_atendimento_id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)]);
    if (orcar) {
      tx.add(`INSERT INTO itens_atendimento_destinos(atendimento_id,item_atendimento_id,destino_status)
        VALUES (?,?,'nao_pago_sem_data')`, [atendimentoId, item.id]);
    } else {
      tx.add('INSERT INTO financeiro_desistencias(item_id,operacao_id) VALUES (?,?)', [item.id, tx.id]);
    }
    if (clinica) registrarTrocaClinica(tx,atendimentoId,item.id,destino.item.id,usuarioId,motivo,saldo>usar,exigirTermo);
    return { status: 200, body: { exigir_termo: exigirTermo && !avulsoSemTermo(nomes?.novo ?? "", destino.item.etapas_valores), item_id: destino.item.id, aplicado: usar/100, restante: (saldo-usar)/100,
      credito: (pago-usar)/100, saldo_cliente: movimento.saldo, destino_original: dados.destino_original } };
  });
}
