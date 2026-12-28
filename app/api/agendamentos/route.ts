import { buscaCliente } from '@/lib/helpers/buscaCliente';
import { identificarRetornos } from '@/lib/helpers/retornosTratamento';
import { NextRequest, NextResponse } from 'next/server';
import { duration } from '@/modules/google-calendar/server/mapping';
import { query, queryOne, execute } from '@/lib/db';
import { withUnit, UnitAuthenticatedContext } from '@/lib/auth/middleware';
import { AgendamentoCompleto } from '@/lib/types';
import { validarUsuarioPorRoles } from '@/app/api/atendimentos/_helpers';
import { buscarEtapasComValor, roundMoney, somarAlocacoesAtivasDaEtapa } from '@/lib/helpers/pagamentoFlow';
import { isDateTimeLocalValueInPast } from '@/lib/utils/formatters';
import { clinicDateTimeInputToUtcIso, clinicDateTimeInputToUtcIsoEndOfDay } from '@/lib/time';
import {
  isRestrictedDentistPatientView,
  redactPatientContactFields,
  redactPatientContactFieldsList,
} from '@/lib/auth/patientPrivacy';

interface CriarAgendamentoBody {
  duracao_minutos?: number | null;
  cliente_id?: number;
  atendimento_origem_id?: number | null;
  procedimento_id?: number | null;
  item_atendimento_origem_id?: number | null;
  etapa_modelo_id?: number | null;
  executor_id?: number | null;
  data_agendada?: string | null;
  observacoes?: string | null;
  reagendado_de_id?: number | null;
  pago?: boolean | number | null;
  tipo?: 'avaliacao' | 'procedimento' | string;
}

interface ItemOrigemVinculado {
  id: number;
  atendimento_id: number;
  cliente_id: number;
  procedimento_id: number;
  status: string;
  valor: number;
  valor_final: number | null;
  valor_pago: number;
  etapas_valores: string | null;
}

const ROLES_DENTISTA_AGENDA = ['avaliador', 'executor', 'ortodontista'];

// Mapeamento seguro de campos para ORDER BY
const SORT_FIELDS: Record<string, string> = {
  cliente_nome:        'c.nome',
  procedimento_nome:   'p.nome',
  data_agendada:       'a.data_agendada',
  dias_desde_criacao:  'a.created_at',
  status:              'a.status',
};

