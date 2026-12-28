import { buscaCliente } from '@/lib/helpers/buscaCliente';
import { NextRequest, NextResponse } from 'next/server';
import { execute, query, queryOne } from '@/lib/db';
import { withUnitRole, UnitAuthenticatedContext } from '@/lib/auth/middleware';
import { getClinicDateKey, getClinicDayUtcRange, getClinicMonthUtcRange } from '@/lib/time';
import type { FollowupTarefaCompleta } from '@/lib/types';
import {
  getFollowupTaskDetail,
  isFollowupTipo,
  isValidResponsavelAtendente,
  normalizeDateTimeInput,
  normalizeRangeEnd,
  normalizeRangeStart,
  parseLocalDateTime,
} from './_helpers';

function buildSummary(items: FollowupTarefaCompleta[]) {
  const now = new Date();
  const todayKey = getClinicDateKey(now);
  const porResponsavel = new Map<number, {
    responsavel_usuario_id: number;
    responsavel_usuario_nome: string;
    abertas: number;
    criadas: number;
    atrasadas: number;
    vencem: number;
    concluidas: number;
    abertas_hoje: number;
    criadas_hoje: number;
    vencem_hoje: number;
    concluidas_hoje: number;
  }>();

  const summary = items.reduce(
    (acc, item) => {
      const createdAt = parseLocalDateTime(item.created_at);
      const createdToday = createdAt && getClinicDateKey(createdAt) === todayKey;
      const responsavel = porResponsavel.get(item.responsavel_usuario_id) ?? {
        responsavel_usuario_id: item.responsavel_usuario_id,
        responsavel_usuario_nome: item.responsavel_usuario_nome,
        abertas: 0,
        criadas: 0,
        atrasadas: 0,
        vencem: 0,
        concluidas: 0,
        abertas_hoje: 0,
        criadas_hoje: 0,
        vencem_hoje: 0,
        concluidas_hoje: 0,
      };

      acc.criadas += 1;
      responsavel.criadas += 1;

      if (createdToday) {
        acc.criadas_hoje += 1;
        responsavel.criadas_hoje += 1;
      }

      if (item.status === 'aberta') {
        acc.abertas += 1;
        responsavel.abertas += 1;

        if (createdToday) {
          acc.abertas_hoje += 1;
          responsavel.abertas_hoje += 1;
        }

        const vencimento = parseLocalDateTime(item.vencimento_em);
        if (vencimento) {
          if (vencimento.getTime() < now.getTime()) {
            acc.atrasadas += 1;
            responsavel.atrasadas += 1;
          } else {
            acc.vencem += 1;
            responsavel.vencem += 1;

            if (getClinicDateKey(vencimento) === todayKey) {
              acc.vencem_hoje += 1;
              responsavel.vencem_hoje += 1;
            }
          }
        }

        porResponsavel.set(item.responsavel_usuario_id, responsavel);
        return acc;
      }

      acc.concluidas += 1;
      responsavel.concluidas += 1;

      const concluidaEm = parseLocalDateTime(item.concluida_em);
      if (concluidaEm && getClinicDateKey(concluidaEm) === todayKey) {
        acc.concluidas_hoje += 1;
        responsavel.concluidas_hoje += 1;
      }

      porResponsavel.set(item.responsavel_usuario_id, responsavel);
      return acc;
    },
    {
      abertas: 0,
      criadas: 0,
      atrasadas: 0,
      vencem: 0,
      concluidas: 0,
      abertas_hoje: 0,
      criadas_hoje: 0,
      vencem_hoje: 0,
      concluidas_hoje: 0,
    }
  );

  return {
    ...summary,
    por_responsavel: Array.from(porResponsavel.values()).sort((a, b) => {
      const totalA = a.criadas + a.abertas + a.atrasadas + a.vencem + a.concluidas;
      const totalB = b.criadas + b.abertas + b.atrasadas + b.vencem + b.concluidas;
      if (totalB !== totalA) return totalB - totalA;
      return a.responsavel_usuario_nome.localeCompare(b.responsavel_usuario_nome);
    }),
  };
}

