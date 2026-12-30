import { nomePessoa } from '@/lib/utils/nomePessoa';
import {exigeCro, normalizarCro, avisoCro} from '@/lib/cro';
import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne, execute, batch } from '@/lib/db';
import { Usuario } from '@/lib/types';
import { withRole } from '@/lib/auth/middleware';
import { ALL_ROLES } from '@/lib/constants/roles';
import { garantirSchemaUsuariosValorDiaria } from '@/lib/helpers/garantirUsuarioSchema';

// GET /api/usuarios/[id] - Buscar usuário por ID (com suas unidades e roles)
export const GET = withRole(['admin'], async (request: NextRequest, context) => {
  const params = context.params!;
  try {
    await garantirSchemaUsuariosValorDiaria();
    const { id } = await params;
    const usuario = await queryOne<Usuario>(
      'SELECT id, nome, email, role, valor_diaria, ativo, created_at, cro, cro_dispensado FROM usuarios WHERE id = ?',
      [id]
    );

    if (!usuario) {
      return NextResponse.json(
        { error: 'Usuário não encontrado' },
        { status: 404 }
      );
    }

    let unidade_ids: number[] = [];
    try {
      const unidades = await query<{ unidade_id: number }>(
        'SELECT unidade_id FROM usuario_unidades WHERE usuario_id = ? ORDER BY unidade_id',
        [id]
      );
      unidade_ids = unidades.map(u => u.unidade_id);
    } catch {
      // tabela não existe ainda
    }

    let roles: string[] = [usuario.role];
    try {
      const rolesRows = await query<{ role: string }>(
        'SELECT role FROM usuario_roles WHERE usuario_id = ?',
        [id]
      );
      if (rolesRows.length > 0) roles = rolesRows.map(r => r.role);
    } catch {
      // tabela não existe ainda
    }

    return NextResponse.json({ ...usuario, unidade_ids, roles });
  } catch (error) {
    console.error('Erro ao buscar usuário:', error);
    return NextResponse.json(
      { error: 'Erro ao buscar usuário' },
      { status: 500 }
    );
  }
});

// PUT /api/usuarios/[id] - Atualizar usuário
export const PUT = withRole(['admin'], async (request: NextRequest, context) => {
  const params = context.params!;
  try {
    await garantirSchemaUsuariosValorDiaria();
    const { id } = await params;
    const body = await request.json();
    const { nome, email, role, roles, role_primaria, ativo, unidade_ids, valor_diaria } = body;

    // Verifica se usuário existe
    const existing = await queryOne<Usuario>(
      'SELECT id, nome, email, role, valor_diaria, ativo, created_at, cro, cro_dispensado FROM usuarios WHERE id = ?',
      [id]
    );

    const valorDiariaNum = valor_diaria === undefined ? undefined : Number(valor_diaria);
    if (valorDiariaNum !== undefined && (!Number.isFinite(valorDiariaNum) || valorDiariaNum < 0)) {
      return NextResponse.json({ error: 'valor_diaria deve ser um número maior ou igual a 0' }, { status: 400 });
    }

    if (!existing) {
      return NextResponse.json(
        { error: 'Usuário não encontrado' },
        { status: 404 }
      );
    }

    // Resolve roles e primária quando enviados
    const rolesEfetivas: string[] | null = Array.isArray(roles) && roles.length > 0 ? roles : null;
    const primariaBody: string | null = role_primaria || role || null;

    if (rolesEfetivas) {
      for (const r of rolesEfetivas) {
        if (!ALL_ROLES.includes(r as typeof ALL_ROLES[number])) {
          return NextResponse.json({ error: `Role inválida: ${r}` }, { status: 400 });
        }
      }
      if (primariaBody && !rolesEfetivas.includes(primariaBody)) {
        return NextResponse.json({ error: 'Role primária deve estar em roles' }, { status: 400 });
      }
    } else if (role) {
      if (!ALL_ROLES.includes(role as typeof ALL_ROLES[number])) {
        return NextResponse.json({ error: 'Role inválido' }, { status: 400 });
      }
    }

    if (unidade_ids !== undefined && (!Array.isArray(unidade_ids) || unidade_ids.length === 0)) {
      return NextResponse.json({ error: 'Selecione ao menos uma unidade' }, { status: 400 });
    }

    // Role primária na coluna usuarios.role (CHECK constraint antigo não permite 'ortodontista')
    const primariaParaColuna = primariaBody
      ? (primariaBody === 'ortodontista' ? 'executor' : primariaBody)
      : null;

    // Verifica duplicidade de email
    if (email && email !== existing.email) {
      const emailExists = await query<Usuario>(
        'SELECT id FROM usuarios WHERE email = ? AND id != ?',
        [email.toLowerCase().trim(), id]
      );

      if (emailExists.length > 0) {
        return NextResponse.json(
          { error: 'Email já cadastrado' },
          { status: 409 }
        );
      }
    }

    let perfis = rolesEfetivas;
    if (!perfis) {
      const atuais = await query<{role:string}>('SELECT role FROM usuario_roles WHERE usuario_id = ?', [id]);
      perfis = atuais.length ? atuais.map(r=>r.role) : [existing.role];
      if (primariaBody) perfis.push(primariaBody);
    }
    const cro = normalizarCro(body.cro === undefined ? existing.cro : body.cro);
    const desativando = Object.keys(body).length === 1 && (ativo === false || ativo === 0);
    if (!desativando && !cro && ((exigeCro(perfis) && existing.cro_dispensado!==1) || body.cro)) {
      return NextResponse.json({error:avisoCro},{status:400});
    }
    const comandos: { sql: string; params: unknown[] }[] = [];
    const adicionar = (sql: string, params: unknown[]) => comandos.push({ sql, params });

    // Atualiza
    adicionar(
      `UPDATE usuarios SET
        nome = COALESCE(?, nome),
        email = COALESCE(?, email),
        role = COALESCE(?, role),
        valor_diaria = COALESCE(?, valor_diaria),
        ativo = COALESCE(?, ativo)
        ${cro || desativando ? ", cro_dispensado = 0" : ""}
        ${body.cro !== undefined ? ", cro = ?" : ""}
      WHERE id = ?`,
      [
        nomePessoa(nome) || null,
        email?.toLowerCase().trim() || null,
        primariaParaColuna,
        valorDiariaNum ?? null,
        ativo !== undefined ? (ativo ? 1 : 0) : null,
        ...(body.cro !== undefined ? [cro] : []),
        id
      ]
    );

    // Atualizar unidades (se informadas)
    if (Array.isArray(unidade_ids)) {
      adicionar('DELETE FROM usuario_unidades WHERE usuario_id = ?', [id]);
      for (const uid of unidade_ids) {
        adicionar(
          'INSERT OR IGNORE INTO usuario_unidades (usuario_id, unidade_id) VALUES (?, ?)',
          [id, uid]
        );
      }
    }

    // Atualizar roles efetivas (M2M). Se `roles` não foi enviado, não mexe.
    if (rolesEfetivas) {
      adicionar('DELETE FROM usuario_roles WHERE usuario_id = ?', [id]);
      for (const r of rolesEfetivas) {
        adicionar(
          'INSERT OR IGNORE INTO usuario_roles (usuario_id, role) VALUES (?, ?)',
          [id, r]
        );
      }
    }

    await batch(comandos);

    const updated = await queryOne<Usuario>(
      'SELECT id, nome, email, role, valor_diaria, ativo, created_at, cro, cro_dispensado FROM usuarios WHERE id = ?',
      [id]
    );

    // Buscar unidades atualizadas
    let unidadesAtualizadas: number[] = [];
    try {
      const unidades = await query<{ unidade_id: number }>(
        'SELECT unidade_id FROM usuario_unidades WHERE usuario_id = ? ORDER BY unidade_id',
        [id]
      );
      unidadesAtualizadas = unidades.map(u => u.unidade_id);
    } catch {
      // tabela não existe ainda
    }

    let rolesFinais: string[] = [updated?.role || 'atendente'];
    try {
      const rolesRows = await query<{ role: string }>(
        'SELECT role FROM usuario_roles WHERE usuario_id = ?',
        [id]
      );
      if (rolesRows.length > 0) {
        rolesFinais = rolesRows.map(r => r.role);
      }
    } catch {
      // tabela não existe ainda
    }

    return NextResponse.json({
      ...updated,
      unidade_ids: unidadesAtualizadas,
      roles: rolesFinais,
    });
  } catch (error) {
    console.error('Erro ao atualizar usuário:', error);
    return NextResponse.json(
      { error: 'Erro ao atualizar usuário' },
      { status: 500 }
    );
  }
});

