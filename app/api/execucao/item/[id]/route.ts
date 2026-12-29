import { quitacaoSql, statusClinicoSql } from '@/lib/helpers/quitacaoDinheiro';
import { categoriaDaSessaoSql } from '@/lib/helpers/planosAntigos';
import { temTermoOuDispensa } from '@/lib/helpers/termoExecucao';
import { identificarAnteriores } from '@/lib/helpers/execucaoAnterior';
import { POSSUI_AGENDAMENTO_VENCIDO_SQL } from '@/lib/helpers/pendenciasExecucao';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { withUnit, UnitAuthenticatedContext, getUserRoles } from '@/lib/auth/middleware';
import { isRestrictedDentistPatientView } from '@/lib/auth/patientPrivacy';
import { garantirProntuarioEvolucoesSchema } from '@/lib/helpers/garantirProntuarioEvolucoesSchema';

interface ItemAtendimento {
  id: number;
  atendimento_id: number;
  procedimento_id: number;
  procedimento_nome: string;
  executor_id: number | null;
  executor_nome: string | null;
  criado_por_id: number | null;
  criado_por_nome: string | null;
  cliente_nome: string;
  cliente_id: number;
  categoria_id: number | null;
  valor: number;
  valor_final: number | null;
  valor_pago: number;
  adicionado_em_execucao: number;
  status: string;
  created_at: string;
  concluido_at: string | null;
  etapa_modelo_id: number | null;
  etapa_label: string | null;
  tem_etapas: number;
  possui_agendamento_ativo: number;
}

interface ItemElegivelEvolucao {
  id: number;
  atendimento_id: number;
  procedimento_nome: string;
  etapa_label: string | null;
  status: string;
  concluido_at: string | null;
  possui_agendamento_ativo: number;
}

// GET /api/execucao/item/[id] - Busca um item de atendimento específico pelo ID
export const GET = withUnit(async (request: NextRequest, context: UnitAuthenticatedContext) => {
  try {
    const params = await context.params!;
    const id = params.id as string;
    await garantirProntuarioEvolucoesSchema();

    const programado = await quitacaoSql();
    const itens = await query<ItemAtendimento>(
      `SELECT
        i.id,
        i.atendimento_id,
        a.status as atendimento_status,
        i.procedimento_id,
        p.nome as procedimento_nome,
        p.por_dente,
        i.executor_id,
        e.nome as executor_nome,
        CASE WHEN e.ativo = 1 AND (e.role IN ('executor', 'ortodontista') OR EXISTS (
          SELECT 1 FROM usuario_roles ur WHERE ur.usuario_id = e.id AND ur.role IN ('executor', 'ortodontista')
        )) THEN 1 ELSE 0 END as executor_habilitado,
        i.criado_por_id,
        cp.nome as criado_por_nome,
        c.nome as cliente_nome,
        c.id as cliente_id,
        ${categoriaDaSessaoSql} as categoria_id,
        COALESCE(i.valor_final, i.valor) as valor,
        i.valor_final,
        i.valor_pago,
        i.adicionado_em_execucao,
        i.dentes,
        i.quantidade,
        ${statusClinicoSql(programado)} AS status,
        i.created_at,
        i.concluido_at,
        i.etapa_modelo_id,
        i.etapa_label, i.etapas_valores,
        CASE WHEN COALESCE(i.etapas_valores,'') LIKE '{"tratamento":%' THEN 0 ELSE p.tem_etapas END AS tem_etapas,
        ${POSSUI_AGENDAMENTO_VENCIDO_SQL} as possui_agendamento_vencido,
        CASE WHEN EXISTS (
          SELECT 1
          FROM agendamentos ag
          WHERE ag.item_atendimento_origem_id = i.id
            AND ag.unidade_id = a.unidade_id
            AND ag.status IN ('pendente', 'agendado')
        ) THEN 1 ELSE 0 END as possui_agendamento_ativo
      FROM itens_atendimento i
      INNER JOIN atendimentos a ON i.atendimento_id = a.id
      INNER JOIN clientes c ON a.cliente_id = c.id
      INNER JOIN procedimentos p ON i.procedimento_id = p.id
      LEFT JOIN usuarios e ON i.executor_id = e.id
      LEFT JOIN usuarios cp ON i.criado_por_id = cp.id
      WHERE i.id = ? AND a.unidade_id = ?`,
      [parseInt(id), context.unidadeId]
    );

    if (itens.length === 0) {
      return NextResponse.json({ error: 'Item não encontrado' }, { status: 404 });
    }

    const item = itens[0];

    if (isRestrictedDentistPatientView(context.user) && item.executor_id !== context.user.sub) {
      if (item.executor_id !== null) {
        return NextResponse.json({ error: 'Acesso não autorizado para este perfil' }, { status: 403 });
      }

      const userRoles = getUserRoles(context.user);
      if (item.categoria_id) {
        const catRoles = await query<{ role: string }>(
          'SELECT role FROM categoria_roles WHERE categoria_id = ?',
          [item.categoria_id]
        );
        const allowed = catRoles.some((row) => userRoles.includes(row.role));
        if (!allowed) {
          return NextResponse.json({ error: 'Acesso não autorizado para este perfil' }, { status: 403 });
        }
      } else if (!userRoles.some((role) => role === 'executor' || role === 'ortodontista')) {
        return NextResponse.json({ error: 'Acesso não autorizado para este perfil' }, { status: 403 });
      }
    }

    const itensElegiveisEvolucao = await query<ItemElegivelEvolucao>(
      `SELECT
        i.id,
        i.atendimento_id,
        p.nome as procedimento_nome,
        i.etapa_label, i.etapas_valores,
        ${statusClinicoSql(programado)} AS status,
        i.concluido_at,
        CASE WHEN EXISTS (
          SELECT 1
          FROM agendamentos ag
          WHERE ag.item_atendimento_origem_id = i.id
            AND ag.unidade_id = a.unidade_id
            AND ag.status IN ('pendente', 'agendado')
        ) THEN 1 ELSE 0 END as possui_agendamento_ativo
      FROM itens_atendimento i
      INNER JOIN atendimentos a ON a.id = i.atendimento_id
      INNER JOIN procedimentos p ON p.id = i.procedimento_id
      LEFT JOIN prontuario_evolucao_itens pei ON pei.item_atendimento_id = i.id
      WHERE i.atendimento_id = ?
        AND a.unidade_id = ?
        AND i.executor_id = ?
        AND (i.status IN ('pago', 'executando') OR (i.status='pendente' AND ${programado}))
        AND (p.tem_etapas = 0 OR COALESCE(i.etapas_valores,'') LIKE '{"tratamento":%')
        AND pei.evolucao_id IS NULL
      ORDER BY
        CASE WHEN i.id = ? THEN 0 ELSE 1 END,
        i.created_at ASC`,
      [item.atendimento_id, context.unidadeId, context.user.sub, item.id]
    );

    await identificarAnteriores([item,...itensElegiveisEvolucao]);
    return NextResponse.json({ ...item, termo_pendente: !await temTermoOuDispensa(item.atendimento_id), etapas: [], itens_elegiveis_evolucao: itensElegiveisEvolucao });
  } catch (error) {
    console.error('Erro ao buscar item:', error);
    return NextResponse.json(
      { error: 'Erro ao buscar item' },
      { status: 500 }
    );
  }
});
