import { withUnitRole } from '@/lib/auth/middleware';
import { conciliarProtese } from '@/modules/financeiro/server';
import { NextResponse } from 'next/server';

export const POST = withUnitRole(['admin'], async (request, context) => {
  const { id } = (await context.params!) as { id: string };
  const body = await request.json().catch(() => null);
  if (
    !Array.isArray(body?.origem) ||
    body.origem.length !== 3 ||
    !['consultar', 'aplicar'].includes(body.acao) ||
    (body.acao === 'aplicar' && typeof body.versao !== 'string')
  )
    return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 });
  try {
    const result = await conciliarProtese(
      [Number(id), ...body.origem],
      context.unidadeId,
      Number(context.user.sub),
      body.acao === 'aplicar' ? body.versao : undefined,
    );
    return NextResponse.json(result, { status: 'error' in result ? 409 : 200 });
  } catch {
    return NextResponse.json(
      { error: 'Não foi possível confirmar a conciliação. Atualize a ficha e confira o histórico.' },
      { status: 409 },
    );
  }
});
