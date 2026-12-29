import { POST as trocar } from "@/app/api/atendimentos/[id]/trocar-procedimento/route";
import { createSqliteDb } from '../helpers/sqlite-db.cjs';
import { __setMockDb, __resetMocks } from '../../__mocks__/opennextjs-cloudflare';
import { callRoute, createRouteContext } from '../helpers/api-test-helper';

jest.mock('@/lib/auth/jwt', () => ({
  extractToken: jest.fn().mockReturnValue('test'),
  verifyToken: jest.fn().mockResolvedValue({ sub: 1, role: 'admin', roles: ['admin'], unidade_ids: [1], unidade_atual: 1 }),
}));
import { GET } from '@/app/api/clientes/[id]/ficha/route';
import { GET as listarOrcamentos } from '@/app/api/orcamentos-em-aberto/route';
import { GET as consultarAtendimento, PUT as atualizarAtendimento } from '@/app/api/atendimentos/[id]/route';
import { PATCH as retomar, POST as enviar } from '@/app/api/atendimentos/[id]/orcamento/route';
import { POST as receber } from '@/app/api/atendimentos/[id]/pagamentos/route';
import type { OrcamentosEmAbertoResponse } from '@/modules/orcamentos/contracts';

let db: ReturnType<typeof createSqliteDb>;
beforeEach(() => {
  db = createSqliteDb();
  __setMockDb(db.binding);
  db.sqlite.exec(`
    INSERT INTO unidades(id,nome) VALUES (1,'Unidade teste');
    INSERT INTO usuarios(id,nome,email,role) VALUES (1,'Operador teste','teste@example.test','admin');
    INSERT INTO clientes(id,nome) VALUES (1,'Cliente teste'),(2,'Outro cliente');
    INSERT INTO procedimentos(id,nome,valor) VALUES (1,'Procedimento teste',750);
    INSERT INTO atendimentos(id,cliente_id,unidade_id,status) VALUES (1,1,1,'em_execucao'),(2,1,1,'finalizado'),(3,2,1,'em_execucao');
    INSERT INTO agendamentos(id,cliente_id,unidade_id,atendimento_origem_id,procedimento_id,tipo,status,valor,valor_pago) VALUES
      (10,1,1,1,1,'procedimento','pendente',750,0),
      (11,1,1,1,1,'procedimento','agendado',750,100),
      (12,1,1,1,1,'procedimento','cancelado',750,0),
      (13,2,1,3,1,'procedimento','pendente',750,0),
      (14,1,1,1,1,'procedimento','realizado',750,750);
    UPDATE agendamentos SET data_agendada='2026-11-10T12:00:00Z' WHERE id=11;
  `);
});
afterEach(() => { __resetMocks(); db.sqlite.close(); });

type Ficha = { procedimentos: { id: number; em_orcamento: number }[]; procedimentos_agendados: { agendamento_id: number; valor: number; valor_pago: number; status: string; data_agendada: string | null }[] };
const consultar = () => callRoute<Ficha>(GET, '/api/clientes/1/ficha', {}, createRouteContext({ id: '1' }));

test('mantém orçamento sem pagamento na ficha, inclusive após cancelamento, sem incluir outro cliente', async () => {
  const { status, data } = await consultar();
  expect(status).toBe(200);
  expect(data.procedimentos).toEqual([]);
  expect(data.procedimentos_agendados.map(item => item.agendamento_id)).toEqual([14,12,11,10]);
  expect(data.procedimentos_agendados.find(item => item.agendamento_id === 10)).toMatchObject({valor:750,valor_pago:0,status:'pendente',data_agendada:null});
  expect(data.procedimentos_agendados.find(item => item.agendamento_id === 11)).toMatchObject({valor_pago:100,data_agendada:'2026-11-10T12:00:00Z'});
});

test('não duplica item preservado nem item recriado quando cliente comparece', async () => {
  db.sqlite.exec(`
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,origem_agendamento_id)
      VALUES (21,1,1,1,750,NULL),(22,2,1,1,750,14);
    UPDATE agendamentos SET item_atendimento_origem_id=21 WHERE id=10;
  `);
  const { status, data } = await consultar();
  expect(status).toBe(200);
  expect(data.procedimentos).toHaveLength(2);
  expect(data.procedimentos_agendados.map(item => item.agendamento_id)).toEqual([12,11]);
});


const atendimento4 = createRouteContext({ id: '4' });

function criarAvaliacao(status: 'avaliacao' | 'aguardando_pagamento') {
  db.sqlite.exec("UPDATE atendimentos SET status='finalizado' WHERE id=1");
  db.sqlite.prepare('INSERT INTO atendimentos(id, cliente_id, unidade_id, status) VALUES (4,1,1,?)').run(status);
}

