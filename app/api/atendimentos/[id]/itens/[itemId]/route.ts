import { quitacaoSql } from '@/lib/helpers/quitacaoDinheiro';
import { alterarBonus, bonusDoAtendimento } from '@/lib/helpers/bonusAvaliador';
import { temTermoOuDispensa, avisoTermo } from '@/lib/helpers/termoExecucao';
import { diaRealizacaoValido, registrarDiaExecucao, datasDoExecutor, anteriores, instanteClinico, semPendenciaClinicaSql } from '@/lib/helpers/execucaoAnterior';
import { lerTratamento } from '@/lib/procedimentos/tratamentos';
import { concluirTratamentos } from '@/lib/helpers/retornosTratamento';
import { garantirSchemaComissoesOrigem } from '@/lib/helpers/garantirComissaoSchema';
import { itemForaDaVisitaSql } from '@/lib/helpers/itensOrcamento';
import { NextRequest, NextResponse } from 'next/server';
import { batch, queryOne, execute, query } from '@/lib/db';
import { gerarComissoesExecucaoItem } from '@/lib/helpers/gerarComissoes';
import { withUnit, UnitAuthenticatedContext, userHasAnyRole } from '@/lib/auth/middleware';
import { validarUsuarioPorRoles, validarExecutorClinico } from '@/app/api/atendimentos/_helpers';
import { nowUtcIso } from '@/lib/time';
import { garantirProntuarioEvolucoesSchema } from '@/lib/helpers/garantirProntuarioEvolucoesSchema';
import { ajustarEtapasAoValorDoItem } from '@/lib/helpers/pagamentoFlow';

interface ItemAtendimento {
  id: number;
  atendimento_id: number;
  procedimento_id: number;
  executor_id: number | null;
  criado_por_id: number | null;
  valor: number;
  valor_original: number | null;
  valor_final: number | null;
  desconto_valor: number;
  desconto_motivo: string | null;
  etapas_valores: string | null;
  valor_pago: number;
  status: string;
}

interface Atendimento {
  id: number;
  status: string;
  unidade_id: number;
  categoria_id: number | null;
}

function getValorBaseDesconto(item: Pick<ItemAtendimento, 'valor' | 'valor_original' | 'valor_final'>): number {
  return Math.max(
    Number(item.valor_original ?? 0),
    Number(item.valor_final ?? 0),
    Number(item.valor ?? 0)
  );
}