// GET /api/agendamentos - Lista agendamentos para a tela de Agenda
export const GET = withUnit(async (request: NextRequest, context: UnitAuthenticatedContext) => {
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || 'pendente,agendado,faltou';
    const clienteId = searchParams.get('cliente_id');
    const busca = searchParams.get('busca');
    const dataInicio = searchParams.get('data_inicio');
    const dataFim = searchParams.get('data_fim');
    const semData = searchParams.get('sem_data');
    const atendimentoOrigemId = searchParams.get('atendimento_origem_id');
    const executorId = searchParams.get('executor_id');

    // Paginação
    const page  = Math.max(1, parseInt(searchParams.get('page')  || '1'));
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '25')));
    const paginated = searchParams.has('page');

    // Ordenação
    const orderByRaw = searchParams.get('order_by') || 'data_agendada';
    const orderDir   = searchParams.get('order_dir') === 'desc' ? 'DESC' : 'ASC';
    const orderCol   = SORT_FIELDS[orderByRaw] ?? 'a.data_agendada';
    const nullsLast  = orderCol === 'a.data_agendada' ? ' NULLS LAST' : '';

    const conditions: string[] = ['a.unidade_id = ?'];
    const params: unknown[] = [context.unidadeId];

    // Filtro por status (lista separada por vírgula)
    const statusList = status.split(',').map(s => s.trim()).filter(Boolean);
    if (statusList.length > 0) {
      const placeholders = statusList.map(() => '?').join(', ');
      conditions.push(`a.status IN (${placeholders})`);
      params.push(...statusList);
    }

    if (clienteId) {
      conditions.push('a.cliente_id = ?');
      params.push(parseInt(clienteId));
    }

    if (atendimentoOrigemId) {
      conditions.push('a.atendimento_origem_id = ?');
      params.push(parseInt(atendimentoOrigemId));
    }

    const restrictedDentistView = isRestrictedDentistPatientView(context.user);
    if (restrictedDentistView) {
      conditions.push('a.executor_id = ?');
      params.push(context.user.sub);
    } else if (executorId) {
      conditions.push('a.executor_id = ?');
      params.push(parseInt(executorId));
    }

    if (busca?.trim()) {
      const filtro = buscaCliente(busca, restrictedDentistView);
      conditions.push(`(${filtro.sql})`);
      params.push(...filtro.params);
    }

    if (semData === 'true') {
      conditions.push('a.data_agendada IS NULL');
    } else {
      if (dataInicio) {
        const dataInicioUtc = clinicDateTimeInputToUtcIso(dataInicio);
        conditions.push('a.data_agendada >= ?');
        params.push(dataInicioUtc ?? dataInicio);
      }
      if (dataFim) {
        const dataFimUtc = clinicDateTimeInputToUtcIsoEndOfDay(dataFim);
        conditions.push('a.data_agendada <= ?');
        params.push(dataFimUtc ?? dataFim);
      }
    }

    const whereClause = 'WHERE ' + conditions.join(' AND ');
    const orderClause = `ORDER BY ${orderCol} ${orderDir}${nullsLast}, a.created_at ASC`;

    const baseSql = `
      FROM agendamentos a
      JOIN clientes c ON c.id = a.cliente_id
      LEFT JOIN procedimentos p ON p.id = a.procedimento_id
      LEFT JOIN procedimento_etapas_modelo em ON em.id = a.etapa_modelo_id
      LEFT JOIN usuarios u ON u.id = a.executor_id
      LEFT JOIN itens_atendimento item_origem ON item_origem.id = a.item_atendimento_origem_id
      LEFT JOIN atendimentos at_sessao ON at_sessao.id = a.atendimento_sessao_id
      ${whereClause}
    `;

    const selectSql = `
      SELECT
        a.*,
        c.nome AS cliente_nome, c.telefone AS cliente_telefone,
        COALESCE(p.nome, 'Avaliação') AS procedimento_nome,
        em.nome AS etapa_modelo_nome,
        u.nome AS executor_nome,
        COALESCE(p.por_dente, 0) AS procedimento_por_dente,
        COALESCE(p.tem_face, 0) AS procedimento_tem_face,
        item_origem.dentes AS item_origem_dentes,
        item_origem.dente_unico AS item_origem_dente_unico,
        CAST((julianday('now') - julianday(a.created_at)) AS INTEGER) AS dias_desde_criacao,
        at_sessao.status AS atendimento_status,
        at_sessao.id AS atendimento_id
      ${baseSql}
      ${orderClause}
    `;

    if (!paginated) {
      // Retrocompatibilidade: sem ?page → retorna array simples
      const agendamentos = await query<AgendamentoCompleto>(selectSql, params);
      return NextResponse.json(redactPatientContactFieldsList(await identificarRetornos(agendamentos), context.user));
    }

    // Com paginação: retorna { items, total, page, pages }
    const countResult = await query<{ total: number }>(`SELECT COUNT(*) AS total ${baseSql}`, params);
    const total = countResult[0]?.total ?? 0;
    const pages = Math.ceil(total / limit);
    const offset = (page - 1) * limit;

    const items = await query<AgendamentoCompleto>(
      `${selectSql} LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return NextResponse.json({
      items: redactPatientContactFieldsList(await identificarRetornos(items), context.user),
      total,
      page,
      pages,
    });
  } catch (error) {
    console.error('Erro ao buscar agendamentos:', error);
    return NextResponse.json({ error: 'Erro ao buscar agendamentos' }, { status: 500 });
  }
});

// POST /api/agendamentos - Cria agendamento
export const POST = withUnit(async (request: NextRequest, context: UnitAuthenticatedContext) => {
  try {
    if (isRestrictedDentistPatientView(context.user)) {
      return NextResponse.json(
        { error: 'Seu perfil pode apenas visualizar a própria agenda' },
        { status: 403 }
      );
    }

    const body = await request.json() as CriarAgendamentoBody;
    if (body.duracao_minutos != null && !duration(body.duracao_minutos)) {
      return NextResponse.json({ error: 'Duração deve ser um inteiro entre 5 e 480 minutos' }, { status: 400 });
    }
    const {
      cliente_id,
      item_atendimento_origem_id,
      etapa_modelo_id,
      data_agendada,
      observacoes,
      reagendado_de_id,
      pago,
      tipo,
    } = body;
    let {
      atendimento_origem_id,
      procedimento_id,
    } = body;
    const {
      executor_id,
    } = body;
    const dataAgendadaUtc = clinicDateTimeInputToUtcIso(data_agendada);
    let valorAgendamento: number | null = null;
    let valorPagoAgendamento = 0;

    const isAvaliacao = tipo === 'avaliacao';

    if (!cliente_id) {
      return NextResponse.json({ error: 'cliente_id é obrigatório' }, { status: 400 });
    }

    // Não permite agendar no passado
    if (data_agendada) {
      if (!dataAgendadaUtc) {
        return NextResponse.json({ error: 'data_agendada inválida' }, { status: 400 });
      }
      if (isDateTimeLocalValueInPast(data_agendada)) {
        return NextResponse.json({ error: 'Não é possível agendar para uma data no passado' }, { status: 400 });
      }
    }

    // Verifica cliente
    const cliente = await queryOne<{ id: number }>('SELECT id FROM clientes WHERE id = ?', [cliente_id]);
    if (!cliente) {
      return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });
    }

    if (isAvaliacao && item_atendimento_origem_id) {
      return NextResponse.json(
        { error: 'Agendamento de avaliação não pode ser vinculado a um procedimento pendente' },
        { status: 400 }
      );
    }

    if (item_atendimento_origem_id) {
      const itemOrigem = await queryOne<ItemOrigemVinculado>(
        `SELECT
           i.id,
           i.atendimento_id,
           a.cliente_id,
           i.procedimento_id,
           i.status,
           i.valor,
           i.valor_final,
           i.valor_pago,
           i.etapas_valores
         FROM itens_atendimento i
         INNER JOIN atendimentos a ON a.id = i.atendimento_id
         WHERE i.id = ? AND a.unidade_id = ?`,
        [item_atendimento_origem_id, context.unidadeId]
      );

      if (!itemOrigem) {
        return NextResponse.json({ error: 'Procedimento de origem não encontrado' }, { status: 404 });
      }

      if (itemOrigem.cliente_id !== cliente_id) {
        return NextResponse.json(
          { error: 'O procedimento pendente não pertence ao cliente selecionado' },
          { status: 400 }
        );
      }

      if (itemOrigem.status === 'concluido') {
        return NextResponse.json(
          { error: 'Não é possível agendar um procedimento que já foi concluído' },
          { status: 400 }
        );
      }

      if (atendimento_origem_id && atendimento_origem_id !== itemOrigem.atendimento_id) {
        return NextResponse.json(
          { error: 'O atendimento de origem informado não corresponde ao procedimento selecionado' },
          { status: 400 }
        );
      }

      if (procedimento_id && procedimento_id !== itemOrigem.procedimento_id) {
        return NextResponse.json(
          { error: 'O procedimento informado não corresponde ao procedimento pendente selecionado' },
          { status: 400 }
        );
      }

      if (etapa_modelo_id != null) {
        const etapas = await buscarEtapasComValor({
          procedimento_id: itemOrigem.procedimento_id,
          etapas_valores: itemOrigem.etapas_valores,
          valor: itemOrigem.valor,
          valor_final: itemOrigem.valor_final,
        });
        const etapaSelecionada = etapas.find((etapa) => etapa.id === etapa_modelo_id);

        if (!etapaSelecionada) {
          return NextResponse.json(
            { error: 'A etapa selecionada não pertence ao procedimento pendente informado' },
            { status: 400 }
          );
        }

        valorAgendamento = roundMoney(etapaSelecionada.valor ?? 0);
        valorPagoAgendamento = await somarAlocacoesAtivasDaEtapa(itemOrigem.id, etapa_modelo_id);
      } else {
        valorAgendamento = roundMoney(itemOrigem.valor_final ?? itemOrigem.valor);
        valorPagoAgendamento = roundMoney(itemOrigem.valor_pago);
      }

      const agendamentoAtivo = await queryOne<{ id: number }>(
        `SELECT id
         FROM agendamentos
         WHERE item_atendimento_origem_id = ?
           AND COALESCE(etapa_modelo_id, 0) = COALESCE(?, 0)
           AND unidade_id = ?
           AND status IN ('pendente', 'agendado')`,
        [item_atendimento_origem_id, etapa_modelo_id ?? null, context.unidadeId]
      );

      if (agendamentoAtivo) {
        return NextResponse.json(
          { error: 'Já existe um agendamento ativo para este procedimento pendente' },
          { status: 409 }
        );
      }

      atendimento_origem_id = itemOrigem.atendimento_id;
      procedimento_id = itemOrigem.procedimento_id;
    }

    if (!isAvaliacao && !procedimento_id) {
      return NextResponse.json({ error: 'procedimento_id é obrigatório para agendamento de procedimento' }, { status: 400 });
    }

    // Verifica procedimento (se não for avaliação)
    if (!isAvaliacao) {
      const procedimento = await queryOne<{ id: number }>(
        'SELECT id FROM procedimentos WHERE id = ? AND ativo = 1',
        [procedimento_id]
      );
      if (!procedimento) {
        return NextResponse.json({ error: 'Procedimento não encontrado' }, { status: 404 });
      }
    }

    // Verifica dentista responsável se fornecido
    if (executor_id) {
      const executorValido = await validarUsuarioPorRoles(executor_id, ROLES_DENTISTA_AGENDA, null);
      if (executorValido === 'not_found') {
        return NextResponse.json({ error: 'Executor não encontrado' }, { status: 404 });
      }
      if (executorValido !== 'ok') {
        return NextResponse.json({ error: 'Usuário selecionado não possui role de dentista' }, { status: 400 });
      }
    }

    const statusInicial = dataAgendadaUtc ? 'agendado' : 'pendente';

    const tipoAgendamento = isAvaliacao ? 'avaliacao' : 'procedimento';
    const pagoCalculado = valorAgendamento != null
      ? valorAgendamento > 0 && valorPagoAgendamento >= valorAgendamento
      : Boolean(pago);

    const result = await execute(
      `INSERT INTO agendamentos
        (cliente_id, atendimento_origem_id, procedimento_id, item_atendimento_origem_id, executor_id, tipo, data_agendada, status, observacoes, reagendado_de_id, etapa_modelo_id, pago, valor, valor_pago, unidade_id, duracao_minutos)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cliente_id,
        atendimento_origem_id || null,
        procedimento_id || null,
        item_atendimento_origem_id || null,
        executor_id || null,
        tipoAgendamento,
        dataAgendadaUtc,
        statusInicial,
        observacoes || null,
        reagendado_de_id || null,
        etapa_modelo_id ?? null,
        pagoCalculado ? 1 : 0,
        valorAgendamento,
        valorPagoAgendamento,
        context.unidadeId,
        body.duracao_minutos ?? null,
      ]
    );

    const agendamento = await queryOne<AgendamentoCompleto>(
      `SELECT
        a.*,
        c.nome AS cliente_nome, c.telefone AS cliente_telefone,
        p.nome AS procedimento_nome,
        u.nome AS executor_nome,
        0 AS dias_desde_criacao
      FROM agendamentos a
      JOIN clientes c ON c.id = a.cliente_id
      LEFT JOIN procedimentos p ON p.id = a.procedimento_id
      LEFT JOIN usuarios u ON u.id = a.executor_id
      WHERE a.id = ?`,
      [result.lastInsertRowid]
    );

    return NextResponse.json(
      agendamento ? redactPatientContactFields(agendamento, context.user) : agendamento,
      { status: 201 }
    );
  } catch (error) {
    console.error('Erro ao criar agendamento:', error);
    return NextResponse.json({ error: 'Erro ao criar agendamento' }, { status: 500 });
  }
});
