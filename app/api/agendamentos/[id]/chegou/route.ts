import { avulsoSemTermo } from '@/lib/helpers/avulsosTermo';
import { documentosSql, prepararVinculos, termoOuDispensaSql } from '@/lib/helpers/termoExecucao';
import { antesDaObrigatoriedade } from '@/lib/helpers/vigenciaTermo';
import { itemForaDaVisitaSql } from '@/lib/helpers/itensOrcamento';
import { tratamentoDoCadastro } from '@/lib/helpers/sessoesCatalogo';
import { gravarTratamento, lerTratamento } from '@/lib/procedimentos/tratamentos';
import { retornos } from '@/lib/helpers/retornosTratamento';
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { query, queryOne, batch } from '@/lib/db';
import { withUnitRole, UnitAuthenticatedContext } from '@/lib/auth/middleware';
import { Agendamento } from '@/lib/types';
import { resolverCategoriaAtendimentoAgenda } from '@/lib/helpers/categoriaAtendimentoAgenda';
import { resolveAvaliadorPadraoDaUnidade } from '@/lib/helpers/atendimentoDefaults';
import { getClinicDayUtcRange } from '@/lib/time';
import { obterValorEfetivoAgendamento, roundMoney } from '@/lib/helpers/pagamentoFlow';
import { validarDentesProcedimento, type DenteProcedimentoPayload } from '@/lib/helpers/dentesProcedimento';

interface ItemOrigem {
  criado_por_id: number;
}

interface AtendimentoExistente {
  id: number;
}

interface ItemOrigemVinculado {
  id: number;
  atendimento_id: number;
  atendimento_categoria_id: number | null;
  procedimento_id: number;
  executor_id: number | null;
  criado_por_id: number;
  status: string;
  cliente_id: number;
  dentes: string | null;
  dente_unico: string | null;
  procedimento_por_dente: number;
  procedimento_tem_face: number;
}

interface EtapaModelo {
  id: number;
  nome: string;
  valor: number | null;
}

interface AgendamentoDoCliente {
  id: number;
  cliente_id: number;
  atendimento_origem_id: number | null;
  procedimento_id: number | null;
  executor_id: number | null;
  item_atendimento_origem_id: number | null;
  etapa_modelo_id: number | null;
  pago: number;
  valor: number | null;
  valor_pago: number;
  data_agendada: string | null;
  status: string;
  tipo: string;
  procedimento_por_dente: number;
  procedimento_tem_face: number;
}

