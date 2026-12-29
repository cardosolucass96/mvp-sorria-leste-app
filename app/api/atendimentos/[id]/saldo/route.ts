import { NextResponse } from 'next/server';
import { withUnitRole } from '@/lib/auth/middleware';
import { saldoDaVisita, usarSaldoNaVisita } from '@/modules/financeiro/server';

export const GET = withUnitRole(['admin', 'atendente'], async (_, context) => {
  const { id } = await context.params!;
  const saldo = await saldoDaVisita(Number(id), context.unidadeId);
  return NextResponse.json(saldo, {
    status: saldo ? 200 : 404,
    headers: { 'Cache-Control': 'private, no-store' },
  });
});

export const POST = withUnitRole(['admin', 'atendente'], async (request, context) => {
  const { id } = await context.params!;
  try {
    const res = await usarSaldoNaVisita(
      Number(id),
      context.unidadeId,
      Number(context.user.sub),
      await request.json().catch(() => null),
      request.headers.get('Idempotency-Key') ?? undefined,
    );
    return NextResponse.json(res.body, { status: res.status });
  } catch {
    return NextResponse.json(
      { error: 'Confira o histórico antes de tentar usar o saldo novamente.' },
      { status: 500 },
    );
  }
});