test('só entra em Aguardando Pagamento quando há procedimento ativo', async () => {
  criarAvaliacao('avaliacao');
  const avancar = () => callRoute(atualizarAtendimento, '/api/atendimentos/4',
    { method: 'PUT', body: { status: 'aguardando_pagamento' } }, atendimento4);

  expect((await avancar()).status).toBe(400);
  db.sqlite.exec('INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor) VALUES (21,4,1,1,750)');
  expect((await avancar()).status).toBe(200);
});

test('envia um item para as duas listas com o mesmo cliente, sem cobrar nem duplicar', async () => {
  criarAvaliacao('aguardando_pagamento');
  db.sqlite.exec(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_pago)
    VALUES (21,4,1,1,750,100),(22,4,1,1,500,0)`);
  const resultado = await callRoute(enviar, '/api/atendimentos/4/orcamento',
    { method: 'POST', body: { itens: [21] } }, atendimento4);
  expect(resultado.data).toEqual({ enviados: 1, finalizado: false });

  const ficha = await consultar();
  expect(ficha.data.procedimentos).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 21, em_orcamento: 1, valor_pago: 100 }),
    expect.objectContaining({ id: 22, em_orcamento: 0 }),
  ]));
  expect(ficha.data.procedimentos.filter(item => item.id === 21)).toHaveLength(1);

  const { data: orcamentos } = await callRoute<OrcamentosEmAbertoResponse>(listarOrcamentos, '/api/orcamentos-em-aberto');
  const orcamento = orcamentos.items.find(grupo => grupo.atendimento_id === 4);
  expect(orcamento).toMatchObject({ cliente_id: 1, valor_total_aberto: 650 });
  expect(orcamento?.procedimentos).toEqual([expect.objectContaining({ item_ids: [21], valor_pago: 100 })]);

  const { data } = await callRoute(consultarAtendimento, '/api/atendimentos/4', {}, atendimento4);
  expect(data).toMatchObject({ status: 'aguardando_pagamento', total: 500, total_pago: 0,
    itens: [{id:22}] });
  const tentativa = await callRoute(receber, '/api/atendimentos/4/pagamentos',
    { method: 'POST', body: { valor: 50, metodo: 'pix', alocacoes: [{ item_id: 21, valor: 50 }] } }, atendimento4);
  expect(tentativa.status).toBe(400);
  expect(db.sqlite.prepare('SELECT COUNT(*) AS n FROM pagamentos').get()).toEqual({ n: 0 });
});

test('envia todos, retira o atendimento da fila e retoma apenas o item escolhido', async () => {
  criarAvaliacao('aguardando_pagamento');
  db.sqlite.exec(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor)
    VALUES (21,4,1,1,750),(22,4,1,1,500)`);
  const resultado = await callRoute(enviar, '/api/atendimentos/4/orcamento',
    { method: 'POST', body: { todos: true } }, atendimento4);
  expect(resultado.data).toEqual({ enviados: 2, finalizado: true });
  expect(db.sqlite.prepare('SELECT status FROM atendimentos WHERE id=4').get()).toEqual({ status: 'finalizado' });

  const antes = await callRoute(consultarAtendimento, '/api/atendimentos/4', {}, atendimento4);
  expect(antes.data).toMatchObject({itens:[], total:0, total_pago:0});
  const { GET: listar } = await import('@/app/api/atendimentos/route');
  const lista = await callRoute(listar, '/api/atendimentos');
  expect(lista.data).toEqual(expect.arrayContaining([expect.objectContaining({id:4,procedimentos_resumo:null})]));
  const retomado = await callRoute(retomar, '/api/atendimentos/4/orcamento',
    { method: 'PATCH', body: { itens: [22] } }, atendimento4);
  expect(retomado.data).toEqual({ retomados: 1 });
  const { data } = await callRoute(consultarAtendimento, '/api/atendimentos/4', {}, atendimento4);
  expect(data).toMatchObject({ status: 'aguardando_pagamento', total: 500, itens:[{id:22}] });
  const { data: orcamentos } = await callRoute<OrcamentosEmAbertoResponse>(listarOrcamentos, '/api/orcamentos-em-aberto');
  expect(orcamentos.items.find(grupo => grupo.atendimento_id === 4)).toMatchObject({
    cliente_id: 1, procedimentos: [expect.objectContaining({ item_ids: [21] })],
  });
});

