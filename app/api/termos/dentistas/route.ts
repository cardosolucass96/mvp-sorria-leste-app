import { NextResponse } from 'next/server';
import { withUnit } from '@/lib/auth/middleware';
import { dentistasTermo } from '@/lib/helpers/dentistasTermo';

export const GET=withUnit(async (_req,ctx)=>NextResponse.json(await dentistasTermo(ctx.unidadeId),
  {headers:{'Cache-Control':'private, no-store'}}));
