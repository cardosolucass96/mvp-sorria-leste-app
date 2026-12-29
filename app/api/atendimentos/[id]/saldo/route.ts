import { NextResponse } from 'next/server';
import { userHasAnyRole, withUnitRole } from '@/lib/auth/middleware';
import {
  diferencas,
  conciliarDiferenca,
  saldoDaVisita,
  usarSaldoNaVisita,
} from '@/modules/financeiro/server';

export const GET = withUnitRole(['admin', 'atendente'], async (_, context) => {
  const { id } = await context.params!;
  const saldo = await saldoDaVisita(Number(id), context.unidadeId);
  const pendencias =
    saldo && userHasAnyRole(context.user, ['admin']) ? await diferencas(Number(id), context.unidadeId) : [];
  return NextResponse.json(saldo ? { ...saldo, pendencias } : null, {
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

export const PATCH = withUnitRole(['admin'], async (request, context) => {
  const { id } = await context.params!;
  const dados = await request.json().catch(() => null);
  if (
    !dados ||
    ![dados.cliente, dados.pagamento, dados.centavos].every((n) => Number.isSafeInteger(n) && n > 0)
  )
    return NextResponse.json({ error: 'Confira o recebimento.' }, { status: 400 });
  const res = await conciliarDiferenca(Number(id), context.unidadeId, Number(context.user.sub), dados);
  return NextResponse.json(res.body, { status: res.status });
});