test.each(['finalizado', 'encerrado', 'em_execucao', 'triagem'])(
  'envia procedimentos antigos de atendimento %s sem alterar dados da visita nem duplicar o saldo',
  async status => {
    criarAvaliacao('avaliacao');
    db.sqlite.prepare("UPDATE atendimentos SET status=?, created_at='2023-01-01', finalizado_at='2023-01-02', motivo_saida='legado' WHERE id=4").run(status);
    db.sqlite.exec(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_pago,status) VALUES
      (21,4,1,1,750,100,'pendente'),(22,4,1,1,500,500,'pago'),
      (23,4,1,1,450,0,'concluido'),(24,4,1,1,350,0,'executando'),
      (25,4,1,1,200,0,'pago'),(26,3,1,1,100,0,'pendente'),(27,4,1,1,200,50,'pago')`);
    const enviarItens = (body: Record<string, unknown>) => callRoute(enviar, '/api/atendimentos/4/orcamento',
      { method: 'POST', body }, atendimento4);
    expect((await enviarItens({ itens: [25] })).status).toBe(409);
    expect((await enviarItens({ itens: [21,25] })).status).toBe(409);
    expect((await enviarItens({ itens: [21,26] })).status).toBe(409);
    expect((await enviarItens({ itens: [21] })).status).toBe(200);
    expect((await enviarItens({ todos: true })).data).toMatchObject({ enviados: 1 });
    expect((await enviarItens({ todos: true })).status).toBe(409);
    expect(db.sqlite.prepare('SELECT status,finalizado_at,motivo_saida FROM atendimentos WHERE id=4').get())
      .toEqual({ status, finalizado_at: '2023-01-02', motivo_saida: 'legado' });
    const ficha = await consultar();
    expect(ficha.data.procedimentos.filter(item => item.em_orcamento).map(item => item.id).sort()).toEqual([21,27]);
    const { data } = await callRoute<OrcamentosEmAbertoResponse>(listarOrcamentos, '/api/orcamentos-em-aberto');
    const grupo = data.items.find(item => item.atendimento_id === 4);
    expect(grupo?.cliente_id).toBe(1);
    expect(grupo?.procedimentos.flatMap(item => item.item_ids)).not.toContain(25);
    expect(grupo?.procedimentos.flatMap(item => item.item_ids_para_retomar ?? []).sort()).toEqual([21,27]);
  }
);

test('ignora marcações antigas e agendamentos de itens pagos mesmo com valor pago zerado', async () => {
  db.sqlite.exec(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_pago,status)
      VALUES (21,2,1,1,750,0,'pago');
    INSERT INTO itens_atendimento_destinos(atendimento_id,item_atendimento_id,destino_status)
      VALUES (2,21,'nao_pago_sem_data');
    UPDATE agendamentos SET atendimento_origem_id=2, item_atendimento_origem_id=21 WHERE id=10;
    UPDATE agendamentos SET atendimento_origem_id=2, pago=1, valor_pago=0 WHERE id=11;`);
  const ficha = await consultar();
  expect(ficha.data.procedimentos.find(item => item.id === 21)).toMatchObject({ em_orcamento: 0, status: 'pago', valor_pago: 0 });
  const { data } = await callRoute<OrcamentosEmAbertoResponse>(listarOrcamentos, '/api/orcamentos-em-aberto');
  expect(data.items.some(grupo => grupo.atendimento_id === 2)).toBe(false);
});

test('primeira troca em base antiga mantém o Pix e inicia o rastreamento sem ativar a unidade', async () => {
  criarAvaliacao('aguardando_pagamento');
  db.sqlite.exec(`INSERT INTO procedimentos(id,nome,valor) VALUES(2,'Novo',500);
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor) VALUES (21,4,1,1,750)`);
  const pix = await callRoute(receber, '/api/atendimentos/4/pagamentos',
    { method: 'POST', body: { valor: 300, metodo: 'pix', alocacoes: [{ item_id: 21, valor: 300 }] } }, atendimento4);
  expect(pix.status).toBe(201);
  const res = await callRoute(trocar, '/api/atendimentos/4/trocar-procedimento',
    { method: 'POST', headers: { 'Idempotency-Key': 'legado' }, body: { item_id:21, destino_original:'orcamento',
      procedimento_id:2, pago_centavos:30000, saldo_destino_centavos:50000 } }, atendimento4);
  expect(res.data).toMatchObject({ aplicado:300, restante:200, credito:0 });
  expect(db.sqlite.prepare('SELECT SUM(valor) total FROM pagamentos').get()).toMatchObject({total:300});
  expect(db.sqlite.prepare('SELECT * FROM financeiro_configuracao').all()).toHaveLength(0);
  expect((await consultar()).data.procedimentos).toEqual(expect.arrayContaining([
    expect.objectContaining({id:21, em_orcamento:1, valor_pago:0}),
    expect.objectContaining({valor_pago:300, em_orcamento:0}),
  ]));
});

