import { NextRequest, NextResponse } from 'next/server';
import { execute, query, queryOne } from '@/lib/db';
import { consultarAssinatura } from '@/lib/integrations/autentique/client';
import { withAuth, withUnit, userHasAnyRole } from '@/lib/auth/middleware';
import { garantirTermosDigitaisSchema } from '@/lib/helpers/garantirTermosDigitaisSchema';
import { Cliente, TermoDigital } from '@/lib/types';

export const GET = withAuth(async (_request: NextRequest, ctx) => {
  try {
    const { id } = await (ctx.params as Promise<{ id: string }>);

    const cliente = await queryOne<Cliente>(
      'SELECT id FROM clientes WHERE id = ?',
      [id]
    );

    if (!cliente) {
      return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });
    }

    await garantirTermosDigitaisSchema();

    if (_request.nextUrl.searchParams.get('resumo') === '1') {
      const estados = await query(`SELECT id, status, signed_at, rejected_at, finished_at, pdf_assinado_url
        FROM termos_digitais WHERE cliente_id=?`, [id]);
      return NextResponse.json(estados, {headers:{'Cache-Control':'private, no-store'}});
    }

    const termosDigitais = await query<TermoDigital>(
      `SELECT
        id,
        cliente_id,
        unidade_id,
        termo_id,
        termo_slug,
        termo_titulo,
        signatario_nome,
        signatario_cpf,
        signatario_email,
        signatario_telefone,
        placeholders_json,
        html_renderizado,
        autentique_document_id,
        autentique_signature_public_id,
        autentique_short_link,
        status,
        pdf_assinado_url,
        viewed_at,
        signed_at,
        rejected_at,
        finished_at,
        created_by,
        created_at,
        updated_at
       FROM termos_digitais
       WHERE cliente_id = ?
       ORDER BY created_at DESC, id DESC`,
      [id]
    );

    return NextResponse.json(termosDigitais);
  } catch (error) {
    console.error('Erro ao listar termos digitais do cliente:', error);
    return NextResponse.json({ error: 'Erro ao buscar termos digitais' }, { status: 500 });
  }
});

export const POST = withUnit(async (request: NextRequest, ctx) => {
  if (!userHasAnyRole(ctx.user, ['admin','atendente'])) {
    return NextResponse.json({error:'Acesso restrito à recepção e administração.'}, {status:403});
  }
  const cliente = Number((await ctx.params!).id);
  const termo = (await request.json().catch(()=>null))?.termo_id;
  if (!Number.isSafeInteger(termo) || termo < 1) return NextResponse.json({error:'Termo inválido.'},{status:400});
  const registro = await queryOne<TermoDigital>(`SELECT id, status, rejected_at, autentique_document_id,
    autentique_signature_public_id FROM termos_digitais WHERE id=? AND cliente_id=? AND unidade_id=?`,
    [termo,cliente,ctx.unidadeId]);
  if (!registro) return NextResponse.json({error:'Verifique o termo na unidade em que foi gerado.'},{status:404});
  if (['criado','visualizado'].includes(registro.status) && !registro.rejected_at) {
    try {
      const evento = await consultarAssinatura(registro.autentique_document_id, registro.autentique_signature_public_id);
      if (evento) {
        const campo = evento.status === 'assinado' ? 'signed_at' : 'rejected_at';
        await execute(`UPDATE termos_digitais SET status=?, ${campo}=?, updated_at=CURRENT_TIMESTAMP
          WHERE id=? AND cliente_id=? AND unidade_id=? AND status IN ('criado','visualizado') AND rejected_at IS NULL`,
          [evento.status,evento.data,termo,cliente,ctx.unidadeId]);
      }
    } catch {
      return NextResponse.json({error:'Não foi possível confirmar com a Autentique. Tente novamente.'},{status:502});
    }
  }
  const atual = await queryOne<TermoDigital>('SELECT status, rejected_at FROM termos_digitais WHERE id=? AND cliente_id=? AND unidade_id=?',
    [termo,cliente,ctx.unidadeId]);
  return NextResponse.json({status:atual?.rejected_at ? 'recusado' : atual?.status});
});
