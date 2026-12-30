import { nomePessoa } from '@/lib/utils/nomePessoa';
import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne, execute } from '@/lib/db';
import { Cliente } from '@/lib/types';
import {
  applyPatientPrivacyToCliente,
  ensureCanManagePatientRegistration,
  getAuthenticatedRequestUser,
} from '@/lib/auth/patientPrivacy';

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/clientes/[id] - Buscar cliente por ID
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const user = await getAuthenticatedRequestUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Token inválido ou expirado' }, { status: 401 });
    }

    const { id } = await params;
    const cliente = await queryOne<Cliente>(
      'SELECT * FROM clientes WHERE id = ?',
      [id]
    );

    if (!cliente) {
      return NextResponse.json(
        { error: 'Cliente não encontrado' },
        { status: 404 }
      );
    }

    return NextResponse.json(applyPatientPrivacyToCliente(cliente, user));
  } catch (error) {
    console.error('Erro ao buscar cliente:', error);
    return NextResponse.json(
      { error: 'Erro ao buscar cliente' },
      { status: 500 }
    );
  }
}

// PUT /api/clientes/[id] - Atualizar cliente
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const user = await getAuthenticatedRequestUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Token inválido ou expirado' }, { status: 401 });
    }
    const unauthorized = ensureCanManagePatientRegistration(user);
    if (unauthorized) return unauthorized;

    const { id } = await params;
    const body = await request.json();
    const { nome, cpf, telefone, email, data_nascimento, endereco, origem, sexo, plano_odontologico, observacoes } = body;

    // Verifica se cliente existe
    const existing = await queryOne<Cliente>(
      'SELECT * FROM clientes WHERE id = ?',
      [id]
    );

    if (!existing) {
      return NextResponse.json(
        { error: 'Cliente não encontrado' },
        { status: 404 }
      );
    }

    // Validação de nome
    if (nome !== undefined && (!nome || nome.trim() === '')) {
      return NextResponse.json(
        { error: 'Nome não pode ser vazio' },
        { status: 400 }
      );
    }

    // Validação de origem
    if (origem !== undefined) {
      const origensValidas = ['fachada', 'trafego_meta', 'trafego_google', 'organico', 'indicacao'];
      if (!origem || !origensValidas.includes(origem)) {
        return NextResponse.json(
          { error: 'Origem é obrigatória' },
          { status: 400 }
        );
      }
    }

    // Verifica duplicidade de CPF
    if (cpf && cpf !== existing.cpf) {
      const cpfExists = await query<Cliente>(
        'SELECT id FROM clientes WHERE cpf = ? AND id != ?',
        [cpf.trim(), id]
      );

      if (cpfExists.length > 0) {
        return NextResponse.json(
          { error: 'CPF já cadastrado' },
          { status: 409 }
        );
      }
    }

    const sexosValidos = ['masculino', 'feminino', 'outro'];
    const planosValidos = ['Clin', 'Prime', 'OdontoArt'];

    // Atualiza
    await execute(
      `UPDATE clientes SET
        nome = COALESCE(?, nome),
        cpf = ?,
        telefone = ?,
        email = ?,
        data_nascimento = ?,
        endereco = ?,
        origem = COALESCE(?, origem),
        sexo = ?,
        plano_odontologico = ?,
        observacoes = ?
      WHERE id = ?`,
      [
        nomePessoa(nome) || null,
        cpf?.trim() || null,
        telefone?.trim() || null,
        email?.trim().toLowerCase() || null,
        data_nascimento || null,
        endereco?.trim() || null,
        origem || null,
        (sexo && sexosValidos.includes(sexo) ? sexo : null),
        (plano_odontologico && planosValidos.includes(plano_odontologico) ? plano_odontologico : null),
        observacoes?.trim() || null,
        id
      ]
    );

    const updated = await queryOne<Cliente>(
      'SELECT * FROM clientes WHERE id = ?',
      [id]
    );

    return NextResponse.json(updated);
  } catch (error) {
    console.error('Erro ao atualizar cliente:', error);
    return NextResponse.json(
      { error: 'Erro ao atualizar cliente' },
      { status: 500 }
    );
  }
}

// DELETE /api/clientes/[id] - Excluir cliente
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const user = await getAuthenticatedRequestUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Token inválido ou expirado' }, { status: 401 });
    }
    const unauthorized = ensureCanManagePatientRegistration(user);
    if (unauthorized) return unauthorized;

    const { id } = await params;

    const existing = await queryOne<Cliente>(
      'SELECT * FROM clientes WHERE id = ?',
      [id]
    );

    if (!existing) {
      return NextResponse.json(
        { error: 'Cliente não encontrado' },
        { status: 404 }
      );
    }

    // Verifica se tem atendimentos vinculados
    const atendimentos = await query<{ count: number }>(
      'SELECT COUNT(*) as count FROM atendimentos WHERE cliente_id = ?',
      [id]
    );

    if (atendimentos[0].count > 0) {
      return NextResponse.json(
        { error: 'Não é possível excluir cliente com atendimentos vinculados' },
        { status: 409 }
      );
    }

    await execute('DELETE FROM clientes WHERE id = ?', [id]);

    return NextResponse.json({ message: 'Cliente excluído com sucesso' });
  } catch (error) {
    console.error('Erro ao excluir cliente:', error);
    return NextResponse.json(
      { error: 'Erro ao excluir cliente' },
      { status: 500 }
    );
  }
}
