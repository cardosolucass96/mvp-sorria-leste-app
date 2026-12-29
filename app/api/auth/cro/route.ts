import { NextResponse } from 'next/server';
import { withAuth, getUserRoles } from '@/lib/auth/middleware';
import { generateToken } from '@/lib/auth/jwt';
import { execute, queryOne } from '@/lib/db';
import { garantirSchemaUsuariosValorDiaria } from '@/lib/helpers/garantirUsuarioSchema';
import { avisoCro, exigeCro, normalizarCro } from '@/lib/cro';

const cadastro = withAuth(async (request,{user})=>{
  if (!exigeCro(getUserRoles(user))) return NextResponse.json({error:'Perfil sem exigência de CRO.'},{status:403});
  await garantirSchemaUsuariosValorDiaria();
  if(request.method==='PUT'){
    const body = await request.json().catch(()=>null);
    if(body?.usuario_id !== undefined && body.usuario_id !== user.sub) {
      return NextResponse.json({error:'A sessão mudou. Entre novamente.'},{status:403});
    }
    const cro = normalizarCro(body?.cro);
    if(!cro) return NextResponse.json({error:avisoCro},{status:400});
    // Somente o primeiro preenchimento. Correções posteriores ficam em Usuários.
    await execute("UPDATE usuarios SET cro=? WHERE id=? AND ativo=1 AND trim(coalesce(cro,''))=''",[cro,user.sub]);
  }
  const conta = await queryOne<{cro:string|null}>('SELECT cro FROM usuarios WHERE id=? AND ativo=1',[user.sub]);
  if(!conta) return NextResponse.json({error:'Sessão inválida.'},{status:401});
  const cro = normalizarCro(conta.cro);
  const res = NextResponse.json({id:user.sub,cro},{headers:{'Cache-Control':'private, no-store'}});
  if(cro && !user.cro_confirmado){
    const token = await generateToken({...user,id:user.sub,cro_confirmado:true});
    res.cookies.set('auth-token',token,{httpOnly:true,secure:process.env.NODE_ENV==='production',
      sameSite:'lax',path:'/',expires:new Date(user.exp*1000)});
  }
  return res;
});
export const GET = cadastro;
export const PUT = cadastro;