// POST /api/agendamentos/[id]/chegou - Ação "Chegou" da tela Agenda (apenas admin/atendente)
// Agrupa automaticamente todos os agendamentos do cliente para hoje num único atendimento.
export const POST = withUnitRole(['admin', 'atendente'], async (
  request: NextRequest,
  context: UnitAuthenticatedContext
) => {
  try {
    const comandos: Parameters<typeof batch>[0] = [];
    const adicionar = (sql: string, params: unknown[]) => comandos.push({ sql, params }) - 1;
    let indiceNovoAtendimento: number | null = null;
    const { id } = await context.params!;
    const agendamentoId = parseInt(id as string);
    const hojeRange = getClinicDayUtcRange();
    const body = await request.json().catch(() => ({})) as {
      via_agenda?: boolean;
      somente_quitados?:boolean;
      plano_orto?: number;
      cliente_id?: number;
      termo?: string;
      agendamento_ids?: unknown;
      dentes_por_agendamento?: Record<string, unknown>;
    };
    const dentesInformados = body.dentes_por_agendamento ?? {};
    const selecaoExplicita = body.agendamento_ids !== undefined;
    if (selecaoExplicita && !Array.isArray(body.agendamento_ids)) {
      return NextResponse.json({ error: 'Agendamentos selecionados inválidos' }, { status: 400 });
    }
    const agendamentoIdsSelecionados = selecaoExplicita
      ? Array.from(new Set(
        (body.agendamento_ids as unknown[]).map((valor) => Number(valor))
      ))
      : null;

    if (
      agendamentoIdsSelecionados
      && (
        agendamentoIdsSelecionados.length === 0
        || agendamentoIdsSelecionados.some((valor) => !Number.isInteger(valor) || valor <= 0)
        || !agendamentoIdsSelecionados.includes(agendamentoId)
      )
    ) {
      return NextResponse.json(
        { error: 'Selecione ao menos um agendamento e inclua o agendamento de referência' },
        { status: 400 }
      );
    }

    // 1. Buscar agendamento disparador e validar status
    const agendamento = await queryOne<Agendamento>(
      'SELECT * FROM agendamentos WHERE id = ?',
      [agendamentoId]
    );

    if (!agendamento) {
      return NextResponse.json({ error: 'Agendamento não encontrado' }, { status: 404 });
    }

    if (agendamento.status !== 'pendente' && agendamento.status !== 'agendado') {
      return NextResponse.json(
        { error: `Não é possível registrar chegada para agendamento com status "${agendamento.status}"` },
        { status: 400 }
      );
    }

    // Verifica se agendamento pertence à unidade atual
    const unidadeId = context.unidadeId;
    if (agendamento.unidade_id && agendamento.unidade_id !== unidadeId) {
      return NextResponse.json(
        { error: 'Agendamento não pertence a esta unidade' },
        { status: 403 }
      );
    }

    // 3. Buscar os agendamentos selecionados ou, no formato antigo, todos os
    //    agendamentos do cliente para hoje (pendente ou agendado).
    const filtroAgendamentos = agendamentoIdsSelecionados
      ? `a.id IN (${agendamentoIdsSelecionados.map(() => '?').join(', ')})`
      : `(a.id = ? OR (a.data_agendada >= ? AND a.data_agendada < ?))`;
    const parametrosAgendamentos = agendamentoIdsSelecionados
      ? [agendamento.cliente_id, unidadeId, ...agendamentoIdsSelecionados]
      : [agendamento.cliente_id, unidadeId, agendamentoId, hojeRange.start, hojeRange.endExclusive];
    const agendamentosHoje = await query<AgendamentoDoCliente>(
      `SELECT
         a.*,
         COALESCE(p.por_dente, 0) as procedimento_por_dente,
         COALESCE(p.tem_face, 0) as procedimento_tem_face
       FROM agendamentos a
       LEFT JOIN procedimentos p ON p.id = a.procedimento_id
       WHERE a.cliente_id = ?
         AND a.unidade_id = ?
         AND a.status IN ('pendente', 'agendado')
         AND ${filtroAgendamentos}
       ORDER BY a.id ASC`,
      parametrosAgendamentos
    );

    // Garante que o disparador sempre está incluído (caso data_agendada seja null)
    const idsAgrupados = new Set(agendamentosHoje.map(a => a.id));
    if (!idsAgrupados.has(agendamentoId)) {
      agendamentosHoje.unshift(agendamento as unknown as AgendamentoDoCliente);
      idsAgrupados.add(agendamentoId);
    }

    if (agendamentoIdsSelecionados) {
      const idsAusentes = agendamentoIdsSelecionados.filter((idSelecionado) => !idsAgrupados.has(idSelecionado));
      if (idsAusentes.length > 0) {
        return NextResponse.json(
          { error: 'Um ou mais agendamentos selecionados não estão disponíveis para este cliente' },
          { status: 409 }
        );
      }
    }

    // 4. Determinar se é avaliação ou sessão de procedimento
    const soAvaliacao = agendamentosHoje.every(ag => ag.tipo === 'avaliacao' || !ag.procedimento_id);
    const agendamentosProcedimento = agendamentosHoje.filter(ag => ag.tipo !== 'avaliacao' && ag.procedimento_id);
    const agendamentosVinculados = agendamentosProcedimento.filter((ag) => ag.item_atendimento_origem_id != null);
    const vinculos = await retornos(agendamentosHoje.map(a => a.id));
    for (const ag of agendamentosHoje) {
      const r = vinculos.get(ag.id);
      if (r && (!r.valido || r.cliente_id !== agendamento.cliente_id || r.unidade_id !== unidadeId ||
        r.procedimento_id !== ag.procedimento_id || ag.item_atendimento_origem_id || ag.tipo !== 'procedimento')) {
        return NextResponse.json({error:'Retorno indisponível. Confira o pagamento e a sessão original.'},{status:409});
      }
    }
    const dentesValidados = new Map<number, DenteProcedimentoPayload[]>();

    for (const ag of agendamentosProcedimento) {
      if (vinculos.has(ag.id) || ag.item_atendimento_origem_id != null || ag.procedimento_por_dente !== 1) continue;

      const validacao = validarDentesProcedimento(dentesInformados[String(ag.id)], {
        exigirFaces: ag.procedimento_tem_face === 1,
      });
      if (!validacao.ok) {
        return NextResponse.json(
          { error: `${ag.id}: ${validacao.error}`, agendamento_sem_dente_id: ag.id },
          { status: 400 }
        );
      }
      dentesValidados.set(ag.id, validacao.dentes);
    }

    let novoAtendimentoId: number | null = null;
    let quitado = body.via_agenda===true && !soAvaliacao;
    let montagemAnterior=false;
    let termoPlano:string|null=null;
    const unico=agendamentosHoje.length===1 ? vinculos.get(agendamentoId) : undefined;
    let filaOrto:number|undefined;
    if(body.plano_orto!==undefined){
      if(!quitado || !unico || unico.raiz!==body.plano_orto || unico.cliente_id!==body.cliente_id ||
        lerTratamento(unico.roteiro)?.tipo!=='manutencao'){
        return NextResponse.json({error:'Plano ou sessão indisponível. Atualize a ficha.'},{status:409});
      }
      filaOrto=(await queryOne<{id:number}>("SELECT id FROM categorias WHERE slug='orto' AND ativo=1"))?.id;
      if(!filaOrto) return NextResponse.json({error:'A fila de Ortodontia precisa estar ativa.'},{status:409});
    }
    if (quitado && unico && lerTratamento(unico.roteiro)?.tipo==='manutencao') {
      await prepararVinculos();
      const origem=await queryOne<{montagem:string; documento:string|null}>(`
        SELECT i.concluido_at montagem, (SELECT v.documento FROM termos_atendimento v
          JOIN (${documentosSql}) d ON d.chave=v.documento AND d.cliente_id=a.cliente_id
          WHERE v.atendimento_id=a.id OR v.atendimento_id IN (
            SELECT it.atendimento_id FROM tratamento_execucoes e JOIN itens_atendimento it ON it.id=e.item_id
            WHERE e.raiz=i.id) ORDER BY v.vinculado_em LIMIT 1) documento
        FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
        WHERE i.id=? AND a.cliente_id=? AND a.unidade_id=?`,[unico.raiz,agendamento.cliente_id,unidadeId]);
      montagemAnterior=antesDaObrigatoriedade(origem?.montagem);
      termoPlano=origem?.documento ?? null;
    }

    if (!soAvaliacao && agendamentosVinculados.length > 0) {
      if (agendamentosVinculados.length !== agendamentosProcedimento.length) {
        return NextResponse.json(
          { error: 'Os agendamentos de hoje misturam procedimentos vinculados e avulsos. Registre a chegada separadamente.' },
          { status: 409 }
        );
      }

      const itemOrigemIds = Array.from(new Set(
        agendamentosVinculados
          .map((ag) => ag.item_atendimento_origem_id)
          .filter((itemId): itemId is number => typeof itemId === 'number' && Number.isFinite(itemId))
      ));

      const itensOrigem = await query<ItemOrigemVinculado>(
        `SELECT
           i.id,
           i.atendimento_id,
           i.procedimento_id,
           i.executor_id,
           i.criado_por_id,
           i.status,
           a.cliente_id,
           a.categoria_id AS atendimento_categoria_id,
           i.dentes,
           i.dente_unico,
           p.por_dente as procedimento_por_dente,
           p.tem_face as procedimento_tem_face
         FROM itens_atendimento i
         INNER JOIN atendimentos a ON a.id = i.atendimento_id
         INNER JOIN procedimentos p ON p.id = i.procedimento_id
         WHERE i.id IN (${itemOrigemIds.map(() => '?').join(', ')})
           AND a.unidade_id = ?`,
        [...itemOrigemIds, unidadeId]
      );

      if (itensOrigem.length !== itemOrigemIds.length) {
        return NextResponse.json(
          { error: 'Um ou mais procedimentos vinculados não foram encontrados na unidade atual' },
          { status: 409 }
        );
      }

      const itensOrigemMap = new Map(itensOrigem.map((item) => [item.id, item]));
      const atendimentoOrigemIds = new Set<number>();
      const dentesParaRecuperarNoItem = new Map<number, DenteProcedimentoPayload>();

      for (const ag of agendamentosVinculados) {
        const itemOrigem = itensOrigemMap.get(ag.item_atendimento_origem_id!);
        if (!itemOrigem) {
          return NextResponse.json(
            { error: 'Procedimento de origem não encontrado para um dos agendamentos do grupo' },
            { status: 409 }
          );
        }

        if (itemOrigem.cliente_id !== agendamento.cliente_id) {
          return NextResponse.json(
            { error: 'Os procedimentos vinculados do grupo não pertencem ao cliente selecionado' },
            { status: 409 }
          );
        }

        if (itemOrigem.procedimento_id !== ag.procedimento_id) {
          return NextResponse.json(
            { error: 'O procedimento do agendamento não corresponde ao procedimento de origem vinculado' },
            { status: 409 }
          );
        }

        if (ag.atendimento_origem_id && ag.atendimento_origem_id !== itemOrigem.atendimento_id) {
          return NextResponse.json(
            { error: 'Um dos agendamentos aponta para um atendimento de origem diferente do item vinculado' },
            { status: 409 }
          );
        }

        if (itemOrigem.status === 'concluido') {
          return NextResponse.json(
            { error: 'Não é possível registrar chegada para um procedimento vinculado que já foi concluído' },
            { status: 409 }
          );
        }

        if (itemOrigem.procedimento_por_dente === 1 && !itemOrigem.dentes && !itemOrigem.dente_unico) {
          const validacao = validarDentesProcedimento(dentesInformados[String(ag.id)], {
            exigirFaces: itemOrigem.procedimento_tem_face === 1,
          });
          if (!validacao.ok) {
            return NextResponse.json(
              { error: `${ag.id}: ${validacao.error}`, agendamento_sem_dente_id: ag.id },
              { status: 400 }
            );
          }
          if (validacao.dentes.length !== 1) {
            return NextResponse.json(
              { error: `${ag.id}: selecione exatamente um dente para o procedimento já vinculado` },
              { status: 400 }
            );
          }
          dentesParaRecuperarNoItem.set(itemOrigem.id, validacao.dentes[0]);
        }

        atendimentoOrigemIds.add(itemOrigem.atendimento_id);
      }

      if (atendimentoOrigemIds.size !== 1) {
        return NextResponse.json(
          { error: 'Os agendamentos vinculados do grupo apontam para atendimentos de origem diferentes. Registre a chegada separadamente.' },
          { status: 409 }
        );
      }

      const atendimentoOrigemId = Array.from(atendimentoOrigemIds)[0];
      const atendimentoAberto = await queryOne<AtendimentoExistente>(
        `SELECT id FROM atendimentos
         WHERE cliente_id = ? AND status NOT IN ('finalizado', 'encerrado')
           AND unidade_id = ?
           AND id != ?`,
        [agendamento.cliente_id, unidadeId, atendimentoOrigemId]
      );

      if (atendimentoAberto) {
        return NextResponse.json(
          {
            error: 'Cliente já possui outro atendimento aberto na unidade',
            atendimento_existente_id: atendimentoAberto.id,
          },
          { status: 409 }
        );
      }

      if (quitado) {
        const pendencia=await queryOne(`SELECT i.id FROM itens_atendimento i WHERE i.atendimento_id=?
          AND i.status<>'concluido' AND NOT ${await itemForaDaVisitaSql()}
          AND (i.valor_pago+0.001<coalesce(i.valor_final,i.valor) OR (coalesce(i.valor_final,i.valor)=0 AND i.status<>'pago')) LIMIT 1`,
          [atendimentoOrigemId]);
        quitado=!pendencia;
      }
      const categoriaAtualId = itensOrigem[0].atendimento_categoria_id ?? null;
      const procedimentosOrigem = await query<{ procedimento_id: number }>(
        `SELECT i.procedimento_id FROM itens_atendimento i
         INNER JOIN atendimentos a ON a.id = i.atendimento_id
         WHERE a.id = ? AND a.unidade_id = ?`,
        [atendimentoOrigemId, unidadeId]
      );
      const categoriaId = await resolverCategoriaAtendimentoAgenda(
        procedimentosOrigem.map(item => item.procedimento_id), categoriaAtualId
      );
      if (categoriaId === null) {
        return NextResponse.json({ error: 'Não foi possível definir uma categoria ativa para o atendimento. Revise a categoria dos procedimentos.' }, { status: 409 });
      }

      adicionar(
        `UPDATE atendimentos
         SET status = 'aguardando_pagamento',
             categoria_id = COALESCE(categoria_id, ?),
             finalizado_at = NULL,
             motivo_saida = NULL,
             liberado_por_id = NULL,
             liberado_em = NULL
         WHERE id = ? AND unidade_id = ?`,
        [categoriaId, atendimentoOrigemId, unidadeId]
      );
      novoAtendimentoId = atendimentoOrigemId;

      for (const [itemId, dente] of dentesParaRecuperarNoItem) {
        adicionar(
          'UPDATE itens_atendimento SET dentes = ?, dente_unico = ? WHERE id = ?',
          [JSON.stringify([dente]), dente.dente, itemId]
        );
      }

      for (const ag of agendamentosVinculados) {
        const itemOrigem = itensOrigemMap.get(ag.item_atendimento_origem_id!);
        if (!itemOrigem) continue;

        if (ag.executor_id != null && !['executando', 'concluido'].includes(itemOrigem.status) && ag.executor_id !== itemOrigem.executor_id) {
          adicionar(
            'UPDATE itens_atendimento SET executor_id = ? WHERE id = ?',
            [ag.executor_id, itemOrigem.id]
          );
        }

        if (ag.etapa_modelo_id != null) {
          adicionar(
            `DELETE FROM itens_atendimento_destinos
             WHERE atendimento_id = ?
               AND item_atendimento_id = ?
               AND (etapa_modelo_id = ? OR (etapa_modelo_id IS NULL AND destino_status = 'nao_pago_sem_data'))`,
            [atendimentoOrigemId, itemOrigem.id, ag.etapa_modelo_id]
          );
        } else {
          adicionar(
            `DELETE FROM itens_atendimento_destinos
             WHERE atendimento_id = ?
               AND item_atendimento_id = ?
               AND etapa_modelo_id IS NULL`,
            [atendimentoOrigemId, itemOrigem.id]
          );
        }

        adicionar(
          `UPDATE agendamentos SET status = 'realizado', atendimento_sessao_id = COALESCE(?,
              (SELECT id FROM atendimentos WHERE agendamento_id = ? ORDER BY id DESC LIMIT 1)) WHERE id = ?`,
          [novoAtendimentoId, agendamentoId, ag.id]
        );
      }

      for (const ag of agendamentosHoje.filter(a => a.tipo === 'avaliacao' || !a.procedimento_id)) {
        adicionar(
          `UPDATE agendamentos SET status = 'realizado', atendimento_sessao_id = COALESCE(?,
              (SELECT id FROM atendimentos WHERE agendamento_id = ? ORDER BY id DESC LIMIT 1)) WHERE id = ?`,
          [novoAtendimentoId, agendamentoId, ag.id]
        );
      }
    } else if (soAvaliacao) {
      // 5. Verificar que o cliente não tem atendimento aberto hoje na mesma unidade
      const atendimentoAberto = await queryOne<AtendimentoExistente>(
        `SELECT id FROM atendimentos
         WHERE cliente_id = ? AND status NOT IN ('finalizado', 'encerrado')
         AND created_at >= ? AND created_at < ? AND unidade_id = ?`,
        [agendamento.cliente_id, hojeRange.start, hojeRange.endExclusive, unidadeId]
      );

      if (atendimentoAberto) {
        return NextResponse.json(
          {
            error: 'Cliente já possui atendimento aberto hoje',
            atendimento_existente_id: atendimentoAberto.id,
          },
          { status: 409 }
        );
      }

      const categoriaId = await resolverCategoriaAtendimentoAgenda([]);
      if (categoriaId === null) {
        return NextResponse.json({ error: 'A fila Execução precisa estar ativa para registrar a chegada.' }, { status: 409 });
      }

      // Avaliação: se tem avaliador atribuído, já entra direto em 'avaliacao'
      const avaliadorAgendadoId = agendamentosHoje.find(ag => ag.executor_id)?.executor_id || null;
      const avaliadorId = avaliadorAgendadoId
        ?? await resolveAvaliadorPadraoDaUnidade(unidadeId, context.user.sub);
      const statusInicial = avaliadorId ? 'avaliacao' : 'triagem';

      indiceNovoAtendimento = adicionar(
        `INSERT INTO atendimentos (cliente_id, avaliador_id, status, tipo, agendamento_id, observacoes, unidade_id, categoria_id)
         VALUES (?, ?, ?, 'normal', ?, ?, ?, ?)`,
        [agendamento.cliente_id, avaliadorId, statusInicial, agendamentoId, `Avaliação agendada (#${agendamentoId})`, unidadeId, categoriaId]
      );

      // Marca todos os agendamentos de avaliação como realizados
      for (const ag of agendamentosHoje) {
        adicionar(
          `UPDATE agendamentos SET status = 'realizado', atendimento_sessao_id = COALESCE(?,
              (SELECT id FROM atendimentos WHERE agendamento_id = ? ORDER BY id DESC LIMIT 1)) WHERE id = ?`,
          [novoAtendimentoId, agendamentoId, ag.id]
        );
      }
    } else {
      // 5. Verificar que o cliente não tem atendimento aberto hoje na mesma unidade
      const atendimentoAberto = await queryOne<AtendimentoExistente>(
        `SELECT id FROM atendimentos
         WHERE cliente_id = ? AND status NOT IN ('finalizado', 'encerrado')
         AND created_at >= ? AND created_at < ? AND unidade_id = ?`,
        [agendamento.cliente_id, hojeRange.start, hojeRange.endExclusive, unidadeId]
      );

      if (atendimentoAberto) {
        return NextResponse.json(
          {
            error: 'Cliente já possui atendimento aberto hoje',
            atendimento_existente_id: atendimentoAberto.id,
          },
          { status: 409 }
        );
      }

      const categoriaId = filaOrto ?? await resolverCategoriaAtendimentoAgenda(
        agendamentosProcedimento.map(ag => ag.procedimento_id!)
      );
      if (categoriaId === null) {
        return NextResponse.json({ error: 'Revise as categorias dos procedimentos: todas precisam estar ativas.' }, { status: 409 });
      }

      // Sessão: cria atendimento tipo sessão aguardando pagamento (fluxo original)
      const observacoes = agendamentosProcedimento.length > 1
        ? `Sessão com ${agendamentosProcedimento.length} procedimentos (agendamentos: ${agendamentosProcedimento.map(a => `#${a.id}`).join(', ')})`
        : `Sessão originada do agendamento #${agendamentoId}`;

      indiceNovoAtendimento = adicionar(
        `INSERT INTO atendimentos (cliente_id, status, tipo, agendamento_id, observacoes, unidade_id, categoria_id)
         VALUES (?, 'aguardando_pagamento', 'sessao', ?, ?, ?, ?)`,
        [agendamento.cliente_id, agendamentoId, observacoes, unidadeId, categoriaId]
      );

      // Criar itens para cada agendamento de procedimento
      for (const ag of agendamentosProcedimento) {
        const retorno = vinculos.get(ag.id);
        const procedimento = await queryOne<{ id: number; valor: number; nome: string }>(
          'SELECT id, valor, nome FROM procedimentos WHERE id = ?',
          [ag.procedimento_id]
        );

        if (!procedimento) {
          return NextResponse.json({ error: 'O agendamento precisa ter um procedimento válido para entrar em Aguardando Pagamento.' }, { status: 409 });
        }

        const etapaModeloId: number | null = ag.etapa_modelo_id ?? null;
        let etapaLabel: string | null = null;
        let etapasModelo: EtapaModelo[] = [];

        if (etapaModeloId) {
          etapasModelo = await query<EtapaModelo>(
            'SELECT id, nome, valor FROM procedimento_etapas_modelo WHERE procedimento_id = ? ORDER BY ordem ASC',
            [ag.procedimento_id]
          );
          const etapaModelo = etapasModelo.find((etapa) => etapa.id === etapaModeloId);
          if (etapaModelo) {
            etapaLabel = etapaModelo.nome;
          }
        }

        const tratamentoRetorno=retorno ? lerTratamento(retorno.roteiro) : null;
        if (tratamentoRetorno && filaOrto) tratamentoRetorno.filaOrto=true;
        if (tratamentoRetorno && montagemAnterior) tratamentoRetorno.montagemAnterior=true;
        const roteiro = gravarTratamento(retorno ? tratamentoRetorno
          : !etapaModeloId && (!ag.pago || !ag.atendimento_origem_id) ? await tratamentoDoCadastro(procedimento) : null);
        const itemValor = retorno ? 0 : obterValorEfetivoAgendamento({
          valor: ag.valor,
          valor_pago: ag.valor_pago,
          procedimento_valor: procedimento.valor,
          etapa_modelo_id: etapaModeloId,
          etapas_modelo: etapasModelo,
        });
        const valorPagoSalvo = retorno ? 0 : roundMoney(Math.max(0, Number(ag.valor_pago) || 0));
        const valorPagoTotal = valorPagoSalvo > 0
          ? valorPagoSalvo
          : ag.pago
            ? itemValor
            : 0;

        let criadoPorId = context.user.sub;
        if (ag.item_atendimento_origem_id) {
          const itemOrigem = await queryOne<ItemOrigem>(
            'SELECT criado_por_id FROM itens_atendimento WHERE id = ?',
            [ag.item_atendimento_origem_id]
          );
          if (itemOrigem) {
            criadoPorId = itemOrigem.criado_por_id;
          }
        }

        const dentesDoAgendamento = ag.procedimento_por_dente === 1
          ? dentesValidados.get(ag.id) ?? []
          : [];
        const quantidadeItens = dentesDoAgendamento.length || 1;
        const valorPagoPorItem = roundMoney(valorPagoTotal / quantidadeItens);
        const groupId = ag.procedimento_por_dente === 1 ? randomUUID() : null;

        for (const dente of dentesDoAgendamento.length > 0 ? dentesDoAgendamento : [null]) {
          const statusItem = valorPagoPorItem >= itemValor ? 'pago' : 'pendente';
          if (statusItem!=='pago' || (itemValor===0 && !retorno && !ag.pago)) quitado=false;
          adicionar(
            `INSERT INTO itens_atendimento
              (atendimento_id, procedimento_id, valor, valor_original, valor_final, desconto_valor, valor_pago, status, executor_id, criado_por_id, origem_agendamento_id, etapa_modelo_id, etapa_label, dentes, group_id, dente_unico, etapas_valores)
             VALUES ((SELECT id FROM atendimentos WHERE agendamento_id = ? ORDER BY id DESC LIMIT 1), ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              agendamentoId,
              ag.procedimento_id,
              itemValor,
              itemValor, // valor_original = snapshot do valor inicial
              itemValor,
              valorPagoPorItem,
              statusItem,
              ag.executor_id || null,
              criadoPorId,
              ag.id,
              etapaModeloId,
              roteiro.etapa_label ?? etapaLabel,
              retorno?.dentes ?? (dente ? JSON.stringify([dente]) : null),
              groupId,
              retorno?.dente_unico ?? dente?.dente ?? null,
              roteiro.etapas_valores,
            ]
          );
        }
        if (retorno) {
          adicionar(`UPDATE tratamento_retornos SET valido=(ativo=1 AND item_id IS NULL AND EXISTS (
            SELECT 1 FROM agendamentos WHERE id=? AND status IN ('agendado','pendente'))),
            item_id=last_insert_rowid() WHERE agendamento_id=?`, [ag.id,ag.id]);
        }

        adicionar(
          `UPDATE agendamentos SET status = 'realizado', atendimento_sessao_id = COALESCE(?,
              (SELECT id FROM atendimentos WHERE agendamento_id = ? ORDER BY id DESC LIMIT 1)) WHERE id = ?`,
          [novoAtendimentoId, agendamentoId, ag.id]
        );
      }

      // Marca agendamentos de avaliação no grupo como realizados também
      for (const ag of agendamentosHoje.filter(a => a.tipo === 'avaliacao' || !a.procedimento_id)) {
        adicionar(
          `UPDATE agendamentos SET status = 'realizado', atendimento_sessao_id = COALESCE(?,
              (SELECT id FROM atendimentos WHERE agendamento_id = ? ORDER BY id DESC LIMIT 1)) WHERE id = ?`,
          [novoAtendimentoId, agendamentoId, ag.id]
        );
      }
    }

    if(body.somente_quitados && (!quitado || agendamento.cliente_id!==body.cliente_id ||
        agendamentosHoje.some(ag=>ag.tipo!=='procedimento' || (!vinculos.has(ag.id) && !(Number(ag.valor)>0))))){
      return NextResponse.json({error:'Confira o paciente e a quitação dos procedimentos.'},{status:409});
    }
    // Antes do lote, a recepção pode escolher o documento sem criar uma visita incompleta.
    if (quitado) {
      await prepararVinculos();
      const jaLiberado=novoAtendimentoId && await queryOne(
        `SELECT id FROM atendimentos WHERE id=? AND unidade_id=? AND ${await termoOuDispensaSql()}`,[novoAtendimentoId,unidadeId]);
      const chave=termoPlano || body.termo;
      const catalogo = !novoAtendimentoId && agendamentosProcedimento.length
        ? await query<{id:number;nome:string}>('SELECT id,nome FROM procedimentos WHERE id IN (SELECT value FROM json_each(?))',
          [JSON.stringify(agendamentosProcedimento.map(a=>a.procedimento_id))]) : [];
      const avulsos = catalogo.length>0 && agendamentosProcedimento.every(a=>
        avulsoSemTermo(catalogo.find(p=>p.id===a.procedimento_id)?.nome || '',vinculos.get(a.id)?.roteiro));
      if (!jaLiberado && !montagemAnterior && !avulsos) {
        const documentos=await query<{chave:string;nome:string;created_at:string}>(`SELECT chave,nome,created_at
          FROM (${documentosSql}) WHERE cliente_id=? ORDER BY created_at DESC,chave`,[agendamento.cliente_id]);
        if (!chave || !documentos.some(d=>d.chave===chave)) return NextResponse.json({
          error:'Selecione o termo assinado deste atendimento.', documentos,
        },{status:428,headers:{'Cache-Control':'private, no-store'}});
        adicionar(`INSERT INTO termos_atendimento(atendimento_id,documento,usuario_id)
          SELECT a.id,d.chave,? FROM atendimentos a JOIN (${documentosSql}) d ON a.cliente_id=d.cliente_id
          WHERE a.id=(SELECT atendimento_sessao_id FROM agendamentos WHERE id=?) AND a.unidade_id=? AND d.chave=?
          ON CONFLICT(atendimento_id) DO UPDATE SET documento=excluded.documento,usuario_id=excluded.usuario_id,vinculado_em=CURRENT_TIMESTAMP`,
          [context.user.sub,agendamentoId,unidadeId,chave]);
      }
      const fora=await itemForaDaVisitaSql();
      adicionar(`UPDATE itens_atendimento SET status='pago'
        WHERE atendimento_id=(SELECT atendimento_sessao_id FROM agendamentos WHERE id=?)
        AND status='pendente' AND valor_pago>0 AND valor_pago+0.001>=coalesce(valor_final,valor)`,[agendamentoId]);
      adicionar(`UPDATE atendimentos SET status='em_execucao',liberado_por_id=?,liberado_em=CURRENT_TIMESTAMP
        WHERE id=(SELECT atendimento_sessao_id FROM agendamentos WHERE id=?) AND unidade_id=? AND cliente_id=?
        AND status='aguardando_pagamento' AND ${await termoOuDispensaSql()}
        AND EXISTS (SELECT 1 FROM itens_atendimento i WHERE i.atendimento_id=atendimentos.id AND i.status='pago' AND NOT ${fora})
        AND NOT EXISTS(SELECT 1 FROM itens_atendimento i WHERE i.atendimento_id=atendimentos.id AND NOT ${fora}
          AND i.status<>'concluido' AND (i.status<>'pago' OR i.valor_pago+0.001<coalesce(i.valor_final,i.valor)))`,
        [context.user.sub,agendamentoId,unidadeId,agendamento.cliente_id]);
    }
    const resultados = await batch(comandos);
    if (indiceNovoAtendimento !== null) {
      novoAtendimentoId = resultados[indiceNovoAtendimento].meta!.last_row_id;
    }

    // 6. Retornar o novo atendimento para redirecionamento
    const novoAtendimento = await queryOne<Record<string, unknown>>(
      `SELECT
        a.*,
        c.nome as cliente_nome,
        c.cpf as cliente_cpf,
        c.telefone as cliente_telefone
      FROM atendimentos a
      INNER JOIN clientes c ON a.cliente_id = c.id
      WHERE a.id = ?`,
      [novoAtendimentoId]
    );

    return NextResponse.json(
      { ...novoAtendimento, agendamentos_agrupados: agendamentosHoje.length },
      { status: 201 }
    );
  } catch (error) {
    console.error('Erro ao registrar chegada:', error);
    return NextResponse.json({ error: 'Erro ao registrar chegada' }, { status: 500 });
  }
});
