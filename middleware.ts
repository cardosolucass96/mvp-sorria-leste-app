import { exigeCro } from '@/lib/cro';
import { NextRequest, NextResponse } from 'next/server';
import { extractToken, verifyToken } from '@/lib/auth/jwt';

/**
 * Barreira de rede para rotas de API.
 *
 * A autorização por papel/unidade continua nos route handlers. Este middleware
 * impede que handlers legados sem wrapper fiquem acessíveis publicamente.
 */
export async function middleware(
  request: NextRequest,
): Promise<NextResponse> {
  if (PUBLIC_API_PATHS.has(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  const token = extractToken(request);
  const usuario = token && await verifyToken(token);
  if (!usuario) {
    return NextResponse.json(
      { error: 'Autenticação necessária' },
      { status: 401 },
    );
  }

  if (request.nextUrl.pathname !== '/api/auth/cro' && !usuario.cro_confirmado && usuario.cro_dispensado !== true &&
      exigeCro(usuario.roles?.length ? usuario.roles : [usuario.role])) {
    return NextResponse.json({error:'Complete seu CRO para continuar.',codigo:'CRO_PENDENTE'},{status:403});
  }
  return NextResponse.next();
}

const PUBLIC_API_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/dev-login',
  '/api/webhooks/autentique',
  '/api/integracoes/google/callback',
  '/api/integracoes/google/webhook',
]);

export const config = {
  matcher: ['/api/:path*'],
};
