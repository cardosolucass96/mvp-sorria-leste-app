import { NextResponse } from 'next/server';
import { withUnitRole, userHasAnyRole } from '@/lib/auth/middleware';
import { trocarProcedimento } from '@/modules/financeiro/server';

export const POST = withUnitRole(['admin', 'atendente', 'executor', 'ortodontista'], async (request, context) => {
  const { id } = await context.params!;
  try {
    const result = await trocarProcedimento(Number(id), context.unidadeId, Number(context.user.sub),
      await request.json().catch(() => null), request.headers.get('Idempotency-Key'), !userHasAnyRole(context.user,['admin','atendente']));
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error('Erro na troca de procedimento', error);
    return NextResponse.json({ error: 'Falha na troca. Atualize o atendimento para conferir os valores.' }, { status: 500 });
  }
});
