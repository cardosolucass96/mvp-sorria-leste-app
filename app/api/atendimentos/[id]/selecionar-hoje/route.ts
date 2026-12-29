import { AGENDAMENTO_VENCIDO_SQL } from '@/lib/helpers/pendenciasExecucao';
import { quitacaoSql } from '@/lib/helpers/quitacaoDinheiro';
import { temTermoOuDispensa, avisoTermo, termoOuDispensaSql } from '@/lib/helpers/termoExecucao';
import { anteriores, diaAnteriorValido, prepararAnteriores, vincularAnterior, comProntuario } from '@/lib/helpers/execucaoAnterior';
import { garantirProntuarioEvolucoesSchema } from '@/lib/helpers/garantirProntuarioEvolucoesSchema';
import { tratamentoDoCadastro } from '@/lib/helpers/sessoesCatalogo';
import { prepararRetornos } from '@/lib/helpers/retornosTratamento';
import { gravarTratamento, lerTratamento, rotulo, type Tratamento } from '@/lib/procedimentos/tratamentos';
import { validarExecutorClinico } from '@/app/api/atendimentos/_helpers';
import { atendimentoTemCreditoRastreado } from '@/modules/financeiro/server';
import { NextRequest, NextResponse } from 'next/server';
import { batch, query, queryOne } from '@/lib/db';
import { userHasAnyRole, withUnit, UnitAuthenticatedContext } from '@/lib/auth/middleware';
import { buscarEtapasComValor, roundMoney, somarAlocacoesAtivasDaEtapa } from '@/lib/helpers/pagamentoFlow';
import { itemForaDaVisitaSql } from '@/lib/helpers/itensOrcamento';
import { resolverExecutorDestinoId } from '@/lib/utils/destinoExecutor';
import { clinicDateTimeInputToUtcIso, getClinicDateKey, nowUtcIso } from '@/lib/time';

type DestinoStatus = 'fazer_hoje' | 'agendar' | 'pago_sem_data' | 'nao_pago_sem_data';
type AcaoFinal = 'liberar_execucao' | 'finalizar_continuacao';

interface AtendimentoRow {
  id: number;
  cliente_id: number;
  unidade_id: number;
  categoria_id: number | null;
  status: string;
}

interface ItemRow {
  programado?: number;
  id: number;
  atendimento_id: number;
  procedimento_id: number;
  executor_id: number | null;
  criado_por_id: number;
  valor: number;
  valor_original: number | null;
  valor_final: number | null;
  valor_pago: number;
  dentes: string | null;
  quantidade: number;
  group_id: string | null;
  dente_unico: string | null;
  observacoes: string | null;
  status: string;
  desconto_motivo?: string|null;
  etapa_modelo_id?: number | null;
  etapas_valores: string | null;
}

interface DestinoInput {
  realizado_em?: string;
  seguintes?: {dia:string;executor_id:number;nome:string}[];
  etapa_atual?:string;
  fases?: {nome:string;acao:'fazer_hoje'|'anterior'|'agendar'|'deixar_data_em_aberto';dia:string|null;executor_id:number|null}[];
  item_id: number;
  etapa_modelo_id?: number | null;
  destino_status: DestinoStatus;
  data_agendada?: string | null;
  executor_id?: number | null;
}

interface ItensHojeProjetadosResult {
  itensHoje: number;
}

interface CountResult {
  count: number;
}

function inferirStatusAgendamento(destino: DestinoStatus, dataAgendada?: string | null) {
  if (destino === 'agendar' && dataAgendada) return 'agendado';
  return 'pendente';
}

async function itemTemDependenciasQueBloqueiamExclusao(itemId: number): Promise<boolean> {
  const result = await queryOne<CountResult>(
    `SELECT (
       (SELECT COUNT(*) FROM comissoes WHERE item_atendimento_id = ?) +
       (SELECT COUNT(*) FROM prontuarios WHERE item_atendimento_id = ?) +
       (SELECT COUNT(*) FROM notas_execucao WHERE item_atendimento_id = ?) +
       (SELECT COUNT(*) FROM anexos_execucao WHERE item_atendimento_id = ?)
     ) AS count`,
    [itemId, itemId, itemId, itemId]
  );

  return Number(result?.count ?? 0) > 0;
}

