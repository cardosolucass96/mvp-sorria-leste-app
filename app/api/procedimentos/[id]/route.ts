import { NextRequest, NextResponse } from 'next/server';
import { queryOne, query, execute, batch } from '@/lib/db';
import { garantirSchemaProcedimentosComissaoAcrescimo } from '@/lib/helpers/garantirComissaoSchema';
import { isCategoriaCatalogo } from '@/lib/procedimentos/catalogo';

interface Procedimento {
  id: number;
  nome: string;
  valor: number;
  comissao_venda: number;
  comissao_acrescimo: number;
  comissao_execucao: number;
  por_dente: number;
  tem_face: number;
  tem_etapas: number;
  ativo: number;
  created_at: string;
}

interface EtapaModelo {
  id: number;
  procedimento_id: number;
  nome: string;
  valor: number | null;
  comissao_venda: number;
  comissao_acrescimo: number;
  comissao_execucao: number;
  ordem: number;
}

// GET /api/procedimentos/[id]
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await garantirSchemaProcedimentosComissaoAcrescimo();

    const { id } = await params;

    const procedimento = await queryOne<Procedimento>(
      'SELECT * FROM procedimentos WHERE id = ?',
      [parseInt(id)]
    );

    if (!procedimento) {
      return NextResponse.json({ error: 'Procedimento não encontrado' }, { status: 404 });
    }

    const etapas = await query<EtapaModelo>(
      'SELECT * FROM procedimento_etapas_modelo WHERE procedimento_id = ? ORDER BY ordem ASC',
      [parseInt(id)]
    );

    return NextResponse.json({ ...procedimento, etapas });
  } catch (error) {
    console.error('Erro ao buscar procedimento:', error);
    return NextResponse.json({ error: 'Erro ao buscar procedimento' }, { status: 500 });
  }
}

