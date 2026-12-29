import 'server-only';
import { batch, query, queryOne } from '@/lib/db';
import { gravarTratamento } from '@/lib/procedimentos/tratamentos';
import { prepararTrocas } from './troca-procedimento';

import { escopoAutorizado, resumo } from './escopo-conciliacao';
function retrato(tabelas: Set<string>) {
  const bloqueios = [
    ['execucoes_anteriores', 'item_id'],
    ['quitacoes_dinheiro', 'item_id'],
    ['financeiro_itens', 'item_id'],
    ['financeiro_desistencias', 'item_id'],
    ['notas_execucao', 'item_atendimento_id'],
    ['prontuario_evolucao_itens', 'item_atendimento_id'],
  ]
    .filter(([t]) => tabelas.has(t))
    .map(([t, c]) => 'EXISTS(SELECT 1 FROM ' + t + ' WHERE ' + c + ' IN (SELECT id FROM itens))');
  if (tabelas.has('financeiro_contas'))
    bloqueios.push('EXISTS(SELECT 1 FROM financeiro_contas WHERE cliente_id=a.cliente_id)');
  return `WITH alvo AS (SELECT * FROM atendimentos WHERE id=? AND cliente_id=? AND unidade_id=?),
  itens AS (SELECT i.*,p.nome,p.tem_etapas FROM itens_atendimento i JOIN procedimentos p ON p.id=i.procedimento_id WHERE i.atendimento_id=(SELECT id FROM alvo)),
  pg AS (SELECT * FROM pagamentos WHERE atendimento_id=(SELECT id FROM alvo))
  SELECT json_object(
    'status',a.status,'fim',a.finalizado_at,
    'saldo',(SELECT saldo FROM saldo_clientes WHERE cliente_id=a.cliente_id),
    'mov',json((SELECT json_group_array(json_array(id,item_atendimento_id,tipo,valor,saldo_anterior,saldo_novo,created_at)) FROM movimentacoes_saldo WHERE cliente_id=a.cliente_id)),
    'itens',json((SELECT json_group_array(json_array(id,procedimento_id,nome,coalesce(valor_final,valor),valor_pago,status,etapa_label,etapas_valores,criado_por_id,tem_etapas)) FROM itens)),
    'etapas',json((SELECT json_group_array(nome) FROM (SELECT nome FROM procedimento_etapas_modelo WHERE procedimento_id=(SELECT procedimento_id FROM itens ORDER BY id LIMIT 1) ORDER BY ordem,id))),
    'pag',json((SELECT json_group_array(json_array(id,metodo,valor,cancelado,created_at,pagamento_grupo_id,motivo_cancelamento,forma_pagamento_subgrupo_snapshot)) FROM pg)),
    'aloc',json((SELECT json_group_array(json_array(id,pagamento_id,item_atendimento_id,valor_alocado,etapa_modelo_id,agendamento_id,criado_por_id,percentual_comissao,origem_comissao)) FROM pagamentos_alocacoes WHERE pagamento_id IN (SELECT id FROM pg) OR item_atendimento_id IN (SELECT id FROM itens))),
    'destinos',json((SELECT json_group_array(json_array(id,item_atendimento_id,destino_status,etapa_modelo_id,data_agendada)) FROM itens_atendimento_destinos WHERE atendimento_id=a.id)),
    'bloqueado',(${bloqueios.join(' OR ') || '0'}
      OR EXISTS(SELECT 1 FROM itens WHERE concluido_at IS NOT NULL OR origem_agendamento_id IS NOT NULL OR adicionado_em_execucao=1)
      OR EXISTS(SELECT 1 FROM comissoes WHERE atendimento_id=a.id)
      OR EXISTS(SELECT 1 FROM atendimentos WHERE cliente_id=a.cliente_id AND unidade_id=a.unidade_id AND id<>a.id AND status NOT IN ('finalizado','encerrado'))
      OR EXISTS(SELECT 1 FROM pagamentos WHERE pagamento_grupo_id IN (SELECT pagamento_grupo_id FROM pg) AND atendimento_id<>a.id)
      OR EXISTS(SELECT 1 FROM pagamentos_grupos WHERE id IN (SELECT pagamento_grupo_id FROM pg) AND (atendimento_id<>a.id OR cancelado<>1))
      OR EXISTS(SELECT 1 FROM agendamentos ag WHERE ag.item_atendimento_origem_id IN (SELECT id FROM itens) AND ag.status<>'cancelado' AND NOT
        (ag.status='pendente' AND ag.data_agendada IS NULL AND ag.atendimento_sessao_id IS NULL AND ag.cliente_id=a.cliente_id AND ag.atendimento_origem_id=a.id AND ag.unidade_id=a.unidade_id AND ag.tipo='procedimento'
         AND coalesce(ag.valor_pago,0)=0 AND coalesce(ag.pago,0)=0 AND NOT EXISTS(SELECT 1 FROM pagamentos_alocacoes WHERE agendamento_id=ag.id) AND NOT EXISTS(SELECT 1 FROM itens_atendimento WHERE origem_agendamento_id=ag.id))))
  ) AS dados FROM alvo a`;
}