function prepararAgendamentoFuturo({
  atendimento,
  item,
  etapaModeloId,
  itemAtendimentoOrigemId,
  executorId,
  dataAgendada,
  destinoStatus,
  valor,
  valorPago,
}: {
  atendimento: AtendimentoRow;
  item: ItemRow;
  etapaModeloId: number | null;
  itemAtendimentoOrigemId: number | null;
  executorId: number | null | undefined;
  dataAgendada?: string | null;
  destinoStatus: DestinoStatus;
  valor: number;
  valorPago: number;
}) {
  return {
    sql:
    `INSERT INTO agendamentos
      (cliente_id, atendimento_origem_id, procedimento_id, item_atendimento_origem_id, executor_id, data_agendada, status, etapa_modelo_id, pago, valor, valor_pago, unidade_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      atendimento.cliente_id,
      atendimento.id,
      item.procedimento_id,
      itemAtendimentoOrigemId,
      resolverExecutorDestinoId(executorId, item.executor_id),
      dataAgendada ?? null,
      inferirStatusAgendamento(destinoStatus, dataAgendada),
      etapaModeloId,
      valorPago >= valor ? 1 : 0,
      valor,
      valorPago,
      atendimento.unidade_id,
    ],
  };
}

export const POST = withUnit(async (request: NextRequest, context: UnitAuthenticatedContext) => {
  try {
    const comandos: Parameters<typeof batch>[0] = [];
    const adicionar = (sql: string, params: unknown[]) => comandos.push({ sql, params });
    const params = await context.params;
    const atendimentoId = parseInt(params!.id as string);
    const body = await request.json();
    const destinos = (body.destinos ?? []) as DestinoInput[];
    if (!Array.isArray(destinos) || destinos.length === 0) {
      return NextResponse.json({ error: 'destinos é obrigatório' }, { status: 400 });
    }

    // Só regravar os destinos que a recepção está definindo nesta visita.
    const manter: number[] = body.manter_agendamentos ?? [];
    if (!Array.isArray(manter) || manter.some(id => !Number.isSafeInteger(id) || id<=0 ||
        destinos.some(d=>d.item_id===id)) || new Set(manter).size!==manter.length)
      return NextResponse.json({error:'Confira os agendamentos a manter.'},{status:400});
    const destinosNormalizados = destinos.map((destino) => {
      const dataAgendadaUtc = clinicDateTimeInputToUtcIso(destino.data_agendada);
      if (destino.data_agendada && !dataAgendadaUtc) {
        throw new Error(`Data agendada inválida para o item ${destino.item_id}`);
      }

      return {
        ...destino,
        data_agendada: dataAgendadaUtc,
      };
    });
    const acaoFinal = (body.acao_final ?? 'liberar_execucao') as AcaoFinal;

    if (!['liberar_execucao', 'finalizar_continuacao'].includes(acaoFinal)) {
      return NextResponse.json({ error: 'acao_final inválida' }, { status: 400 });
    }

    const atendimento = await queryOne<AtendimentoRow>(
      'SELECT id, cliente_id, unidade_id, categoria_id, status FROM atendimentos WHERE id = ? AND unidade_id = ?',
      [atendimentoId, context.unidadeId]
    );

    if (!atendimento) {
      return NextResponse.json({ error: 'Atendimento não encontrado' }, { status: 404 });
    }

    if (atendimento.status !== 'aguardando_pagamento') {
      return NextResponse.json({ error: 'Atendimento não está em aguardando_pagamento' }, { status: 400 });
    }

    if(destinosNormalizados.some(d=>d.seguintes!==undefined && (!Array.isArray(d.seguintes)||!d.realizado_em))) {
      return NextResponse.json({error:'Confira as datas das etapas anteriores.'},{status:400});
    }
    const retro = destinosNormalizados.filter(d=>d.realizado_em !== undefined);
    const sequencias=destinosNormalizados.filter(d=>d.realizado_em!==undefined || d.fases!==undefined);
    const idsSequencias=sequencias.map(d=>d.item_id);
    const retroIds = retro.map(d=>d.item_id);
    if(sequencias.some(d=>d.fases!==undefined && (!Array.isArray(d.fases) || d.seguintes || d.etapa_modelo_id!=null ||
      destinos.filter(x=>x.item_id===d.item_id).length!==1 || !['agendar','pago_sem_data','fazer_hoje'].includes(d.destino_status) ||
      (d.destino_status==='agendar' && !d.data_agendada)))) return NextResponse.json({error:'Confira os destinos das etapas.'},{status:400});
    if (retro.length) {
      if (!userHasAnyRole(context.user,['admin','atendente'])) return NextResponse.json({error:'Apenas a recepção ou administração pode encaminhar uma execução anterior.'},{status:403});
      if (acaoFinal !== 'liberar_execucao' || retro.some(d=>!diaAnteriorValido(d.realizado_em) ||
          !Number.isSafeInteger(d.executor_id) || !d.executor_id || d.etapa_modelo_id != null || d.data_agendada ||
          d.destino_status!=='fazer_hoje' || destinos.filter(x=>x.item_id===d.item_id).length!==1)) {
        return NextResponse.json({error:'Informe uma data anterior a hoje e o dentista responsável por cada procedimento.'},{status:400});
      }
    }
    if (manter.length) {
      const vinculados = await queryOne<{n:number}>(`SELECT COUNT(*) n FROM itens_atendimento i
        WHERE i.atendimento_id=? AND i.id IN (SELECT value FROM json_each(?))
        AND i.status IN ('pago','pendente') AND NOT ${await itemForaDaVisitaSql()}
        AND i.valor_pago+0.001>=coalesce(i.valor_final,i.valor)
        AND EXISTS(SELECT 1 FROM agendamentos g WHERE g.item_atendimento_origem_id=i.id
          AND g.atendimento_origem_id=i.atendimento_id AND g.unidade_id=? AND g.cliente_id=?
          AND g.procedimento_id=i.procedimento_id AND g.status IN ('pendente','agendado')
          AND g.data_agendada IS NOT NULL AND g.atendimento_sessao_id IS NULL)`,
        [atendimentoId,JSON.stringify(manter),context.unidadeId,atendimento.cliente_id]);
      if(vinculados?.n!==manter.length) return NextResponse.json({error:'A agenda mudou. Atualize o atendimento e confira os horários.'},{status:409});
    }
    const historicoRastreado = await atendimentoTemCreditoRastreado(atendimentoId);
    if (historicoRastreado && acaoFinal === 'liberar_execucao') {
      const sessoes = await queryOne<{ id: number }>(`SELECT i.id FROM itens_atendimento i
        JOIN procedimento_etapas_modelo e ON e.procedimento_id=i.procedimento_id
        WHERE i.atendimento_id=? AND i.status<>'concluido' AND i.id NOT IN (SELECT value FROM json_each(?)) AND NOT (COALESCE(i.etapas_valores,'') LIKE '{"tratamento":%') AND NOT ${await itemForaDaVisitaSql()} LIMIT 1`, [atendimentoId,JSON.stringify([...idsSequencias,...manter])]);
      if (sessoes) return NextResponse.json({ error: 'Não é possível dividir um procedimento com histórico financeiro vinculado. Preserve o procedimento original.' }, { status: 409 });
    }

    adicionar(`DELETE FROM itens_atendimento_destinos
      WHERE atendimento_id = ? AND (etapa_modelo_id IS NOT NULL OR destino_status <> 'nao_pago_sem_data')
      AND item_atendimento_id IN (SELECT value FROM json_each(?))
      AND item_atendimento_id NOT IN (SELECT id FROM itens_atendimento WHERE atendimento_id=? AND status='concluido')`,
      [atendimentoId, JSON.stringify(destinosNormalizados.map(d=>d.item_id)),atendimentoId]);

    for (const destino of destinosNormalizados) {
      adicionar(
        `INSERT INTO itens_atendimento_destinos
          (atendimento_id, item_atendimento_id, etapa_modelo_id, destino_status, data_agendada, executor_id)
         SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
            SELECT 1 FROM itens_atendimento WHERE id=? AND status='concluido')`,
        [
          atendimentoId,
          destino.item_id,
          destino.etapa_modelo_id ?? null,
          destino.destino_status,
          destino.data_agendada ?? null,
          destino.executor_id ?? null,
          destino.item_id,
        ]
      );
    }

    const cobertura = await quitacaoSql();
    const itens = await query<ItemRow>(
      `SELECT i.*${cobertura==='0'?'':`, ${cobertura} AS programado`} FROM itens_atendimento i WHERE i.atendimento_id = ?
        AND NOT ${await itemForaDaVisitaSql()} ORDER BY i.id ASC`,
      [atendimentoId]
    );
    if (itens.some(i => i.programado && destinosNormalizados.some(d => d.item_id===i.id &&
        (d.destino_status!=='fazer_hoje' || d.realizado_em)))) {
      return NextResponse.json({error:'Para uma quitação programada, libere a execução de hoje ou receba o saldo antes de alterar o destino.'},{status:409});
    }
    if (destinosNormalizados.some(destino => !itens.some(item => item.id === destino.item_id))) {
      return NextResponse.json({ error: 'Procedimento não pertence a este atendimento' }, { status: 400 });
    }
    const anterioresAtivos = await anteriores(itens.filter(i=>i.status!=='concluido').map(i=>i.id));
    if (anterioresAtivos.size) return NextResponse.json({error:'Já existe execução anterior aguardando prontuário. Retome a execução original.'},{status:409});
    let agendamentosCriados = 0;
    if (sequencias.length) {
      if(!userHasAnyRole(context.user,['admin','atendente'])) return NextResponse.json({error:'Apenas a recepção ou administração pode alterar o destino das etapas.'},{status:403});
      if(retro.length) await prepararAnteriores();
      else await garantirProntuarioEvolucoesSchema();
      if(sequencias.some(d=>d.fases)) await prepararRetornos();
      // Só a escolha explícita de realização anterior substitui uma reserva vencida.
      // Nunca substituir horários de hoje ou futuros, sessões abertas ou pagamentos da Agenda.
      const vencido=AGENDAMENTO_VENCIDO_SQL.replaceAll('ag.', 'g.');
      const podeSubstituir=`((g.status='pendente' AND g.data_agendada IS NULL)
        OR (i.id IN (SELECT value FROM json_each(?)) AND ${vencido}))
        AND g.tipo='procedimento' AND g.atendimento_sessao_id IS NULL
        AND g.atendimento_origem_id=? AND g.cliente_id=? AND g.unidade_id=?
        AND g.procedimento_id=i.procedimento_id AND g.item_atendimento_origem_id=i.id
        AND NOT EXISTS(SELECT 1 FROM pagamentos_alocacoes pa WHERE pa.agendamento_id=g.id)
        AND NOT EXISTS(SELECT 1 FROM itens_atendimento j WHERE j.origem_agendamento_id=g.id)`;
      const escopo=[JSON.stringify(retroIds),atendimentoId,atendimento.cliente_id,context.unidadeId];
      const ids=JSON.stringify(idsSequencias);
      const conflito=await queryOne<{id:number;data_agendada:string|null;status:string}>(`
        SELECT g.id,g.data_agendada,g.status FROM agendamentos g
        JOIN itens_atendimento i ON i.id=g.item_atendimento_origem_id
        WHERE i.id IN (SELECT value FROM json_each(?)) AND g.status IN ('pendente','agendado')
          AND COALESCE((${podeSubstituir}),0)=0 ORDER BY g.id LIMIT 1`,[ids,...escopo]);
      if(conflito) return NextResponse.json({error:conflito.data_agendada || conflito.status==='agendado'
        ? 'Há um horário reservado para esse procedimento. Confira a Agenda antes de alterar as etapas.'
        : 'Há um agendamento com outro vínculo. Confira a Agenda antes de alterar as etapas.'},{status:409});
      const ficha=await queryOne<{id:number}>(`SELECT i.id FROM itens_atendimento i
        WHERE i.id IN (SELECT value FROM json_each(?)) AND (i.concluido_at IS NOT NULL OR EXISTS(
          SELECT 1 FROM prontuario_evolucao_itens pe WHERE pe.item_atendimento_id=i.id)) LIMIT 1`,[ids]);
      if(ficha) return NextResponse.json({error:'Há uma etapa com prontuário ou conclusão registrada. Confira a execução antes de continuar.'},{status:409});
      // O CHECK em vincularAnterior revalida a ausência de conflitos dentro do lote.
      adicionar(`UPDATE agendamentos AS g SET status='cancelado',motivo_cancelamento=CASE WHEN g.data_agendada IS NULL THEN 'Previsão substituída pela seleção de etapas do atendimento' ELSE 'Reserva vencida substituída por Realizado anteriormente' END,updated_at=?
        WHERE g.item_atendimento_origem_id IN (SELECT value FROM json_each(?))
          AND EXISTS(SELECT 1 FROM itens_atendimento i WHERE i.id=g.item_atendimento_origem_id AND ${podeSubstituir})`,
        [nowUtcIso(),ids,...escopo]);
      for (const d of sequencias) {
        const item=itens.find(i=>i.id===d.item_id)!;
        if (!['pago','pendente'].includes(item.status) || (!item.programado && item.valor_pago+0.001 < (item.valor_final??item.valor))) {
          return NextResponse.json({error:'Realizado anteriormente exige o procedimento integralmente quitado e ainda não concluído.'},{status:409});
        }
        const vinculo=!d.executor_id || await queryOne<{id:number}>('SELECT id FROM usuario_unidades WHERE usuario_id=? AND unidade_id=?',[d.executor_id,context.unidadeId]);
        if (!vinculo) return NextResponse.json({error:'Selecione um dentista desta unidade.'},{status:400});
        const seguintes=d.fases??d.seguintes?.map(e=>({...e,acao:'anterior' as const}))??[];
        let t=lerTratamento(item.etapas_valores);
        if(!t && !item.etapa_modelo_id){
          const proc=await queryOne<{id:number;nome:string}>('SELECT id,nome FROM procedimentos WHERE id=?',[item.procedimento_id]);
          if(proc) t=await tratamentoDoCadastro(proc);
        }
        const nomes=t ? (t.numero===0?[t.montagem||'Montagem do aparelho',...t.etapas]:t.etapas.slice(t.numero-1)) : [];
        if((d.fases && (d.fases.length!==nomes.length-1 || d.etapa_atual!==nomes[0])) || (d.etapa_atual && d.etapa_atual!==nomes[0]) || (seguintes.length && (!t || t.legado || seguintes.length>=nomes.length))) {
          return NextResponse.json({error:'As etapas mudaram. Atualize o atendimento.'},{status:409});
        }
        if(t){
          const proc=await queryOne<{categoria_id:number|null}>('SELECT categoria_id FROM procedimentos WHERE id=?',[item.procedimento_id]);
          const registro=nowUtcIso();
          const historico:NonNullable<Tratamento['historico']>=[];
          const programadas:Record<number,string>={};
          let ultima=d.realizado_em??d.data_agendada??'';
          let aceitaAnterior=!!d.realizado_em;
          let futura=d.destino_status!=='fazer_hoje';
          const invalido=()=>NextResponse.json({error:'Confira a ordem das etapas, as datas e os dentistas.'},{status:400});
          for(const [idx,e] of seguintes.entries()){
            if(!e || e.nome!==nomes[idx+1]) return invalido();
            if(e.executor_id!=null && (!Number.isSafeInteger(e.executor_id) ||
              !await queryOne('SELECT id FROM usuario_unidades WHERE usuario_id=? AND unidade_id=?',[e.executor_id,context.unidadeId]) ||
              ['invalid','not_found'].includes(String(await validarExecutorClinico(e.executor_id,proc?.categoria_id??atendimento.categoria_id))))) return invalido();
            if(e.acao==='anterior'){
              if(!aceitaAnterior || !diaAnteriorValido(e.dia) || e.dia<ultima || !e.executor_id) return invalido();
              ultima=e.dia;
            } else aceitaAnterior=false;
            if(e.acao==='anterior' || e.acao==='fazer_hoje'){
              if(futura || (e.acao==='fazer_hoje' && e.dia!=null)) return invalido();
              historico.push({dia:e.dia??null,executor_id:e.executor_id??null,autor:context.user.sub,registro});
            } else {
              futura=true;
              if(e.acao==='deixar_data_em_aberto') continue;
              if(e.acao!=='agendar' || typeof e.dia!=='string' || e.dia.slice(0,10)<getClinicDateKey()) return invalido();
              const data=clinicDateTimeInputToUtcIso(e.dia);
              if(!data || data<ultima) return invalido();
              ultima=data;
              programadas[t.numero+idx+1]=data;
            }
          }
          const plano={...t,historico,programadas};
          const roteiro=gravarTratamento(plano);
          for(const [idx,e] of seguintes.entries()){
            if(e.acao!=='agendar') continue;
            agendamentosCriados++;
            const numero=t.numero+idx+1;
            const proxima={...plano,numero,raiz:t.raiz??item.id,historico:[]};
            adicionar(`INSERT INTO agendamentos(cliente_id,unidade_id,atendimento_origem_id,procedimento_id,observacoes,pago,valor,valor_pago,status,data_agendada,executor_id)
              VALUES(?,?,?,?,?,1,0,0,'agendado',?,?)`,[atendimento.cliente_id,context.unidadeId,atendimentoId,item.procedimento_id,rotulo(proxima),programadas[numero],e.executor_id??null]);
            adicionar('INSERT INTO tratamento_retornos(agendamento_id,raiz,numero,roteiro) VALUES(last_insert_rowid(),?,?,?)',
              [proxima.raiz,numero,gravarTratamento(proxima).etapas_valores]);
          }
          const salvo=item.etapas_valores && !lerTratamento(item.etapas_valores)
            ? JSON.stringify({...JSON.parse(roteiro.etapas_valores!),valoresAnteriores:item.etapas_valores})
            : roteiro.etapas_valores;
          item.etapas_valores=salvo;
          adicionar(`UPDATE itens_atendimento SET etapa_label=?,etapas_valores=? WHERE id=?`,[roteiro.etapa_label,salvo,item.id]);
        }
        if(d.realizado_em) comandos.push(vincularAnterior(item.id,atendimentoId,context.unidadeId,d.realizado_em!,d.executor_id!,context.user.sub,nowUtcIso()));
        if (!item.programado) adicionar("UPDATE itens_atendimento SET status='pago' WHERE id=?",[item.id]);
      }
    }
    for (const destino of destinosNormalizados) {
      if (destino.destino_status === 'nao_pago_sem_data'
        && itens.some(item => item.id === destino.item_id
          && ((item.status === 'pago' && !item.valor_pago) || item.valor_pago >= (item.valor_final ?? item.valor)))) {
        return NextResponse.json({ error: 'Procedimentos marcados como pagos não podem ir para orçamento em aberto.' }, { status: 409 });
      }
      if (typeof destino.executor_id !== 'number' || !Number.isFinite(destino.executor_id)) continue;
      const item = itens.find(item => item.id === destino.item_id)!;
      const procedimento = await queryOne<{ categoria_id: number | null }>(
        'SELECT categoria_id FROM procedimentos WHERE id = ?', [item.procedimento_id]
      );
      const validacaoExecutor = await validarExecutorClinico(destino.executor_id, procedimento?.categoria_id ?? atendimento.categoria_id);
      if (validacaoExecutor === 'not_found') {
        return NextResponse.json({ error: 'Executor não encontrado' }, { status: 404 });
      }
      if (validacaoExecutor === 'invalid') {
        return NextResponse.json({ error: 'Executor não tem permissão para a categoria do procedimento' }, { status: 400 });
      }
    }
    const destinosPorItem = new Map<number, DestinoInput[]>();
    for (const destino of destinosNormalizados) {
      const atual = destinosPorItem.get(destino.item_id) ?? [];
      atual.push(destino);
      destinosPorItem.set(destino.item_id, atual);
    }

    const calcularItensHojeProjetados = async (): Promise<ItensHojeProjetadosResult> => {
      let itensHojeProjetados = 0;

      for (const item of itens) {
        if (item.status === 'concluido' || manter.includes(item.id)) continue;
        const destinosItem = destinosPorItem.get(item.id) ?? [];
        const temEtapas = !retroIds.includes(item.id) && !lerTratamento(item.etapas_valores) && !!(await queryOne<{ count: number }>(
          'SELECT COUNT(*) as count FROM procedimento_etapas_modelo WHERE procedimento_id = ?',
          [item.procedimento_id]
        ))?.count;

        if (!temEtapas) {
          const destino = destinosItem[0];
          if (!destino || destino.destino_status === 'fazer_hoje') {
            itensHojeProjetados += 1;
          }
          continue;
        }

        const etapas = await buscarEtapasComValor(item);
        if (etapas.length === 0) {
          itensHojeProjetados += 1;
          continue;
        }

        const destinoPorEtapa = new Map<number, DestinoInput>(
          destinosItem
            .filter((destino) => destino.etapa_modelo_id != null)
            .map((destino) => [Number(destino.etapa_modelo_id), destino])
        );

        for (const etapa of etapas) {
          const destino = destinoPorEtapa.get(etapa.id);
          if (!destino || destino.destino_status === 'fazer_hoje') {
            itensHojeProjetados += 1;
          }
        }
      }

      return { itensHoje: itensHojeProjetados };
    };

    const { itensHoje: itensHojeProjetados } = await calcularItensHojeProjetados();
    if (acaoFinal === 'finalizar_continuacao' && itensHojeProjetados > 0) {
      return NextResponse.json(
        { error: 'Não é possível finalizar como continuação enquanto houver procedimento previsto para hoje' },
        { status: 400 }
      );
    }

    let itensHoje = 0;
    const preservarItensOriginais = acaoFinal === 'finalizar_continuacao' || historicoRastreado;

    for (const item of itens) {
      if (item.status === 'concluido' || manter.includes(item.id)) continue;
      const destinosItem = destinosPorItem.get(item.id) ?? [];
      const temEtapas = !retroIds.includes(item.id) && !lerTratamento(item.etapas_valores) && !!(await queryOne<{ count: number }>(
        'SELECT COUNT(*) as count FROM procedimento_etapas_modelo WHERE procedimento_id = ?',
        [item.procedimento_id]
      ))?.count;

      if (!temEtapas) {
        const destino = destinosItem[0];
        if (!destino || destino.destino_status === 'fazer_hoje') {
          if (destino && destino.executor_id !== undefined && (destino.executor_id ?? null) !== (item.executor_id ?? null)) {
            adicionar(
              'UPDATE itens_atendimento SET executor_id = ? WHERE id = ?',
              [destino.executor_id ?? null, item.id]
            );
          }
          itensHoje += 1;
          continue;
        }

        const executorDestinoId = resolverExecutorDestinoId(destino.executor_id, item.executor_id);
        if (
          preservarItensOriginais &&
          destino.executor_id !== undefined &&
          executorDestinoId !== (item.executor_id ?? null)
        ) {
          adicionar(
            'UPDATE itens_atendimento SET executor_id = ? WHERE id = ?',
            [executorDestinoId, item.id]
          );
        }

        // Um agendamento sem vínculo perderia a marca de pago de um item com saldo divergente.
        const preservarItemOrigem = item.desconto_motivo==='Bônus do avaliador' || !!lerTratamento(item.etapas_valores) || preservarItensOriginais
          || (item.status === 'pago' && item.valor_pago < (item.valor_final ?? item.valor))
          || await itemTemDependenciasQueBloqueiamExclusao(item.id);
        comandos.push(prepararAgendamentoFuturo({
          atendimento,
          item,
          etapaModeloId: null,
          itemAtendimentoOrigemId: preservarItemOrigem ? item.id : null,
          executorId: destino.executor_id,
          dataAgendada: destino.data_agendada,
          destinoStatus: destino.destino_status,
          valor: roundMoney(item.valor_final ?? item.valor),
          valorPago: roundMoney(item.valor_pago),
        }));
        agendamentosCriados += 1;

        if (preservarItemOrigem) {
          continue;
        }

        adicionar(
          `UPDATE pagamentos_alocacoes
           SET agendamento_id = last_insert_rowid(), item_atendimento_id = NULL
           WHERE item_atendimento_id = ? AND (etapa_modelo_id IS NULL OR etapa_modelo_id = 0)`,
          [item.id]
        );
        adicionar('DELETE FROM itens_atendimento_destinos WHERE item_atendimento_id = ?', [item.id]);
        adicionar('DELETE FROM itens_atendimento WHERE id = ?', [item.id]);
        continue;
      }

      const etapas = await buscarEtapasComValor(item);
      if (etapas.length === 0) {
        itensHoje += 1;
        continue;
      }

      const destinoPorEtapa = new Map<number, DestinoInput>(
        destinosItem
          .filter(destino => destino.etapa_modelo_id != null)
          .map(destino => [Number(destino.etapa_modelo_id), destino])
      );

      for (const etapa of etapas) {
        const destino = destinoPorEtapa.get(etapa.id);
        const valorEtapa = roundMoney(etapa.valor ?? 0);
        const valorPagoEtapa = await somarAlocacoesAtivasDaEtapa(item.id, etapa.id);

        if (!destino || destino.destino_status === 'fazer_hoje') {
          adicionar(
            `INSERT INTO itens_atendimento
              (atendimento_id, procedimento_id, executor_id, criado_por_id, valor, valor_original, valor_final, desconto_valor, valor_pago, dentes, quantidade, group_id, dente_unico, observacoes, status, etapa_modelo_id, etapa_label)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              atendimentoId,
              item.procedimento_id,
              resolverExecutorDestinoId(destino?.executor_id, item.executor_id),
              item.criado_por_id,
              valorEtapa,
              valorEtapa,
              valorEtapa,
              valorPagoEtapa,
              item.dentes,
              item.quantidade,
              item.group_id,
              item.dente_unico,
              item.observacoes,
              valorPagoEtapa >= valorEtapa ? 'pago' : 'pendente',
              etapa.id,
              etapa.nome,
            ]
          );
          adicionar(
            `UPDATE pagamentos_alocacoes
             SET item_atendimento_id = last_insert_rowid()
             WHERE item_atendimento_id = ? AND etapa_modelo_id = ?`,
            [item.id, etapa.id]
          );
          itensHoje += 1;
          continue;
        }

        if (!preservarItensOriginais && item.status === 'pago' && valorPagoEtapa < valorEtapa) {
          return NextResponse.json({
            error: 'Revise o saldo da etapa antes de separar este procedimento marcado como pago.',
          }, { status: 409 });
        }
        comandos.push(prepararAgendamentoFuturo({
          atendimento,
          item,
          etapaModeloId: etapa.id,
          itemAtendimentoOrigemId: preservarItensOriginais ? item.id : null,
          executorId: destino.executor_id,
          dataAgendada: destino.data_agendada,
          destinoStatus: destino.destino_status,
          valor: valorEtapa,
          valorPago: valorPagoEtapa,
        }));
        agendamentosCriados += 1;

        if (preservarItensOriginais) {
          continue;
        }

        adicionar(
          `UPDATE pagamentos_alocacoes
           SET agendamento_id = last_insert_rowid(), item_atendimento_id = NULL
           WHERE item_atendimento_id = ? AND etapa_modelo_id = ?`,
          [item.id, etapa.id]
        );
      }

      if (preservarItensOriginais) {
        continue;
      }

      adicionar('DELETE FROM itens_atendimento_destinos WHERE item_atendimento_id = ?', [item.id]);
      adicionar('DELETE FROM itens_atendimento WHERE id = ?', [item.id]);
    }

    if (acaoFinal === 'finalizar_continuacao') {
      await garantirProntuarioEvolucoesSchema();
      const semFicha = await queryOne<{id:number}>(`SELECT i.id FROM itens_atendimento i WHERE i.atendimento_id=?
        AND (i.status='executando' OR (i.status='concluido' AND NOT ${comProntuario})) LIMIT 1`,[atendimentoId]);
      if (semFicha) return NextResponse.json({error:'Há procedimento sem prontuário.'},{status:409});
      const finalizadoAt = nowUtcIso();
      adicionar(
        `UPDATE atendimentos
         SET status = 'finalizado',
             finalizado_at = ?,
             motivo_saida = 'continuacao',
             liberado_por_id = NULL,
             liberado_em = NULL
         WHERE id = ? AND unidade_id = ?`,
        [finalizadoAt, atendimentoId, context.unidadeId]
      );
    }

    if (acaoFinal === 'liberar_execucao' && (retro.length || itensHojeProjetados) && !await temTermoOuDispensa(atendimentoId)) {
      return NextResponse.json({ error: avisoTermo }, { status: 409 });
    }

    if (retro.length) {
      // Nunca liberar um item da visita com saldo. A restrição CHECK desfaz o lote inteiro.
      adicionar(`UPDATE execucoes_anteriores SET valido=NOT EXISTS (
        SELECT 1 FROM itens_atendimento i WHERE i.atendimento_id=? AND NOT ${await itemForaDaVisitaSql()}
        AND NOT ${await quitacaoSql()} AND i.valor_pago+0.001 < COALESCE(i.valor_final,i.valor)
      ) AND EXISTS (SELECT 1 FROM atendimentos WHERE id=? AND unidade_id=?
        AND status='aguardando_pagamento' AND ${await termoOuDispensaSql()})
        WHERE item_id=?`,[atendimentoId,atendimentoId,context.unidadeId,retroIds[0]]);
      adicionar(`UPDATE atendimentos SET status='em_execucao',liberado_por_id=?,liberado_em=?
        WHERE id=? AND unidade_id=? AND status='aguardando_pagamento' AND ${await termoOuDispensaSql()}`,[context.user.sub,nowUtcIso(),atendimentoId,context.unidadeId]);
    }
    await batch(comandos);

    return NextResponse.json({
      agendamentos_criados: agendamentosCriados,
      itens_hoje: itensHoje,
      status_final: acaoFinal === 'finalizar_continuacao' ? 'finalizado' : retro.length ? 'em_execucao' : atendimento.status,
    });
  } catch (error) {
    if (/valido\s*=\s*1|execucoes_anteriores/i.test(String(error))) return NextResponse.json({error:'Confira a quitação, os agendamentos ativos e se já há execução ou prontuário vinculado.'},{status:409});
    console.error('Erro ao selecionar procedimentos:', error);
    const msg = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: `Erro ao processar seleção: ${msg}` }, { status: 500 });
  }
});
