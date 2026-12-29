import { NextResponse } from 'next/server';
import { withUnitRole } from '@/lib/auth/middleware';
import { listarQuitacoes } from '@/lib/helpers/quitacaoDinheiro';

export const GET = withUnitRole(['admin','atendente'], async (_req, context) => {
  return NextResponse.json(await listarQuitacoes(context.unidadeId), {headers:{'Cache-Control':'private, no-store'}});
});