type Retrato = {
  status: string;
  saldo: number;
  bloqueado: number;
  etapas: string[];
  itens: [number, number, string, number, number, string, string | null, string | null, number, number][];
  mov: [number, number, string, number, number, number, string][];
  pag: [number, string, number, number, string, number | null, string, string][];
  aloc: [number, number, number, number, number | null, number | null][];
  destinos: [number, number, string, number | null, string | null][];
};

export function validarRetrato(r: Retrato, ids: number[]) {
  if (r.status !== 'finalizado' || r.bloqueado)
    return 'Confira a situação clínica, a agenda e o histórico financeiro.';
  if (
    r.itens.length !== 5 ||
    r.itens.some(
      (i) =>
        i[1] !== r.itens[0][1] ||
        i[2] !== 'Prótese Total' ||
        i[4] !== 0 ||
        !['pendente', 'pago'].includes(i[5]) ||
        i[8] !== r.itens[0][8],
    ) ||
    r.itens
      .map((i) => i[3])
      .sort()
      .join() !== '200,200,250,650,650' ||
    r.itens.filter((i) => !i[6] && i[3] === 650).length !== 2
  )
    return 'Confira os itens de prótese.';
  if (!r.itens[0][9] || r.etapas.length < 2 || !r.etapas.every(Boolean))
    return 'Confira as sessões do catálogo.';
  if (
    r.saldo !== 650 ||
    r.mov.length !== 1 ||
    !r.itens.some((i) => i[0] === r.mov[0][1]) ||
    r.mov[0].slice(2, 6).join() !== 'estorno,650,0,650' ||
    !r.mov[0][6].startsWith('2026-12-29')
  )
    return 'Confira o crédito legado.';
  if (
    r.pag.length !== 2 ||
    r.pag.some(
      (p) =>
        p[3] !== 1 ||
        !p[4].startsWith('2026-10-06') ||
        !(
          (p[0] === ids[2] && p[1] === 'cartao_credito' && p[2] === 800) ||
          (p[0] === ids[3] && p[1] === 'pix' && p[2] === 500)
        ),
    )
  )
    return 'Confira os pagamentos de origem.';
  if (
    r.aloc.some(
      (l) =>
        !r.pag.some((p) => p[0] === l[1]) ||
        !r.itens.some((i) => i[0] === l[2]) ||
        l[5] !== null ||
        l[3] <= 0,
    ) ||
    r.pag.some((p) => {
      const linhas = r.aloc.filter((l) => l[1] === p[0]);
      return linhas.length && Math.round(linhas.reduce((n, l) => n + l[3], 0) * 100) !== p[2] * 100;
    })
  )
    return 'Confira as alocações de origem.';
  if (r.destinos.some((d) => d[4] || !['nao_pago_sem_data', 'indefinido', 'pago_sem_data'].includes(d[2])))
    return 'Confira os destinos das etapas.';
  return null;
}

