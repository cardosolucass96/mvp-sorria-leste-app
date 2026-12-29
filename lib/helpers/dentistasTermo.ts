import { query } from '@/lib/db';
import { normalizarCro, type DentistaTermo } from '@/lib/cro';
import { garantirSchemaUsuariosValorDiaria } from './garantirUsuarioSchema';

export async function dentistasTermo(unidade:number, id?:number) {
  await garantirSchemaUsuariosValorDiaria();
  const rows=await query<DentistaTermo>(`SELECT u.id, u.nome, u.cro FROM usuarios u
    JOIN usuario_unidades uu ON uu.usuario_id=u.id
    WHERE uu.unidade_id=? AND u.ativo=1
      AND (EXISTS(SELECT 1 FROM usuario_roles r WHERE r.usuario_id=u.id
        AND r.role IN ('executor','avaliador','ortodontista'))
        OR (u.role IN ('executor','avaliador') AND NOT EXISTS
          (SELECT 1 FROM usuario_roles r WHERE r.usuario_id=u.id)))
      ${id===undefined?'':'AND u.id=?'}
    ORDER BY u.nome,u.id`,id===undefined?[unidade]:[unidade,id]);
  return rows.map(u=>({...u,cro:normalizarCro(u.cro)}));
}