// GET /api/followup - Lista tarefas de followup da unidade atual
export const GET = withUnitRole(['admin', 'atendente'], async (
  request: NextRequest,
  context: UnitAuthenticatedContext
) => {
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const tipo = searchParams.get('tipo');
    const responsavelUsuarioId = searchParams.get('responsavel_usuario_id');
    const clienteId = searchParams.get('cliente_id');
    const busca = searchParams.get('busca');
    const vencimentoDe = normalizeRangeStart(searchParams.get('vencimento_de'));
    const vencimentoAte = normalizeRangeEnd(searchParams.get('vencimento_ate'));
    const mes = searchParams.get('mes');
    const dia = searchParams.get('dia');

    const conditions: string[] = ['f.unidade_id = ?', 'f.excluida_em IS NULL'];
    const params: Array<string | number> = [context.unidadeId];

    const statusList = (status || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (statusList.length > 0) {
      conditions.push(`f.status IN (${statusList.map(() => '?').join(', ')})`);
      params.push(...statusList);
    }

    if (tipo) {
      conditions.push('f.tipo = ?');
      params.push(tipo);
    }
    if (responsavelUsuarioId) {
      conditions.push('f.responsavel_usuario_id = ?');
      params.push(parseInt(responsavelUsuarioId));
    }
    if (clienteId) {
      conditions.push('f.cliente_id = ?');
      params.push(parseInt(clienteId));
    }
    if (busca?.trim()) {
      const filtro = buscaCliente(busca, false);
      conditions.push(`(${filtro.sql} OR f.titulo LIKE ? OR COALESCE(f.descricao, '') LIKE ?)`);
      params.push(...filtro.params, `%${busca}%`, `%${busca}%`);
    }
    if (vencimentoDe) {
      conditions.push('f.vencimento_em >= ?');
      params.push(vencimentoDe);
    }
    if (vencimentoAte) {
      conditions.push('f.vencimento_em <= ?');
      params.push(vencimentoAte);
    }
    if (mes) {
      const mesRange = getClinicMonthUtcRange(mes);
      conditions.push('f.vencimento_em >= ? AND f.vencimento_em < ?');
      params.push(mesRange.start, mesRange.endExclusive);
    }
    if (dia) {
      const diaRange = getClinicDayUtcRange(dia);
      conditions.push('f.vencimento_em >= ? AND f.vencimento_em < ?');
      params.push(diaRange.start, diaRange.endExclusive);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const items = await query<FollowupTarefaCompleta>(
      `SELECT
        f.*,
        c.nome AS cliente_nome,
        c.telefone AS cliente_telefone,
        ru.nome AS responsavel_usuario_nome,
        cu.nome AS criado_por_nome,
        uu.nome AS concluida_por_nome
      FROM followup_tarefas f
      JOIN clientes c ON c.id = f.cliente_id
      JOIN usuarios ru ON ru.id = f.responsavel_usuario_id
      JOIN usuarios cu ON cu.id = f.criado_por_id
      LEFT JOIN usuarios uu ON uu.id = f.concluida_por_id
      ${whereClause}
      ORDER BY
        CASE WHEN f.status = 'aberta' THEN 0 ELSE 1 END,
        f.vencimento_em ASC,
        f.concluida_em DESC,
        f.created_at ASC`,
      params
    );

    return NextResponse.json({
      items,
      summary: buildSummary(items),
    });
  } catch (error) {
    console.error('Erro ao listar followups:', error);
    return NextResponse.json({ error: 'Erro ao listar followups' }, { status: 500 });
  }
});

// POST /api/followup - Cria tarefa de followup
export const POST = withUnitRole(['admin', 'atendente'], async (
  request: NextRequest,
  context: UnitAuthenticatedContext
) => {
  try {
    const body = await request.json();
    const {
      cliente_id,
      responsavel_usuario_id,
      tipo,
      titulo,
      descricao,
      vencimento_em,
    } = body;

    if (!cliente_id) {
      return NextResponse.json({ error: 'cliente_id é obrigatório' }, { status: 400 });
    }
    if (!responsavel_usuario_id) {
      return NextResponse.json({ error: 'responsavel_usuario_id é obrigatório' }, { status: 400 });
    }
    if (!isFollowupTipo(tipo)) {
      return NextResponse.json({ error: 'tipo inválido' }, { status: 400 });
    }
    if (typeof titulo !== 'string' || !titulo.trim()) {
      return NextResponse.json({ error: 'titulo é obrigatório' }, { status: 400 });
    }

    const vencimentoNormalizado = normalizeDateTimeInput(vencimento_em);
    if (!vencimentoNormalizado) {
      return NextResponse.json({ error: 'vencimento_em é obrigatório e deve ser válido' }, { status: 400 });
    }

    const cliente = await queryOne<{ id: number }>('SELECT id FROM clientes WHERE id = ?', [cliente_id]);
    if (!cliente) {
      return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });
    }

    const responsavelValido = await isValidResponsavelAtendente(
      parseInt(String(responsavel_usuario_id)),
      context.unidadeId
    );
    if (!responsavelValido) {
      return NextResponse.json(
        { error: 'Responsável deve ser um atendente ativo da unidade atual' },
        { status: 400 }
      );
    }

    const result = await execute(
      `INSERT INTO followup_tarefas
        (cliente_id, unidade_id, responsavel_usuario_id, criado_por_id, tipo, titulo, descricao, status, vencimento_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'aberta', ?)`,
      [
        parseInt(String(cliente_id)),
        context.unidadeId,
        parseInt(String(responsavel_usuario_id)),
        context.user.sub,
        tipo,
        titulo.trim(),
        typeof descricao === 'string' && descricao.trim() ? descricao.trim() : null,
        vencimentoNormalizado,
      ]
    );

    const created = await getFollowupTaskDetail(result.lastInsertRowid, context.unidadeId);
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    console.error('Erro ao criar followup:', error);
    return NextResponse.json({ error: 'Erro ao criar followup' }, { status: 500 });
  }
});