export async function conciliarProtese(ids: number[], unidade: number, autor: number, versao?: string) {
  if (!(await escopoAutorizado(ids))) return { error: 'Fora do escopo autorizado.' };
  const [cliente, at] = ids;
  const tabelas = new Set(
    (await query<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'")).map((t) => t.name),
  );
  const sql = retrato(tabelas);
  const params = [at, cliente, unidade];
  const row = await queryOne<{ dados: string }>(sql, params);
  if (!row) return { error: 'Selecione a unidade de origem.' };
  const r: Retrato = JSON.parse(row.dados);
  const error = validarRetrato(r, ids);
  if (error) {
    const itens = r.itens.map((i) => [i[0], i[1], i[3], i[4], i[5]].join('/')).join(', ');
    const alocacoes = r.aloc.map((l) => l.slice(1, 4).join('/')).join(', ');
    return {
      error: [
        error,
        r.status,
        itens,
        'Alocações (pagamento/item/valor)',
        alocacoes || 'nenhuma',
        'Sessões',
        r.etapas.join(' → ') || 'nenhuma',
        'Destinos',
        r.destinos.map((d) => d[2]).join(', ') || 'nenhum',
      ].join(' · '),
    };
  }
  const atual = await resumo(row.dados);
  const destino = r.itens.filter((i) => !i[6] && i[3] === 650).sort((a, b) => a[0] - b[0])[0][0];
  if (versao === undefined) return { versao: atual, etapas: r.etapas, at };
  if (versao !== atual) return { error: 'A ficha mudou. Consulte novamente.' };
  await prepararTrocas();
  const roteiro = gravarTratamento({ tipo: 'entrega', numero: 1, etapas: r.etapas });
  const chave = 'conciliar-protese:' + at;
  const operacao = crypto.randomUUID();
  const lote: Parameters<typeof batch>[0] = [
    // A restrição CHECK de financeiro_operacoes aborta todo o lote em caso de concorrência.
    {
      sql: `INSERT INTO financeiro_operacoes(id,chave,assinatura,tipo,cliente_id,resposta,status,validado)
      VALUES (?,?,?,'conciliacao_protese',?,?,200,CASE WHEN (?)=(${sql})
      AND NOT EXISTS(SELECT 1 FROM financeiro_contas WHERE cliente_id=?)
      AND NOT EXISTS(SELECT 1 FROM financeiro_itens WHERE item_id IN (SELECT id FROM itens_atendimento WHERE atendimento_id=?))
      THEN 1 ELSE 0 END)`,
      params: [
        operacao,
        chave,
        atual,
        cliente,
        JSON.stringify({ autor, destino, antes: r }),
        row.dados,
        ...params,
        cliente,
        at,
      ],
    },
    {
      sql: 'UPDATE saldo_clientes SET saldo=0,updated_at=CURRENT_TIMESTAMP WHERE cliente_id=? AND saldo=650',
      params: [cliente],
    },
    {
      sql: `INSERT INTO movimentacoes_saldo(cliente_id,tipo,valor,saldo_anterior,saldo_novo,atendimento_id,observacoes)
      VALUES (?,'debito',650,650,0,?,?)`,
      params: [
        cliente,
        at,
        'Correção do estorno #' + r.mov[0][0] + ' • sem movimentação de caixa • administrador ' + autor,
      ],
    },
    {
      sql: `UPDATE pagamentos_grupos SET cancelado=0,motivo_cancelamento=NULL WHERE atendimento_id=? AND id IN
      (SELECT pagamento_grupo_id FROM pagamentos WHERE atendimento_id=?)`,
      params: [at, at],
    },
    {
      sql: 'UPDATE pagamentos SET cancelado=0,motivo_cancelamento=NULL WHERE atendimento_id=?',
      params: [at],
    },
    {
      sql: `UPDATE pagamentos_alocacoes SET item_atendimento_id=?,etapa_modelo_id=NULL WHERE pagamento_id IN
      (SELECT id FROM pagamentos WHERE atendimento_id=?)`,
      params: [destino, at],
    },
    {
      sql: `INSERT INTO pagamentos_alocacoes(pagamento_id,item_atendimento_id,valor_alocado,created_at)
      SELECT p.id,?,p.valor,p.created_at FROM pagamentos p WHERE p.atendimento_id=? AND NOT EXISTS
        (SELECT 1 FROM pagamentos_alocacoes l WHERE l.pagamento_id=p.id)`,
      params: [destino, at],
    },
    {
      sql: `INSERT INTO comissoes(atendimento_id,item_atendimento_id,pagamento_alocacao_id,usuario_id,tipo,origem,percentual,valor_base,valor_comissao,created_at)
      SELECT ?,?,id,criado_por_id,'venda',origem_comissao,percentual_comissao,valor_alocado,round(valor_alocado*percentual_comissao/100,2),created_at
      FROM pagamentos_alocacoes WHERE item_atendimento_id=? AND criado_por_id IS NOT NULL AND origem_comissao IS NOT NULL AND percentual_comissao>0`,
      params: [at, destino, destino],
    },
    {
      sql: `UPDATE agendamentos SET status='cancelado',motivo_cancelamento='Consolidação da prótese',updated_at=CURRENT_TIMESTAMP
      WHERE item_atendimento_origem_id IN (SELECT id FROM itens_atendimento WHERE atendimento_id=?) AND status='pendente' AND data_agendada IS NULL`,
      params: [at],
    },
    { sql: 'DELETE FROM itens_atendimento_destinos WHERE atendimento_id=?', params: [at] },
    {
      sql: `UPDATE itens_atendimento SET valor=1300,valor_original=1300,valor_final=1300,valor_pago=1300,status='pago',
      etapa_modelo_id=NULL,etapa_label=?,etapas_valores=?,quantidade=1,group_id=NULL WHERE id=? AND atendimento_id=?`,
      params: [roteiro.etapa_label, roteiro.etapas_valores, destino, at],
    },
    {
      sql: `UPDATE atendimentos SET status='aguardando_pagamento',motivo_saida=NULL,finalizado_at=NULL,liberado_por_id=NULL,liberado_em=NULL WHERE id=? AND unidade_id=?`,
      params: [at, unidade],
    },
  ];
  for (const [item] of r.itens) {
    if (item === destino) continue;
    const id = crypto.randomUUID();
    lote.push(
      {
        sql: `INSERT INTO financeiro_operacoes(id,chave,assinatura,tipo,cliente_id,resposta,status,validado)
      VALUES (?,?,?,'consolidacao_item',?,?,200,1)`,
        params: [id, chave + ':' + item, atual, cliente, JSON.stringify({ operacao, item, destino })],
      },
      { sql: 'INSERT INTO financeiro_desistencias(item_id,operacao_id) VALUES (?,?)', params: [item, id] },
    );
  }
  await batch(lote);
  return { ok: true };
}