// DELETE /api/usuarios/[id] - Excluir usuário (soft delete)
export const DELETE = withRole(['admin'], async (request: NextRequest, context) => {
  const params = context.params!;
  try {
    const { id } = await params;
    
    const existing = await queryOne<Usuario>(
      'SELECT id, nome, email, role, ativo FROM usuarios WHERE id = ?',
      [id]
    );

    if (!existing) {
      return NextResponse.json(
        { error: 'Usuário não encontrado' },
        { status: 404 }
      );
    }

    // Soft delete - apenas marca como inativo
    await execute(
      'UPDATE usuarios SET ativo = 0, cro_dispensado = 0 WHERE id = ?',
      [id]
    );

    return NextResponse.json({ message: 'Usuário desativado com sucesso' });
  } catch (error) {
    console.error('Erro ao excluir usuário:', error);
    return NextResponse.json(
      { error: 'Erro ao excluir usuário' },
      { status: 500 }
    );
  }
});

// A dispensa libera somente o acesso. Não preenche o registro profissional.
export const PATCH = withRole(['admin'], async (request, context) => {
  const { id } = await context.params!;
  const body = await request.json().catch(() => null);
  if (typeof body?.dispensar !== 'boolean' || typeof body?.email !== 'string' || typeof body?.nome !== 'string') {
    return NextResponse.json({error:'Confira o cadastro selecionado.'},{status:400});
  }
  await garantirSchemaUsuariosValorDiaria();
  const resultado = await execute(`UPDATE usuarios SET cro_dispensado=?
    WHERE id=? AND nome=? AND email=? AND ativo=1 AND cro_dispensado=?
    AND trim(coalesce(cro,''))='' AND (
      EXISTS (SELECT 1 FROM usuario_roles r WHERE r.usuario_id=usuarios.id AND r.role IN ('avaliador','executor'))
      OR (role IN ('avaliador','executor') AND NOT EXISTS (SELECT 1 FROM usuario_roles r WHERE r.usuario_id=usuarios.id))
    )`,[Number(body.dispensar),id,body.nome,body.email,Number(!body.dispensar)]);
  if (resultado.changes!==1) return NextResponse.json({error:'O cadastro mudou. Atualize a lista de usuários.'},{status:409});
  return NextResponse.json({dispensado:body.dispensar});
});