// PUT /api/procedimentos/[id]
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await garantirSchemaProcedimentosComissaoAcrescimo();

    const { id } = await params;
    const procId = parseInt(id);
    const body = await request.json();
    const { nome, valor, comissao_venda, comissao_acrescimo, comissao_execucao, ativo, por_dente, tem_face, tem_etapas, etapas, categoria_id, categoria_catalogo } = body;

    const existe = await queryOne<Procedimento>(
      'SELECT * FROM procedimentos WHERE id = ?',
      [procId]
    );

    if (!existe) {
      return NextResponse.json({ error: 'Procedimento não encontrado' }, { status: 404 });
    }

    if (categoria_catalogo != null && !isCategoriaCatalogo(categoria_catalogo)) {
      return NextResponse.json({ error: 'Categoria de procedimento inválida' }, { status: 400 });
    }

    if (nome !== undefined && nome.trim() === '') {
      return NextResponse.json({ error: 'Nome não pode ser vazio' }, { status: 400 });
    }
    if (valor !== undefined && valor < 0) {
      return NextResponse.json({ error: 'Valor deve ser maior ou igual a zero' }, { status: 400 });
    }
    if (comissao_venda !== undefined && (comissao_venda < 0 || comissao_venda > 100)) {
      return NextResponse.json({ error: 'Comissão de venda deve estar entre 0 e 100' }, { status: 400 });
    }
    if (comissao_acrescimo !== undefined && (comissao_acrescimo < 0 || comissao_acrescimo > 100)) {
      return NextResponse.json({ error: 'Comissão de acréscimo deve estar entre 0 e 100' }, { status: 400 });
    }
    if (comissao_execucao !== undefined && (comissao_execucao < 0 || comissao_execucao > 100)) {
      return NextResponse.json({ error: 'Comissão de execução deve estar entre 0 e 100' }, { status: 400 });
    }

    const porDenteFinal = por_dente !== undefined ? Boolean(por_dente) : existe.por_dente === 1;
    const temFaceFinal = porDenteFinal && tem_face !== undefined
      ? Boolean(tem_face)
      : porDenteFinal && existe.tem_face === 1;

    const updates: string[] = [];
    const updateParams: (string | number | null)[] = [];

    if (nome !== undefined) { updates.push('nome = ?'); updateParams.push(nome.trim()); }
    if (valor !== undefined) { updates.push('valor = ?'); updateParams.push(valor); }
    if (comissao_venda !== undefined) { updates.push('comissao_venda = ?'); updateParams.push(comissao_venda); }
    if (comissao_acrescimo !== undefined) { updates.push('comissao_acrescimo = ?'); updateParams.push(comissao_acrescimo); }
    if (comissao_execucao !== undefined) { updates.push('comissao_execucao = ?'); updateParams.push(comissao_execucao); }
    if (ativo !== undefined) { updates.push('ativo = ?'); updateParams.push(ativo ? 1 : 0); }
    if (por_dente !== undefined) { updates.push('por_dente = ?'); updateParams.push(por_dente ? 1 : 0); }
    if (por_dente !== undefined || tem_face !== undefined) {
      updates.push('tem_face = ?');
      updateParams.push(temFaceFinal ? 1 : 0);
    }
    if (tem_etapas !== undefined) { updates.push('tem_etapas = ?'); updateParams.push(tem_etapas ? 1 : 0); }
    if (categoria_id !== undefined) {
      updates.push('categoria_id = ?');
      updateParams.push(categoria_id);
    }
    if (categoria_catalogo !== undefined) {
      updates.push('categoria_catalogo = ?');
      updateParams.push(categoria_catalogo);
    }

    if (updates.length === 0 && etapas === undefined) {
      return NextResponse.json({ error: 'Nenhum campo para atualizar' }, { status: 400 });
    }

    const comandos: Parameters<typeof batch>[0] = [];
    if (updates.length > 0) {
      comandos.push({sql: `UPDATE procedimentos SET ${updates.join(', ')} WHERE id = ?`, params:[...updateParams,procId]});
    }

    if (etapas !== undefined) {
      if (!Array.isArray(etapas) || etapas.some(e => !e?.nome?.trim())) {
        return NextResponse.json({error:'Informe o nome das sessões.'}, {status:400});
      }
      const ids = etapas.flatMap(e=>e.id == null ? [] : [e.id]);
      if (ids.length) {
        const atuais = await query<{id:number}>('SELECT id FROM procedimento_etapas_modelo WHERE procedimento_id=?',[procId]);
        if (new Set(ids).size!==ids.length || ids.some(id=>!atuais.some(e=>e.id===id))) {
          return NextResponse.json({error:'Sessões inválidas. Reabra o procedimento.'},{status:409});
        }
      }
      // Preservar os IDs utilizados em atendimentos, agendamentos e pagamentos.
      comandos.push({sql:`DELETE FROM procedimento_etapas_modelo WHERE procedimento_id=?
        AND id NOT IN (SELECT value FROM json_each(?))`, params:[procId, JSON.stringify(ids)]});
      etapas.forEach((e:EtapaModelo,idx:number)=>{
        const valores = [e.nome.trim(), e.valor ?? null, e.comissao_venda ?? 4, e.comissao_acrescimo ?? 10, e.comissao_execucao ?? 0, idx];
        comandos.push(e.id == null ? {
          sql:`INSERT INTO procedimento_etapas_modelo (procedimento_id,nome,valor,comissao_venda,comissao_acrescimo,comissao_execucao,ordem)
            VALUES (?,?,?,?,?,?,?)`, params:[procId,...valores]
        } : {
          sql:`UPDATE procedimento_etapas_modelo SET nome=?,valor=?,comissao_venda=?,comissao_acrescimo=?,comissao_execucao=?,ordem=?
            WHERE procedimento_id=? AND id=?`, params:[...valores,procId,e.id]
        });
      });
      await batch(comandos);
    } else {
      await execute(comandos[0].sql, comandos[0].params);
    }

    const atualizado = await queryOne<Procedimento>(
      'SELECT * FROM procedimentos WHERE id = ?',
      [procId]
    );

    const etapasAtualizadas = await query<EtapaModelo>(
      'SELECT * FROM procedimento_etapas_modelo WHERE procedimento_id = ? ORDER BY ordem ASC',
      [procId]
    );

    return NextResponse.json({ ...atualizado, etapas: etapasAtualizadas });
  } catch (error) {
    console.error('Erro ao atualizar procedimento:', error);
    return NextResponse.json({ error: 'Erro ao atualizar procedimento' }, { status: 500 });
  }
}

// DELETE /api/procedimentos/[id] - soft delete
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await garantirSchemaProcedimentosComissaoAcrescimo();

    const { id } = await params;

    const existe = await queryOne<Procedimento>(
      'SELECT * FROM procedimentos WHERE id = ?',
      [parseInt(id)]
    );

    if (!existe) {
      return NextResponse.json({ error: 'Procedimento não encontrado' }, { status: 404 });
    }

    await execute('UPDATE procedimentos SET ativo = 0 WHERE id = ?', [parseInt(id)]);

    return NextResponse.json({ message: 'Procedimento desativado com sucesso' });
  } catch (error) {
    console.error('Erro ao desativar procedimento:', error);
    return NextResponse.json({ error: 'Erro ao desativar procedimento' }, { status: 500 });
  }
}