// PUT /api/atendimentos/[id]/itens/[itemId] - Atualiza item
export const PUT = withUnit(async (
  request: NextRequest,
  context: UnitAuthenticatedContext
) => {
  try {
    const { id, itemId } = await context.params! as { id: string; itemId: string };
    const body = await request.json();
    const {
      executor_id,
      criado_por_id,
      valor,
      valor_final,
      desconto_motivo,
      status,
      dentes,
      etapa_modelo_id,
      etapa_valor,
    } = body;

    // Verifica se atendimento existe e pertence à unidade
    const atendimento = await queryOne<Atendimento>(
      'SELECT id, status, unidade_id, categoria_id FROM atendimentos WHERE id = ?',
      [parseInt(id)]
    );

    if (!atendimento) {
      return NextResponse.json(
        { error: 'Atendimento não encontrado' },
        { status: 404 }
      );
    }

    if (atendimento.unidade_id !== context.unidadeId) {
      return NextResponse.json(
        { error: 'Atendimento não pertence a esta unidade' },
        { status: 403 }
      );
    }
    
    // Verifica se item existe
    const item = await queryOne<ItemAtendimento>(
      `SELECT i.* FROM itens_atendimento i WHERE i.id = ? AND i.atendimento_id = ? AND NOT ${await itemForaDaVisitaSql()}`,
      [parseInt(itemId), parseInt(id)]
    );
    
    if (!item) {
      return NextResponse.json(
        { error: 'Item não encontrado' },
        { status: 404 }
      );
    }
    
    if(body.bonus_avaliador_id!==undefined){
      if(!userHasAnyRole(context.user,['admin','atendente'])) return NextResponse.json({error:'Acesso não autorizado.'},{status:403});
      if(atendimento.status!=='aguardando_pagamento') return NextResponse.json({error:'Registre o bônus em Aguardando Pagamento.'},{status:409});
      return await alterarBonus(item,body.bonus_avaliador_id,context.unidadeId,context.user.sub);
    }
    if(item.desconto_motivo==='Bônus do avaliador' && [valor,valor_final,etapa_valor].some(v=>v!==undefined)
      && (await bonusDoAtendimento(item.atendimento_id)).some(b=>b.item_id===item.id))
      return NextResponse.json({error:'Remova o bônus antes de alterar o valor.'},{status:409});
    const anterior = (await anteriores([item.id])).get(item.id);
    if (anterior && ((executor_id !== undefined && executor_id !== anterior.executor_id) ||
      (status !== undefined && (!['executando','concluido'].includes(status) || anterior.executor_id!==context.user.sub)))) {
      return NextResponse.json({error:'Execução anterior vinculada ao dentista responsável.'},{status:409});
    }
    if (body.realizado_em !== undefined && (!['executando','concluido'].includes(status) || !diaRealizacaoValido(body.realizado_em))) {
      return NextResponse.json({error:'Informe hoje ou uma data de realização anterior.'},{status:400});
    }
    const diaSalvo = status==='concluido' && body.realizado_em===undefined
      ? (await datasDoExecutor([item.id])).get(item.id) : undefined;
    const realizado = instanteClinico(body.realizado_em ?? diaSalvo ?? anterior?.dia,nowUtcIso());
    const tratamento = lerTratamento(item.etapas_valores);
    if (tratamento && (etapa_modelo_id !== undefined || etapa_valor !== undefined ||
        (tratamento.raiz && [valor,valor_final,dentes,criado_por_id].some(v => v !== undefined)))) {
      return NextResponse.json({error:'Etapa vinculada à compra original. Não há cobrança avulsa.'}, {status:409});
    }
    if (tratamento && status !== undefined && !['executando','concluido'].includes(status)) {
      return NextResponse.json({error:'Use a evolução para concluir a sessão.'}, {status:409});
    }
    // Status clínico nunca confia em IDs enviados pelo cliente: a identidade vem do JWT.
    if (status && ['executando', 'concluido'].includes(status)) {
      if (
        item.executor_id !== context.user.sub
        || !userHasAnyRole(context.user, ['executor', 'ortodontista'])
      ) {
        return NextResponse.json(
          { error: 'Apenas o executor designado pode alterar o status deste procedimento' },
          { status: 403 }
        );
      }

      if (atendimento.status !== 'em_execucao') {
        return NextResponse.json(
          { error: 'O atendimento precisa estar em execução' },
          { status: 400 }
        );
      }

      if (status === 'executando' && item.status !== 'pago' && !(item.status === 'pendente' &&
        await queryOne(`SELECT i.id FROM itens_atendimento i WHERE i.id=? AND ${await quitacaoSql()}`, [item.id]))) {
        return NextResponse.json(
          { error: 'Apenas procedimentos pagos podem iniciar a execução' },
          { status: 400 }
        );
      }

      if (status === 'concluido') {
        if (item.status !== 'executando') {
          return NextResponse.json(
            { error: 'O procedimento precisa estar em execução antes de ser concluído' },
            { status: 400 }
          );
        }

        const agendamentoAtivo = await queryOne<{ id: number }>(
          `SELECT id FROM agendamentos WHERE item_atendimento_origem_id = ?
           AND unidade_id = ? AND status IN ('pendente', 'agendado') LIMIT 1`,
          [item.id, context.unidadeId]
        );
        if (agendamentoAtivo) {
          return NextResponse.json({ error: 'Revise o agendamento ativo antes de concluir o procedimento' }, { status: 400 });
        }
        await garantirProntuarioEvolucoesSchema();
        const evolucao = await queryOne<{ id: number }>(
          `SELECT id FROM prontuario_evolucao_itens WHERE item_atendimento_id = ?
           AND EXISTS(SELECT 1 FROM prontuario_evolucoes ev WHERE ev.id=prontuario_evolucao_itens.evolucao_id
             AND ev.atendimento_id=? AND length(trim(ev.descricao))>0)`,
          [parseInt(itemId),parseInt(id)]
        );
        if (!evolucao) {
          return NextResponse.json(
            { error: 'Preencha o prontuário antes de concluir o procedimento' },
            { status: 400 }
          );
        }
      }
    }

    if (['executando', 'concluido'].includes(status) && !await temTermoOuDispensa(parseInt(id))) {
      return NextResponse.json({ error: avisoTermo }, { status: 409 });
    }

    // Validação: não permite trocar executor após iniciar execução
    if (executor_id !== undefined && ['executando', 'concluido'].includes(item.status)) {
      return NextResponse.json(
        { error: 'Não é possível trocar o executor após o procedimento ter sido iniciado' },
        { status: 400 }
      );
    }

    // Validação: edição de valor só em avaliacao ou aguardando_pagamento
    // Garante também valor >= 0 e valor >= valor_pago (sem criar excesso não tratado).
    const valorRecebido = valor_final !== undefined ? valor_final : valor;
    const ajustesTriagemGerenciadosPelaRecepcao = atendimento.status === 'triagem'
      && (executor_id !== undefined || criado_por_id !== undefined || valorRecebido !== undefined);
    const vendedorGerenciadoNoEditorCompartilhado = ['triagem', 'avaliacao'].includes(atendimento.status)
      && criado_por_id !== undefined;

    if ((ajustesTriagemGerenciadosPelaRecepcao || vendedorGerenciadoNoEditorCompartilhado)
      && !userHasAnyRole(context.user, ['admin', 'atendente'])) {
      return NextResponse.json(
        { error: 'Acesso não autorizado para este perfil' },
        { status: 403 }
      );
    }

    if (executor_id) {
      const procedimento = await queryOne<{ categoria_id: number | null }>(
        'SELECT categoria_id FROM procedimentos WHERE id = ?', [item.procedimento_id]
      );
      const executorValido = await validarExecutorClinico(Number(executor_id), tratamento?.legado ? atendimento.categoria_id : procedimento?.categoria_id ?? atendimento.categoria_id);
      if (executorValido !== 'ok') {
        return NextResponse.json(
          { error: 'Selecione um executor ou ortodontista ativo com acesso à categoria' },
          { status: 400 }
        );
      }
    }

    if (valorRecebido !== undefined) {
      if (!['triagem', 'avaliacao', 'aguardando_pagamento'].includes(atendimento.status)) {
        return NextResponse.json(
          { error: 'Só é possível editar o valor durante a triagem, avaliação ou enquanto aguarda pagamento' },
          { status: 400 }
        );
      }

      const valorNum = Number(valorRecebido);
      if (!Number.isFinite(valorNum) || valorNum < 0) {
        return NextResponse.json(
          { error: 'Valor inválido' },
          { status: 400 }
        );
      }

      if (valorNum < item.valor_pago) {
        return NextResponse.json(
          {
            error: `Não é possível reduzir o valor abaixo do que já foi pago (R$ ${item.valor_pago.toFixed(2)}). Estorne o pagamento primeiro.`,
          },
          { status: 400 }
        );
      }
    }

    // Monta update
    const updates: string[] = [];
    const updateParams: (string | number | null)[] = [];

    if (executor_id !== undefined) {
      updates.push('executor_id = ?');
      updateParams.push(executor_id || null);
    }

    if (criado_por_id !== undefined) {
      if (!['triagem', 'avaliacao'].includes(atendimento.status)) {
        return NextResponse.json(
          { error: 'Só é possível editar o vendedor durante a triagem ou avaliação' },
          { status: 400 }
        );
      }

      const vendedorId = Number(criado_por_id);
      if (!Number.isFinite(vendedorId) || vendedorId <= 0) {
        return NextResponse.json(
          { error: 'Vendedor é obrigatório' },
          { status: 400 }
        );
      }

      const vendedorValido = await validarUsuarioPorRoles(vendedorId, ['atendente', 'avaliador'], null, { allowAdmin: true });

      if (vendedorValido === 'not_found') {
        return NextResponse.json(
          { error: 'Vendedor não encontrado' },
          { status: 404 }
        );
      }

      if (vendedorValido !== 'ok') {
        return NextResponse.json(
          { error: 'Usuário selecionado não pode ser vendedor' },
          { status: 400 }
        );
      }

      updates.push('criado_por_id = ?');
      updateParams.push(vendedorId);
    }

    // Edição per-etapa: body contém etapa_modelo_id + etapa_valor.
    // Inicializa override com split igualitário na primeira edição,
    // depois atualiza apenas a etapa alvo. item.valor = soma dos overrides.
    if (etapa_modelo_id !== undefined && etapa_valor !== undefined) {
      if (!['avaliacao', 'aguardando_pagamento'].includes(atendimento.status)) {
        return NextResponse.json(
          { error: 'Só é possível editar o valor das sessões durante a avaliação ou enquanto aguarda pagamento' },
          { status: 400 }
        );
      }

      const etapaId = Number(etapa_modelo_id);
      const etapaValorNum = Number(etapa_valor);
      if (!Number.isFinite(etapaId) || !Number.isFinite(etapaValorNum) || etapaValorNum < 0) {
        return NextResponse.json({ error: 'Valor de sessão inválido' }, { status: 400 });
      }

      // Carrega template de etapas do procedimento (para validar + inicializar)
      const modelos = await query<{ id: number; valor: number | null }>(
        `SELECT id, valor FROM procedimento_etapas_modelo WHERE procedimento_id = ? ORDER BY ordem ASC`,
        [item.procedimento_id]
      );
      if (modelos.length === 0) {
        return NextResponse.json(
          { error: 'Procedimento não possui sessões configuradas' },
          { status: 400 }
        );
      }
      if (!modelos.some(m => m.id === etapaId)) {
        return NextResponse.json(
          { error: 'Sessão não pertence a este procedimento' },
          { status: 400 }
        );
      }

      let overrides: Record<string, number> = {};
      if (item.etapas_valores) {
        try {
          overrides = JSON.parse(item.etapas_valores) as Record<string, number>;
        } catch {
          overrides = {};
        }
      }
      // Reconcilia todas as etapas com o valor atual antes de editar uma delas.
      // Isso mantém o mesmo rateio proporcional exibido na tela para itens
      // legados que ainda não possuem `etapas_valores` persistido.
      const valoresBase = ajustarEtapasAoValorDoItem(
        modelos.map((modelo) => ({
          ...modelo,
          valor: Number(overrides[String(modelo.id)] ?? modelo.valor ?? 0),
        })),
        item.valor_final ?? item.valor
      );
      for (const etapa of valoresBase) {
        overrides[String(etapa.id)] = etapa.valor;
      }
      // Aplica a edição
      overrides[String(etapaId)] = etapaValorNum;

      // Recalcula item.valor
      const newItemValor = Object.values(overrides).reduce((sum, v) => sum + Number(v), 0);
      if (newItemValor < item.valor_pago) {
        return NextResponse.json(
          {
            error: `Soma das sessões (R$ ${newItemValor.toFixed(2)}) é menor que o valor já pago (R$ ${item.valor_pago.toFixed(2)}). Estorne o pagamento primeiro.`,
          },
          { status: 400 }
        );
      }

      updates.push('etapas_valores = ?');
      updateParams.push(JSON.stringify(overrides));
      updates.push('valor = ?');
      updateParams.push(newItemValor);
      updates.push('valor_final = ?');
      updateParams.push(newItemValor);
      updates.push('desconto_valor = ?');
      updateParams.push(0);
      updates.push('desconto_motivo = ?');
      updateParams.push(null);
      updates.push('desconto_aplicado_por_id = ?');
      updateParams.push(null);
      updates.push('desconto_aplicado_em = ?');
      updateParams.push(null);

      // Snapshot de valor_original no primeiro override
      if (item.valor_original === null || item.valor_original === undefined) {
        updates.push('valor_original = ?');
        updateParams.push(item.valor);
      }
    } else if (valorRecebido !== undefined) {
      const valorNum = Number(valorRecebido);
      const baseline = getValorBaseDesconto(item);
      const descontoValor = Math.max(0, baseline - valorNum);

      updates.push('valor = ?');
      updateParams.push(valorNum);
      updates.push('valor_final = ?');
      updateParams.push(valorNum);
      updates.push('desconto_valor = ?');
      updateParams.push(descontoValor);
      updates.push('desconto_motivo = ?');
      updateParams.push(descontoValor > 0 ? (desconto_motivo?.trim() || null) : null);
      updates.push('desconto_aplicado_por_id = ?');
      updateParams.push(descontoValor > 0 ? context.user.sub : null);
      updates.push('desconto_aplicado_em = ?');
      updateParams.push(descontoValor > 0 ? nowUtcIso() : null);

      // Backfill defensivo: se o item é legacy (valor_original IS NULL),
      // snapshota o valor atual (antes da edição) como baseline do orçamento.
      if (item.valor_original === null || item.valor_original === undefined) {
        updates.push('valor_original = ?');
        updateParams.push(item.valor);
      }

      const modelos = await query<{ id: number; valor: number | null }>(
        `SELECT id, valor FROM procedimento_etapas_modelo WHERE procedimento_id = ? ORDER BY ordem ASC`,
        [item.procedimento_id]
      );

      if (!tratamento && modelos.length > 0) {
        let overrides: Record<string, number> = {};
        if (item.etapas_valores) {
          try {
            overrides = JSON.parse(item.etapas_valores) as Record<string, number>;
          } catch {
            overrides = {};
          }
        }

        const valoresAtuais = modelos.map((modelo) => ({
          id: modelo.id,
          valor: Number(overrides[String(modelo.id)] ?? modelo.valor ?? 0),
        }));

        const totalDesejado = Number(valorNum.toFixed(2));
        const novosValores = Object.fromEntries(
          ajustarEtapasAoValorDoItem(valoresAtuais, totalDesejado)
            .map((etapa) => [String(etapa.id), etapa.valor])
        );

        updates.push('etapas_valores = ?');
        updateParams.push(JSON.stringify(novosValores));
      }
    }
    
    if (status !== undefined) {
      updates.push('status = ?');
      updateParams.push(status);
      
      // Se concluindo, marca a data
      if (status === 'concluido') {
        updates.push('concluido_at = ?');
        updateParams.push(realizado);
      }
    }
    
    if (dentes !== undefined) {
      updates.push('dentes = ?');
      updateParams.push(dentes);
    }

    if (updates.length === 0) {
      return NextResponse.json(
        { error: 'Nenhum campo para atualizar' },
        { status: 400 }
      );
    }
    
    updateParams.push(parseInt(itemId));
    
    const sqlAtualizar = `UPDATE itens_atendimento SET ${updates.join(', ')} WHERE id = ?`;
    const datas = body.realizado_em===undefined ? [] :
      [await registrarDiaExecucao(item.id,context.user.sub,body.realizado_em)];
    if (tratamento && status === 'concluido') {
      await garantirSchemaComissoesOrigem();
      await batch([...datas,{sql:sqlAtualizar, params:updateParams}, ...await concluirTratamentos([item],realizado)]);
    } else if (datas.length) {
      await batch([...datas,{sql:sqlAtualizar,params:updateParams}]);
    } else {
      await execute(sqlAtualizar, updateParams);
    }

    // Gera comissões quando item é marcado como concluído
    let atendimentoFinalizado = false;
    let atendimentoVoltouParaPagamento = false;
    if (status === 'concluido') {
      if (!tratamento) await gerarComissoesExecucaoItem(parseInt(itemId));

      // Auto-transição: se todos os itens do atendimento estão concluídos →
      //   - Se há itens adicionados em execução ainda não pagos → volta para 'aguardando_pagamento'
      //   - Caso contrário → 'finalizado'
      const contagem = await queryOne<{ total: number; concluidos: number; pendentes_pagamento: number }>(
        `SELECT COUNT(*) as total,
                SUM(CASE WHEN status = 'concluido' THEN 1 ELSE 0 END) as concluidos,
                SUM(CASE
                  WHEN adicionado_em_execucao = 1
                    AND COALESCE(valor_pago, 0) + 0.001 < COALESCE(valor_final, valor)
                  THEN 1 ELSE 0
                END) as pendentes_pagamento
         FROM itens_atendimento i WHERE i.atendimento_id = ? AND NOT ${await itemForaDaVisitaSql()}`,
        [parseInt(id)]
      );
      if (contagem && contagem.total > 0 && contagem.total === contagem.concluidos) {
        if (contagem.pendentes_pagamento > 0) {
          // Há procedimentos adicionados em execução que ainda precisam ser cobrados
          const res = await execute(
            `UPDATE atendimentos
             SET status = 'aguardando_pagamento',
                 liberado_por_id = NULL,
                 liberado_em = NULL
             WHERE id = ? AND status = 'em_execucao'`,
            [parseInt(id)]
          );
          atendimentoVoltouParaPagamento = res.changes > 0;
        } else {
          const finalizadoAt = nowUtcIso();
          const res = await execute(
            `UPDATE atendimentos SET status = 'finalizado', finalizado_at = ?
             WHERE id = ? AND status = 'em_execucao' AND ${await semPendenciaClinicaSql()}`,
            [finalizadoAt, parseInt(id)]
          );
          atendimentoFinalizado = res.changes > 0;
        }
      }
    }

    // Retorna item atualizado
    const atualizado = await queryOne<ItemAtendimento & { procedimento_nome: string; executor_nome: string | null; criado_por_nome: string | null }>(
      `SELECT 
        i.*,
        p.nome as procedimento_nome,
        u.nome as executor_nome,
        c.nome as criado_por_nome
      FROM itens_atendimento i
      INNER JOIN procedimentos p ON i.procedimento_id = p.id
      LEFT JOIN usuarios u ON i.executor_id = u.id
      LEFT JOIN usuarios c ON i.criado_por_id = c.id
      WHERE i.id = ?`,
      [parseInt(itemId)]
    );
    
    return NextResponse.json({
      ...atualizado,
      atendimento_finalizado: atendimentoFinalizado,
      atendimento_voltou_para_pagamento: atendimentoVoltouParaPagamento,
    });
  } catch (error) {
    console.error('Erro ao atualizar item:', error);
    return NextResponse.json(
      { error: 'Erro ao atualizar item' },
      { status: 500 }
    );
  }
});