const retomarItens = (itens:number[]) => callRoute(retomar, '/api/atendimentos/4/orcamento',
  { method:'PATCH', body:{ itens } }, atendimento4);

test('retoma o mesmo atendimento, cobra só o restante e libera para execução sem duplicar a venda', async () => {
  criarAvaliacao('aguardando_pagamento');
  db.sqlite.exec(`UPDATE atendimentos SET created_at='2026-11-01' WHERE id=4;
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor)
    VALUES (21,4,1,1,750),(22,4,1,1,500)`);
  const pagar = (valor:number) => callRoute(receber, '/api/atendimentos/4/pagamentos',
    {method:'POST',body:{valor,metodo:'pix',alocacoes:[{item_id:21,valor}]}},atendimento4);
  expect((await pagar(100)).status).toBe(201);
  expect((await callRoute(enviar, '/api/atendimentos/4/orcamento',
    { method:'POST',body:{todos:true}},atendimento4)).status).toBe(200);
  expect((await retomarItens([21])).status).toBe(200);
  expect((await retomarItens([21])).status).toBe(409);
  expect((await callRoute(consultarAtendimento,'/api/atendimentos/4',{},atendimento4)).data)
    .toMatchObject({status:'aguardando_pagamento',total:750,total_pago:100});
  const executar = () => callRoute(atualizarAtendimento,'/api/atendimentos/4',
    {method:'PUT',body:{status:'em_execucao'}},atendimento4);
  expect((await executar()).status).toBe(400);
  expect((await pagar(650)).status).toBe(201);
  expect((await executar()).status).toBe(200);
  expect(db.sqlite.prepare('SELECT COUNT(*) n FROM atendimentos').get().n).toBe(4);
  expect(db.sqlite.prepare('SELECT SUM(valor) total FROM pagamentos').get().total).toBe(750);
  expect((await consultar()).data.procedimentos.filter(i=>i.em_orcamento).map(i=>i.id)).toEqual([22]);
});

test.each(['finalizado','encerrado','em_execucao'])('retoma legado %s preservando demais saldos', async status=>{
  criarAvaliacao('avaliacao');
  db.sqlite.prepare('UPDATE atendimentos SET status=? WHERE id=4').run(status);
  db.sqlite.exec(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor)
    VALUES (21,4,1,1,750),(22,4,1,1,500)`);
  const ficha=await callRoute(consultarAtendimento,'/api/atendimentos/4',{},atendimento4);
  expect(ficha.data).toMatchObject({itens:expect.arrayContaining([expect.objectContaining({id:21,orcamento_retomavel:1})])});
  expect((await retomarItens([21,999])).status).toBe(409);
  expect(db.sqlite.prepare('SELECT COUNT(*) n FROM itens_atendimento_destinos').get().n).toBe(0);
  expect((await retomarItens([21])).status).toBe(200);
  expect((await consultar()).data.procedimentos.filter(i=>i.em_orcamento).map(i=>i.id)).toEqual([22]);
  expect((await retomarItens([22])).status).toBe(200);
  expect((await callRoute(consultarAtendimento,'/api/atendimentos/4',{},atendimento4)).data)
    .toMatchObject({status:'aguardando_pagamento',total:1250});
});

test('retomada em lote protege reserva confirmada e substitui só previsão livre',async()=>{
  criarAvaliacao('avaliacao');
  db.sqlite.exec(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor)
    VALUES (21,4,1,1,750),(22,4,1,1,500);
    UPDATE agendamentos SET atendimento_origem_id=4,item_atendimento_origem_id=21 WHERE id=10;
    UPDATE agendamentos SET atendimento_origem_id=4,item_atendimento_origem_id=22 WHERE id=11;`);
  await callRoute(enviar,'/api/atendimentos/4/orcamento',{method:'POST',body:{todos:true}},atendimento4);
  expect((await retomarItens([21,22])).status).toBe(409);
  expect(db.sqlite.prepare('SELECT status FROM agendamentos WHERE id=10').get().status).toBe('pendente');
  expect((await retomarItens([21])).status).toBe(200);
  expect(db.sqlite.prepare('SELECT status FROM agendamentos WHERE id=10').get().status).toBe('cancelado');
  expect(db.sqlite.prepare('SELECT status FROM agendamentos WHERE id=11').get().status).toBe('agendado');
});
