import { quitacaoSql } from '@/lib/helpers/quitacaoDinheiro';
import { garantirProntuarioEvolucoesSchema } from '@/lib/helpers/garantirProntuarioEvolucoesSchema';
import { comissoesElegiveis } from '@/lib/helpers/comissaoProntuario';
import { NextRequest, NextResponse } from 'next/server';
import { batch } from '@/lib/db';
import { withUnit, UnitAuthenticatedContext } from '@/lib/auth/middleware';
import { getClinicDayUtcRange, getClinicMonthUtcRange } from '@/lib/time';

interface DashboardStats {
  totalClientes: number;
  atendimentosHoje: number;
  aguardandoPagamento: number;
  finalizadosHoje: number;
  emExecucao: number;
  emAvaliacao: number;
  minhasComissoes: number;
  meusProcedimentos: number;
  procedimentosDisponiveis: number;
  meusAtendimentosAvaliacao: number;
  atendimentosDisponiveisAvaliacao: number;
}

// GET /api/dashboard?usuario_id=X&role=Y - Dados do dashboard por role (filtrado por unidade)
export const GET = withUnit(async (request: NextRequest, context: UnitAuthenticatedContext) => {
  try {
    const { searchParams } = new URL(request.url);
    const usuarioId = searchParams.get('usuario_id');
    const role = searchParams.get('role');
    const uid = context.unidadeId;
    const hojeRange = getClinicDayUtcRange();
    const mesAtualRange = getClinicMonthUtcRange();
    const comissaoCreatedAtExpr = 'co.competencia';

    // Stats gerais (clientes são compartilhados, sem filtro de unidade)
    const stats: DashboardStats = {
      totalClientes: 0, atendimentosHoje: 0, aguardandoPagamento: 0, finalizadosHoje: 0,
      emExecucao: 0, emAvaliacao: 0, minhasComissoes: 0, meusProcedimentos: 0,
      procedimentosDisponiveis: 0, meusAtendimentosAvaliacao: 0, atendimentosDisponiveisAvaliacao: 0,
    };
    const consultas: { campo: keyof DashboardStats; sql: string; params?: unknown[] }[] = [];
    function incluir(campo: keyof DashboardStats, sql: string, params?: unknown[]) {
      consultas.push({ campo, sql, params });
    }
    incluir('totalClientes',
      'SELECT COUNT(*) as count FROM clientes'
    );

    incluir('atendimentosHoje',
      `SELECT COUNT(*) as count FROM atendimentos
       WHERE created_at >= ? AND created_at < ? AND unidade_id = ?`,
      [hojeRange.start, hojeRange.endExclusive, uid]
    );

    incluir('aguardandoPagamento',
      `SELECT COUNT(*) as count FROM atendimentos
       WHERE status = 'aguardando_pagamento' AND unidade_id = ?`,
      [uid]
    );

    incluir('finalizadosHoje',
      `SELECT COUNT(*) as count FROM atendimentos
       WHERE status = 'finalizado'
         AND unidade_id = ?
         AND COALESCE(motivo_saida, '') != 'continuacao'
         AND finalizado_at >= ?
         AND finalizado_at < ?`,
      [uid, hojeRange.start, hojeRange.endExclusive]
    );

    incluir('emExecucao',
      `SELECT COUNT(*) as count FROM atendimentos
       WHERE status = 'em_execucao' AND unidade_id = ?`,
      [uid]
    );

    incluir('emAvaliacao',
      `SELECT COUNT(*) as count FROM atendimentos
       WHERE status = 'avaliacao' AND unidade_id = ?`,
      [uid]
    );

    // Stats específicas por role
    if (usuarioId) {
      await garantirProntuarioEvolucoesSchema();
      // Comissões do usuário (filtrado por unidade via atendimento)
      incluir('minhasComissoes',
        `SELECT COALESCE(SUM(co.valor_comissao), 0) as total FROM ${comissoesElegiveis} co
         INNER JOIN atendimentos a ON co.atendimento_id = a.id
         WHERE co.usuario_id = ? AND a.unidade_id = ?
         AND ${comissaoCreatedAtExpr} >= ? AND ${comissaoCreatedAtExpr} < ?`,
        [parseInt(usuarioId), uid, mesAtualRange.start, mesAtualRange.endExclusive]
      );

      // Para Executor: procedimentos
      if (role === 'executor' || role === 'admin') {
        const programado = await quitacaoSql();
        incluir('meusProcedimentos',
          `SELECT COUNT(*) as count FROM itens_atendimento i
           INNER JOIN atendimentos a ON i.atendimento_id = a.id
           WHERE a.status = 'em_execucao' AND a.unidade_id = ?
           AND (i.status IN ('pago', 'executando') OR (i.status='pendente' AND ${programado}))
           AND i.executor_id = ?`,
          [uid, parseInt(usuarioId)]
        );

        incluir('procedimentosDisponiveis',
          `SELECT COUNT(*) as count FROM itens_atendimento i
           INNER JOIN atendimentos a ON i.atendimento_id = a.id
           WHERE a.status = 'em_execucao' AND a.unidade_id = ?
           AND (i.status IN ('pago', 'executando') OR (i.status='pendente' AND ${programado}))
           AND i.executor_id IS NULL`,
          [uid]
        );
      }

      // Para Avaliador: atendimentos
      if (role === 'avaliador' || role === 'admin') {
        incluir('meusAtendimentosAvaliacao',
          `SELECT COUNT(*) as count FROM atendimentos
           WHERE status = 'avaliacao' AND unidade_id = ? AND avaliador_id = ?`,
          [uid, parseInt(usuarioId)]
        );

        incluir('atendimentosDisponiveisAvaliacao',
          `SELECT COUNT(*) as count FROM atendimentos
           WHERE status = 'avaliacao' AND unidade_id = ? AND avaliador_id IS NULL`,
          [uid]
        );
      }
    }

    // Uma única ida ao D1, preservando os filtros de cada indicador.
    const resultados = await batch(consultas);
    consultas.forEach(({ campo }, i) => {
      const row = resultados[i].results[0] as { count?: number; total?: number } | undefined;
      stats[campo] = row?.count ?? row?.total ?? 0;
    });

    return NextResponse.json(stats);
  } catch (error) {
    console.error('Erro ao buscar dados do dashboard:', error);
    return NextResponse.json(
      { error: 'Erro ao buscar dados do dashboard' },
      { status: 500 }
    );
  }
});
