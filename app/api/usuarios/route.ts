import { nomePessoa } from '@/lib/utils/nomePessoa';
import {exigeCro, normalizarCro, avisoCro} from '@/lib/cro';
import { NextRequest, NextResponse } from 'next/server';
import { query, batch } from '@/lib/db';
import { Usuario } from '@/lib/types';
import { hashPassword } from '@/lib/auth';
import { withAuth, withRole } from '@/lib/auth/middleware';
import { ALL_ROLES } from '@/lib/constants/roles';
import { garantirSchemaUsuariosValorDiaria } from '@/lib/helpers/garantirUsuarioSchema';

// GET /api/usuarios - Listar todos os usuários (com suas unidades e roles)
// Params: ?unidade_id=X | ?categoria_id=X | ?role=X | ?roles=a,b
// (filtra por roles válidas p/ a categoria ou pela(s) role(s) informada(s))
export const GET = withAuth(async (request: NextRequest) => {
  try {
    await garantirSchemaUsuariosValorDiaria();
    const { searchParams } = new URL(request.url);
    const unidadeId = searchParams.get('unidade_id');
    const categoriaId = searchParams.get('categoria_id');
    const role = searchParams.get('role');
    const roles = (searchParams.get('roles') || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    let usuarios: (Usuario & { unidade_ids?: number[]; roles?: string[] })[];

    if (categoriaId || role || roles.length > 0 || unidadeId) {
      const conditions: string[] = [];
      const params: Array<string | number> = [];

      if (categoriaId) {
        conditions.push(`EXISTS (
          SELECT 1
            FROM categoria_roles cr
           WHERE cr.categoria_id = ?
             AND (
               cr.role = u.role
               OR EXISTS (
                 SELECT 1
                   FROM usuario_roles ur
                  WHERE ur.usuario_id = u.id
                    AND ur.role = cr.role
               )
             )
        )`);
        params.push(parseInt(categoriaId));
      }
      if (role) {
        conditions.push(`(
          u.role = ?
          OR EXISTS (
            SELECT 1
              FROM usuario_roles ur
             WHERE ur.usuario_id = u.id
               AND ur.role = ?
          )
        )`);
        params.push(role, role);
      }
      if (roles.length > 0) {
        const placeholders = roles.map(() => '?').join(', ');
        conditions.push(`(
          u.role IN (${placeholders})
          OR EXISTS (
            SELECT 1
              FROM usuario_roles ur
             WHERE ur.usuario_id = u.id
               AND ur.role IN (${placeholders})
          )
        )`);
        params.push(...roles, ...roles);
      }
      if (unidadeId) {
        conditions.push(`EXISTS (
          SELECT 1
            FROM usuario_unidades uu
           WHERE uu.usuario_id = u.id
             AND uu.unidade_id = ?
        )`);
        params.push(parseInt(unidadeId));
      }
      if (categoriaId || role || roles.length > 0) {
        conditions.push('u.ativo = 1');
      }

      try {
        usuarios = await query<Usuario>(
          `SELECT DISTINCT u.id, u.nome, u.email, u.role, u.ativo, u.valor_diaria, u.created_at, u.cro, u.cro_dispensado
             FROM usuarios u
             ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
            ORDER BY u.nome`,
          params
        );
      } catch (error) {
        // Bancos legados podem ainda não ter `usuario_roles`.
        // Nesse caso, fazemos fallback para a role primária em `usuarios.role`.
        if (unidadeId || (!categoriaId && !role && roles.length === 0)) {
          throw error;
        }

        const fallbackConditions: string[] = [];
        const fallbackParams: Array<string | number> = [];

        if (categoriaId) {
          fallbackConditions.push(`EXISTS (
            SELECT 1
              FROM categoria_roles cr
             WHERE cr.categoria_id = ?
               AND cr.role = u.role
          )`);
          fallbackParams.push(parseInt(categoriaId));
        }

        if (role) {
          fallbackConditions.push('u.role = ?');
          fallbackParams.push(role);
        }
        if (roles.length > 0) {
          fallbackConditions.push(`u.role IN (${roles.map(() => '?').join(', ')})`);
          fallbackParams.push(...roles);
        }

        fallbackConditions.push('u.ativo = 1');

        usuarios = await query<Usuario>(
          `SELECT DISTINCT u.id, u.nome, u.email, u.role, u.ativo, u.valor_diaria, u.created_at, u.cro, u.cro_dispensado
             FROM usuarios u
            WHERE ${fallbackConditions.join(' AND ')}
            ORDER BY u.nome`,
          fallbackParams
        );
      }
    } else {
      usuarios = await query<Usuario>(
        'SELECT id, nome, email, role, ativo, valor_diaria, created_at, cro, cro_dispensado FROM usuarios ORDER BY nome'
      );
    }

    // Buscar unidades de cada usuário
    const unidadesMap = new Map<number, number[]>();
    try {
      const unidadesRows = await query<{ usuario_id: number; unidade_id: number }>(
        'SELECT usuario_id, unidade_id FROM usuario_unidades ORDER BY unidade_id'
      );
      for (const row of unidadesRows) {
        if (!unidadesMap.has(row.usuario_id)) {
          unidadesMap.set(row.usuario_id, []);
        }
        unidadesMap.get(row.usuario_id)!.push(row.unidade_id);
      }
    } catch {
      // Tabela ainda não migrada; devolve `unidade_ids: []`.
    }

    // Buscar roles de cada usuário (fallback graceful se tabela não existir ainda)
    const rolesMap = new Map<number, string[]>();
    try {
      const rolesRows = await query<{ usuario_id: number; role: string }>(
        'SELECT usuario_id, role FROM usuario_roles'
      );
      for (const row of rolesRows) {
        if (!rolesMap.has(row.usuario_id)) rolesMap.set(row.usuario_id, []);
        rolesMap.get(row.usuario_id)!.push(row.role);
      }
    } catch {
      // tabela ainda não migrada
    }

    const result = usuarios.map(u => ({
      ...u,
      unidade_ids: unidadesMap.get(u.id) || [],
      roles: rolesMap.get(u.id) || [u.role],
    }));

    return NextResponse.json(result);
  } catch (error) {
    console.error('Erro ao buscar usuários:', error);
    return NextResponse.json(
      { error: 'Erro ao buscar usuários' },
      { status: 500 }
    );
  }
});

// POST /api/usuarios - Criar novo usuário
export const POST = withRole(['admin'], async (request: NextRequest) => {
  try {
    await garantirSchemaUsuariosValorDiaria();
    const body = await request.json();
    const { nome, email, role, roles, role_primaria, unidade_ids, valor_diaria } = body;

    // Resolve roles efetivas e role primária (compatibilidade com clientes antigos que só mandavam `role`).
    const rolesEfetivas: string[] = Array.isArray(roles) && roles.length > 0 ? roles : (role ? [role] : []);
    const primaria: string = role_primaria || role || rolesEfetivas[0];

    // Validações
    if (!nome || !email || rolesEfetivas.length === 0) {
      return NextResponse.json(
        { error: 'Nome, email e role são obrigatórios' },
        { status: 400 }
      );
    }

    if (typeof nome === 'string' && nome.trim() === '') {
      return NextResponse.json(
        { error: 'Nome não pode ser vazio' },
        { status: 400 }
      );
    }

    if (typeof email === 'string' && email.trim() === '') {
      return NextResponse.json(
        { error: 'Email não pode ser vazio' },
        { status: 400 }
      );
    }

    for (const r of rolesEfetivas) {
      if (!ALL_ROLES.includes(r as typeof ALL_ROLES[number])) {
        return NextResponse.json({ error: `Role inválida: ${r}` }, { status: 400 });
      }
    }
    if (!rolesEfetivas.includes(primaria)) {
      return NextResponse.json({ error: 'Role primária deve estar em roles' }, { status: 400 });
    }

    if (unidade_ids !== undefined && (!Array.isArray(unidade_ids) || unidade_ids.length === 0)) {
      return NextResponse.json({ error: 'Selecione ao menos uma unidade' }, { status: 400 });
    }

    const valorDiariaNum = valor_diaria === undefined ? 0 : Number(valor_diaria);
    if (!Number.isFinite(valorDiariaNum) || valorDiariaNum < 0) {
      return NextResponse.json({ error: 'valor_diaria deve ser um número maior ou igual a 0' }, { status: 400 });
    }

    // Para o CHECK constraint de usuarios.role (que não inclui 'ortodontista'), armazenamos a primária
    // convertendo 'ortodontista' → 'executor' (role primária de display sem afetar autorização).
    const primariaParaColuna = primaria === 'ortodontista' ? 'executor' : primaria;

    // Verifica se email já existe
    const existing = await query<Usuario>(
      'SELECT id FROM usuarios WHERE email = ?',
      [email.toLowerCase().trim()]
    );

    if (existing.length > 0) {
      return NextResponse.json(
        { error: 'Email já cadastrado' },
        { status: 409 }
      );
    }

    const cro = normalizarCro(body.cro);
    if (!cro && (exigeCro(rolesEfetivas) || body.cro)) {
      return NextResponse.json({error:avisoCro},{status:400});
    }

    // Hash da senha padrão
    const senhaHash = await hashPassword('Sorria@123');

    const emailNormalizado = email.toLowerCase().trim();
    const idsToAssign = Array.isArray(unidade_ids) && unidade_ids.length > 0 ? unidade_ids : [1];
    const resultados = await batch([
      {
        sql: 'INSERT INTO usuarios (nome, email, role, valor_diaria, senha, cro) VALUES (?, ?, ?, ?, ?, ?)',
        params: [nomePessoa(nome), emailNormalizado, primariaParaColuna, valorDiariaNum, senhaHash, cro],
      },
      ...idsToAssign.map((uid: number) => ({
        sql: 'INSERT OR IGNORE INTO usuario_unidades (usuario_id, unidade_id) VALUES ((SELECT id FROM usuarios WHERE email = ?), ?)',
        params: [emailNormalizado, uid],
      })),
      ...rolesEfetivas.map((r) => ({
        sql: 'INSERT OR IGNORE INTO usuario_roles (usuario_id, role) VALUES ((SELECT id FROM usuarios WHERE email = ?), ?)',
        params: [emailNormalizado, r],
      })),
    ]);

    const userId = resultados[0].meta?.last_row_id;
    const novoUsuario = await query<Usuario>(
      'SELECT id, nome, email, role, valor_diaria, ativo, created_at, cro FROM usuarios WHERE id = ?',
      [userId]
    );

    return NextResponse.json({
      ...novoUsuario[0],
      unidade_ids: idsToAssign,
      roles: rolesEfetivas,
    }, { status: 201 });
  } catch (error) {
    console.error('Erro ao criar usuário:', error);
    return NextResponse.json(
      { error: 'Erro ao criar usuário' },
      { status: 500 }
    );
  }
});
