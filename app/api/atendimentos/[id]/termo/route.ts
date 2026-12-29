import { NextRequest, NextResponse } from 'next/server';
import { userHasAnyRole, withUnit, UnitAuthenticatedContext } from '@/lib/auth/middleware';
import { execute, query, queryOne } from '@/lib/db';
import { documentosSql, prepararVinculos, avisoTermo } from '@/lib/helpers/termoExecucao';

async function termo(request: NextRequest, context: UnitAuthenticatedContext) {
  if (!userHasAnyRole(context.user, ['admin', 'atendente'])) {
    return NextResponse.json({error:'Acesso restrito à recepção e administração.'}, {status:403});
  }
  const id = Number((await context.params!).id);
  const atendimento = await queryOne<{cliente_id:number; status:string}>(
    'SELECT cliente_id, status FROM atendimentos WHERE id=? AND unidade_id=?', [id, context.unidadeId]);
  if (!atendimento) return NextResponse.json({error:'Atendimento não encontrado.'}, {status:404});
  await prepararVinculos();
  const trocas = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='trocas_clinicas'");
  const disponivel = trocas?.name==='trocas_clinicas'
    ? 'AND NOT EXISTS (SELECT 1 FROM trocas_clinicas t WHERE t.atendimento_id=? AND t.termo_anterior=d.chave)' : '';
  const filtro = disponivel ? [id] : [];
  if (request.method === 'GET') {
    const documentos = await query(`SELECT d.chave, d.nome, d.created_at, v.atendimento_id IS NOT NULL AS vinculado
      FROM (${documentosSql}) d LEFT JOIN termos_atendimento v ON v.atendimento_id=? AND v.documento=d.chave
      WHERE d.cliente_id=? ${disponivel} ORDER BY d.created_at DESC, d.chave`, [id, atendimento.cliente_id,...filtro]);
    const pendentes = await query(`SELECT id, termo_titulo AS nome, created_at
      FROM termos_digitais WHERE cliente_id=? AND status IN ('criado','visualizado') AND rejected_at IS NULL
      ORDER BY created_at DESC, id DESC`, [atendimento.cliente_id]);
    return NextResponse.json({documentos, pendentes}, {headers:{'Cache-Control':'private, no-store'}});
  }
  const chave = (await request.json())?.chave;
  if (typeof chave !== 'string' || !/^(digital|anexo):[1-9]\d*$/.test(chave)) {
    return NextResponse.json({error:avisoTermo}, {status:400});
  }
  const resultado = await execute(`INSERT INTO termos_atendimento (atendimento_id, documento, usuario_id)
    SELECT a.id, d.chave, ? FROM atendimentos a JOIN (${documentosSql}) d ON d.cliente_id=a.cliente_id
    WHERE a.id=? AND a.unidade_id=? AND a.status IN ('aguardando_pagamento','em_execucao') AND d.chave=? ${disponivel}
    ON CONFLICT(atendimento_id) DO UPDATE SET documento=excluded.documento,
      usuario_id=excluded.usuario_id, vinculado_em=CURRENT_TIMESTAMP`, [context.user.sub,id,context.unidadeId,chave,...filtro]);
  if (!resultado.changes) return NextResponse.json({error:avisoTermo}, {status:409});
  return NextResponse.json({ok:true});
}

export const GET = withUnit(termo);
export const PUT = withUnit(termo);
