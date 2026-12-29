import { quitacaoSql, statusClinicoSql } from '@/lib/helpers/quitacaoDinheiro';
import { categoriaDaSessaoSql } from '@/lib/helpers/planosAntigos';
import { identificarAnteriores } from '@/lib/helpers/execucaoAnterior';
import { POSSUI_AGENDAMENTO_VENCIDO_SQL } from '@/lib/helpers/pendenciasExecucao';
import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { withUnit, UnitAuthenticatedContext, getUserRoles } from '@/lib/auth/middleware';
import { Categoria } from '@/lib/types';
import { isRestrictedDentistPatientView } from '@/lib/auth/patientPrivacy';

interface ProcedimentoExecucao {
  possui_agendamento_vencido?: number;
  id: number;
  atendimento_id: number;
  procedimento_id: number;
  procedimento_nome: string;
  etapa_label: string | null;
  tem_etapas: number;
  executor_id: number | null;
  executor_nome: string | null;
  cliente_id: number;
  cliente_nome: string;
  status: string;
  valor: number;
  valor_final: number | null;
  valor_pago: number;
  adicionado_em_execucao: number;
  created_at: string;
  concluido_at: string | null;
  dente_unico: string | null;
}

// GET /api/fila/[slug]?executor_id=X - Lista procedimentos da fila (filtrados por categoria)
export const GET = withUnit(async (
  request: NextRequest,
  context: UnitAuthenticatedContext
) => {
  try {
    const { slug } = (await context.params) as { slug: string };
    const { searchParams } = new URL(request.url);
    const executorId = searchParams.get('executor_id');

    if (!executorId) {
      return NextResponse.json({ error: 'executor_id é obrigatório' }, { status: 400 });
    }

    if (isRestrictedDentistPatientView(context.user) && parseInt(executorId, 10) !== context.user.sub) {
      return NextResponse.json({ error: 'Acesso não autorizado para este perfil' }, { status: 403 });
    }

    const categoria = await queryOne<Categoria>(
      'SELECT * FROM categorias WHERE slug = ? AND ativo = 1',
      [slug]
    );
    if (!categoria) {
      return NextResponse.json({ error: 'Categoria não encontrada' }, { status: 404 });
    }

    // Só quem tem role amarrada à categoria pode ver a fila
    const userRoles = getUserRoles(context.user);
    const catRoles = await query<{ role: string }>(
      'SELECT role FROM categoria_roles WHERE categoria_id = ?',
      [categoria.id]
    );
    const allowed = catRoles.some(cr => userRoles.includes(cr.role));
    if (!allowed) {
      return NextResponse.json({ error: 'Sem acesso a esta fila' }, { status: 403 });
    }

    const programado = await quitacaoSql();
    const procedimentos = await query<ProcedimentoExecucao>(
      `SELECT
        i.id,
        ${POSSUI_AGENDAMENTO_VENCIDO_SQL} as possui_agendamento_vencido,
        i.atendimento_id,
        i.procedimento_id,
        p.nome as procedimento_nome,
        i.etapa_label,
        CASE WHEN COALESCE(i.etapas_valores,'') LIKE '{"tratamento":%' THEN 0 ELSE p.tem_etapas END AS tem_etapas,
        i.executor_id,
        e.nome as executor_nome,
        c.id as cliente_id,
        c.nome as cliente_nome,
        ${statusClinicoSql(programado)} AS status,
        COALESCE(i.valor_final, i.valor) as valor,
        i.valor_final,
        i.valor_pago,
        i.adicionado_em_execucao,
        i.created_at,
        i.concluido_at,
        json_extract(i.dentes, '$[0].dente') as dente_unico
      FROM itens_atendimento i
      INNER JOIN atendimentos a ON i.atendimento_id = a.id
      INNER JOIN clientes c ON a.cliente_id = c.id
      INNER JOIN procedimentos p ON i.procedimento_id = p.id
      LEFT JOIN usuarios e ON i.executor_id = e.id
      WHERE a.status = 'em_execucao'
        AND a.unidade_id = ?
        AND ${categoriaDaSessaoSql} = ?
        AND (i.status IN ('pago', 'executando') OR (i.status='pendente' AND ${programado}))
        AND (i.executor_id = ? OR i.executor_id IS NULL)
        AND (NOT EXISTS (
          SELECT 1
          FROM agendamentos ag
          WHERE ag.item_atendimento_origem_id = i.id
            AND ag.unidade_id = a.unidade_id
            AND ag.status IN ('pendente', 'agendado')
        ) OR ${POSSUI_AGENDAMENTO_VENCIDO_SQL})
      ORDER BY
        CASE WHEN i.executor_id = ? THEN 0 ELSE 1 END,
        i.created_at DESC`,
      [context.unidadeId, categoria.id, parseInt(executorId), parseInt(executorId)]
    );

    await identificarAnteriores(procedimentos);
    const pendenciasAgendamento = procedimentos.filter(p => Number(p.possui_agendamento_vencido) === 1);
    const meusProcedimentos = procedimentos.filter(p => Number(p.possui_agendamento_vencido) !== 1 && p.executor_id === parseInt(executorId));
    const disponiveis = procedimentos.filter(p => Number(p.possui_agendamento_vencido) !== 1 && p.executor_id === null);

    return NextResponse.json({
      categoria: {
        id: categoria.id,
        nome: categoria.nome,
        slug: categoria.slug,
        cor: categoria.cor,
        icone: categoria.icone,
      },
      pendenciasAgendamento,
      meusProcedimentos,
      disponiveis,
    });
  } catch (error) {
    console.error('Erro ao buscar fila:', error);
    return NextResponse.json({ error: 'Erro ao buscar fila' }, { status: 500 });
  }
});
