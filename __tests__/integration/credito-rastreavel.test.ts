import * as saldoRepository from '@/modules/financeiro/server/saldo-repository';
import * as pagamentoCredito from '@/modules/financeiro/server/credito-pagamento';
import { readFileSync } from 'node:fs';
import { createSqliteDb } from '../helpers/sqlite-db.cjs';
import { __setMockDb, __resetMocks } from '../../__mocks__/opennextjs-cloudflare';
import { callRoute, createRouteContext } from '../helpers/api-test-helper';

jest.mock('@/lib/auth/jwt', () => ({
  extractToken: jest.fn().mockReturnValue('test'),
  verifyToken: jest.fn().mockResolvedValue({ sub: 1, role: 'admin', roles: ['admin'], unidade_ids: [1,2], unidade_atual: 1 }),
}));
import { POST as creditar } from '@/app/api/clientes/[id]/saldo/creditar/route';
import { POST as debitar } from '@/app/api/clientes/[id]/saldo/debitar/route';
import { POST as devolver } from '@/app/api/clientes/[id]/saldo/estornar-procedimento/route';
import { POST as transferir } from '@/app/api/clientes/[id]/saldo/transferir/route';
import { POST as pagar } from '@/app/api/atendimentos/[id]/pagamentos/route';
import { PUT as cancelar } from '@/app/api/atendimentos/[id]/pagamentos/[pagamentoId]/route';
import { POST as selecionarHoje } from '@/app/api/atendimentos/[id]/selecionar-hoje/route';
import { GET as orcamentos } from '@/app/api/orcamentos-em-aberto/route';
import { recalcularFinanceiroItem, somarAlocacoesAtivasDaEtapa } from '@/modules/financeiro/server/item-financeiro';
let db: ReturnType<typeof createSqliteDb>;
const migration = readFileSync('lib/migrations/financeiro/0001_creditos_rastreaveis.sql','utf8');
beforeEach(() => {
  db = createSqliteDb(); __setMockDb(db.binding); db.sqlite.exec(migration);
  db.sqlite.exec(`INSERT INTO unidades(id,nome) VALUES (1,'A'),(2,'B');
    INSERT INTO financeiro_configuracao VALUES (1,1);
    INSERT INTO usuarios(id,nome,email,role) VALUES (1,'Teste','teste@example.test','admin');
    INSERT INTO clientes(id,nome) VALUES (1,'Cliente A'),(2,'Cliente B');
    INSERT INTO procedimentos(id,nome,valor,comissao_venda) VALUES (1,'Teste',100,10);
    INSERT INTO atendimentos(id,cliente_id,unidade_id,status) VALUES (1,1,1,'aguardando_pagamento'),(2,2,2,'aguardando_pagamento');
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final)
      VALUES (1,1,1,1,100,100),(2,1,1,1,100,100),(3,2,1,1,100,100);`);
});
afterEach(() => { __resetMocks(); db.sqlite.close(); });
function post(handler: typeof creditar, body: Record<string, unknown>, cliente=1, key?: string) {
  return callRoute<Record<string, unknown>>(handler, `/api/clientes/${cliente}/saldo/teste`, { method:'POST',body,headers:key ? {'Idempotency-Key':key}:{} }, createRouteContext({id:String(cliente)}));
}
function receber(valor=100, item=1, key?: string) {
  return callRoute<{id:number;error?:string}>(pagar, '/api/atendimentos/1/pagamentos', { method:'POST',body:{valor,metodo:'pix',alocacoes:[{item_id:item,valor}]},headers:key ? {'Idempotency-Key':key}:{} }, createRouteContext({id:'1'}));
}
function cancel(id:number, key?:string) {
  return callRoute(cancelar, `/api/atendimentos/1/pagamentos/${id}`, { method:'PUT',body:{motivo:'Teste'},headers:key ? {'Idempotency-Key':key}:{} }, createRouteContext({id:'1',pagamentoId:String(id)}));
}
function one(sql:string) { return db.sqlite.prepare(sql).get(); }
function wallet(id=1) { return one(`SELECT saldo FROM saldo_clientes WHERE cliente_id=${id}`)?.saldo ?? 0; }
async function convertido() {
  const p = await receber(); expect(p.status).toBe(201);
  expect((await post(devolver,{item_atendimento_id:1})).status).toBe(200);
  return p.data.id;
}

test('crédito usado sobrevive ao recálculo; devolução libera cobertura e comissão', async () => {
  expect((await post(creditar,{valor:100})).status).toBe(201);
  expect((await post(debitar,{item_atendimento_id:1,atendimento_id:1})).status).toBe(200);
  await recalcularFinanceiroItem(1);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(100);
  expect(one('SELECT SUM(valor_comissao) n FROM comissoes').n).toBe(10);
  expect((await post(devolver,{item_atendimento_id:1})).status).toBe(200);
  await recalcularFinanceiroItem(1);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(0);
  expect(wallet()).toBe(100);
  expect(one('SELECT COUNT(*) n FROM comissoes').n).toBe(0);
});

test('cancelar pagamento parcial mantém a cobertura feita com outro crédito', async () => {
  const p = await receber(60); expect(p.status).toBe(201);
  await post(creditar,{valor:40});
  expect((await post(debitar,{item_atendimento_id:1,atendimento_id:1})).status).toBe(200);
  expect((await cancel(p.data.id)).status).toBe(200);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(40);
  expect(one('SELECT SUM(valor_comissao) n FROM comissoes').n).toBe(4);
});

test('cancelamento reverte somente o crédito original intacto e preserva novo recebimento', async () => {
  const p = await convertido();
  await recalcularFinanceiroItem(1);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(0);
  expect((await receber(40)).status).toBe(201);
  expect((await cancel(p)).status).toBe(200);
  expect(wallet()).toBe(0);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(40);
  db.sqlite.exec("UPDATE atendimentos SET status='finalizado' WHERE id=1");
  const orc = await callRoute<{items:Array<{atendimento_id:number;valor_aberto:number}>;summary:{valor_total_aberto:number}}>(orcamentos,'/api/orcamentos-em-aberto');
  expect(orc.data.summary.valor_total_aberto).toBe(160);
});

test('cancelamento de grupo reverte as duas origens e mantém crédito independente', async () => {
  const p = await callRoute<{id:number}>(pagar,'/api/atendimentos/1/pagamentos',{method:'POST',body:{valor_total:100,formas:[{metodo:'pix',valor:60},{metodo:'dinheiro',valor:40}],alocacoes:[{item_id:1,valor:100}]}},createRouteContext({id:'1'}));
  expect(p.status).toBe(201);
  await post(devolver,{item_atendimento_id:1}); await post(creditar,{valor:50});
  expect((await cancel(p.data.id)).status).toBe(200);
  expect(wallet()).toBe(50);
  expect(one('SELECT COUNT(*) n FROM pagamentos WHERE cancelado=1').n).toBe(2);
});

test('saldo suficiente de outra origem não permite cancelar crédito já usado', async () => {
  const p = await convertido();
  db.sqlite.exec('UPDATE itens_atendimento SET valor=30,valor_final=30 WHERE id=2');
  await post(debitar,{item_atendimento_id:2,atendimento_id:1}); await post(creditar,{valor:100});
  expect((await cancel(p)).status).toBe(409); expect(wallet()).toBe(170);
  expect(one(`SELECT cancelado FROM pagamentos WHERE id=${p}`).cancelado).toBe(0);
});

test('transferência preserva origem e bloqueia cancelamento', async () => {
  const p = await convertido();
  expect((await post(transferir,{cliente_destino_id:2,valor:10})).status).toBe(200);
  expect((await cancel(p)).status).toBe(409); expect(wallet()).toBe(90); expect(wallet(2)).toBe(10);
  expect(one('SELECT pagamento_origem_id FROM financeiro_creditos WHERE cliente_id=2').pagamento_origem_id).toBe(p);
});

test('FIFO usa primeiro crédito independente antigo e permite reverter origem intacta', async () => {
  await post(creditar,{valor:50}); const p = await convertido();
  db.sqlite.exec('UPDATE itens_atendimento SET valor=20,valor_final=20 WHERE id=2');
  await post(debitar,{item_atendimento_id:2,atendimento_id:1});
  expect((await cancel(p)).status).toBe(200); expect(wallet()).toBe(30);
});

test('bloqueia crédito legado sem origem comprovável', async () => {
  db.sqlite.exec(`INSERT INTO pagamentos(id,atendimento_id,recebido_por_id,valor,metodo) VALUES (1,1,1,100,'pix');
    INSERT INTO pagamentos_alocacoes(pagamento_id,item_atendimento_id,valor_alocado) VALUES (1,1,100);
    INSERT INTO saldo_clientes(cliente_id,saldo) VALUES (1,100);
    INSERT INTO movimentacoes_saldo(cliente_id,tipo,valor,saldo_anterior,saldo_novo,item_atendimento_id) VALUES (1,'estorno',100,0,100,1);`);
  expect((await cancel(1)).status).toBe(409); expect(wallet()).toBe(100);
});

test('repetição com a mesma chave devolve o mesmo recebimento sem duplicar', async () => {
  const p = await receber(100,1,'repetida'); expect(p.status).toBe(201);
  const again = await receber(100,1,'repetida'); expect(again).toEqual(p);
  expect((await receber(50,1,'repetida')).status).toBe(409);
  expect(one('SELECT COUNT(*) n FROM pagamentos').n).toBe(1);
});

test('duas tentativas simultâneas de usar saldo gravam apenas uma quitação', async () => {
  await post(creditar,{valor:100});
  const results = await Promise.all([post(debitar,{item_atendimento_id:1,atendimento_id:1}),post(debitar,{item_atendimento_id:1,atendimento_id:1})]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  expect(wallet()).toBe(0); expect(one('SELECT COUNT(*) n FROM financeiro_coberturas').n).toBe(1);
});

test('transferências simultâneas não gastam o mesmo saldo duas vezes', async () => {
  await post(creditar,{valor:100});
  const results = await Promise.all([post(transferir,{cliente_destino_id:2,valor:80}),post(transferir,{cliente_destino_id:2,valor:80})]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]); expect(wallet()).toBe(20); expect(wallet(2)).toBe(80);
});

test('recebimentos simultâneos não ultrapassam o valor restante', async () => {
  const results = await Promise.all([receber(),receber()]);
  expect(results.map(r=>r.status).sort()).toEqual([201,409]);
  expect(one('SELECT SUM(valor) n FROM pagamentos').n).toBe(100);
});

test('falha na cobertura desfaz saldo, extrato, consumo, comissão e operação', async () => {
  await post(creditar,{valor:100});
  db.sqlite.exec("CREATE TRIGGER falha BEFORE INSERT ON financeiro_coberturas BEGIN SELECT RAISE(ABORT,'teste'); END;");
  const log=jest.spyOn(console,'error').mockImplementation(()=>{});
  try { expect((await post(debitar,{item_atendimento_id:1,atendimento_id:1},1,'tentativa')).status).toBe(500); } finally { log.mockRestore(); }
  expect(wallet()).toBe(100); expect(one('SELECT COUNT(*) n FROM financeiro_consumos').n).toBe(0);
  expect(one('SELECT COUNT(*) n FROM movimentacoes_saldo').n).toBe(1);
  expect(one('SELECT COUNT(*) n FROM financeiro_operacoes').n).toBe(1);
  db.sqlite.exec('DROP TRIGGER falha');
  expect((await post(debitar,{item_atendimento_id:1,atendimento_id:1},1,'tentativa')).status).toBe(200);
});

test('falha ao cancelar pagamento desfaz também a reversão do crédito', async () => {
  const p=await convertido();
  db.sqlite.exec("CREATE TRIGGER falha BEFORE UPDATE ON pagamentos BEGIN SELECT RAISE(ABORT,'teste'); END;");
  const log=jest.spyOn(console,'error').mockImplementation(()=>{});
  try { expect((await cancel(p)).status).toBe(500); } finally { log.mockRestore(); }
  expect(wallet()).toBe(100); expect(one('SELECT COUNT(*) n FROM financeiro_consumos').n).toBe(0);
  expect(one(`SELECT cancelado FROM pagamentos WHERE id=${p}`).cancelado).toBe(0);
});

test('cobertura de crédito por sessão resiste ao recálculo e é liberada na devolução', async () => {
  db.sqlite.exec(`UPDATE procedimentos SET tem_etapas=1 WHERE id=1;
    INSERT INTO procedimento_etapas_modelo(id,procedimento_id,nome,valor,ordem) VALUES (1,1,'Etapa A',40,1),(2,1,'Etapa B',60,2);`);
  await post(creditar,{valor:100}); expect((await post(debitar,{item_atendimento_id:1,atendimento_id:1})).status).toBe(200);
  expect(await somarAlocacoesAtivasDaEtapa(1,1)).toBe(40); expect(await somarAlocacoesAtivasDaEtapa(1,2)).toBe(60);
  await post(devolver,{item_atendimento_id:1}); expect(await somarAlocacoesAtivasDaEtapa(1,1)).toBe(0);
});

test.each(['em_execucao','finalizado','encerrado'])('recusa novo pagamento em atendimento %s e preserva os dados', async status => {
  db.sqlite.prepare("UPDATE atendimentos SET status=?,created_at='2026-01-01T12:00:00Z',finalizado_at='2026-01-01T13:00:00Z' WHERE id=1").run(status);
  expect((await receber()).status).toBe(400);
  expect(one('SELECT COUNT(*) n FROM pagamentos').n).toBe(0);
  expect(one('SELECT status,created_at,finalizado_at FROM atendimentos WHERE id=1')).toEqual({status,created_at:'2026-01-01T12:00:00Z',finalizado_at:'2026-01-01T13:00:00Z'});
});

test('desligar adesão por unidade não restaura escritor antigo para conta já rastreada', async () => {
  const p=await convertido(); db.sqlite.exec('UPDATE financeiro_configuracao SET creditos_rastreaveis=0');
  expect((await cancel(p)).status).toBe(200); expect(wallet()).toBe(0);
});

test('pagamento alocado não pode produzir um segundo crédito pela rota manual', async () => {
  const p=await receber();
  expect((await post(creditar,{valor:100,pagamento_id:p.data.id})).status).toBe(409);
  expect(wallet()).toBe(0);
});

test('migração aditiva pode ser reaplicada sem duplicar registros nem ativar outra unidade', () => {
  db.sqlite.exec(migration);
  expect(one('SELECT COUNT(*) n FROM financeiro_configuracao').n).toBe(1);
  expect(one('SELECT COUNT(*) n FROM financeiro_versao').n).toBe(1);
});


test('crédito ligado a pagamento sem alocações é revertido automaticamente', async () => {
  db.sqlite.exec("INSERT INTO pagamentos(id,atendimento_id,recebido_por_id,valor,metodo) VALUES (1,1,1,100,'pix')");
  expect((await post(creditar,{valor:100,pagamento_id:1})).status).toBe(201);
  expect((await cancel(1)).status).toBe(200); expect(wallet()).toBe(0);
});

test('recebimento de um centavo é alocado integralmente', async () => {
  db.sqlite.exec('UPDATE itens_atendimento SET valor=0.01,valor_final=0.01 WHERE id=1');
  expect((await receber(0.01)).status).toBe(201);
  expect(one('SELECT valor_alocado FROM pagamentos_alocacoes').valor_alocado).toBe(0.01);
});

test('cancelamento concorrente com uso de crédito produz apenas um resultado financeiro', async () => {
  const p=await convertido();
  const [c,u]=await Promise.all([cancel(p),post(debitar,{item_atendimento_id:2,atendimento_id:1})]);
  expect([c.status,u.status].sort()).toEqual([200,409]);
  expect(wallet()).toBe(0);
  expect(one(`SELECT cancelado FROM pagamentos WHERE id=${p}`).cancelado).toBe(c.status===200 ? 1 : 0);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=2').valor_pago).toBe(u.status===200 ? 100 : 0);
});

test('agenda vinculada acompanha crédito, devolução e recálculo por sessão', async () => {
  db.sqlite.exec(`UPDATE procedimentos SET tem_etapas=1 WHERE id=1;
    INSERT INTO procedimento_etapas_modelo(id,procedimento_id,nome,valor) VALUES (1,1,'A',40),(2,1,'B',60);
    INSERT INTO agendamentos(id,cliente_id,unidade_id,procedimento_id,tipo,atendimento_origem_id,item_atendimento_origem_id,etapa_modelo_id,valor)
    VALUES (1,1,1,1,'procedimento',1,1,1,40),(2,1,1,1,'procedimento',1,1,2,60);`);
  await post(creditar,{valor:100}); await post(debitar,{item_atendimento_id:1,atendimento_id:1});
  expect(one('SELECT valor_pago,pago FROM agendamentos WHERE id=1')).toEqual({valor_pago:40,pago:1});
  expect(one('SELECT valor_pago,pago FROM agendamentos WHERE id=2')).toEqual({valor_pago:60,pago:1});
  await post(devolver,{item_atendimento_id:1}); await recalcularFinanceiroItem(1);
  expect(one('SELECT SUM(valor_pago) total FROM agendamentos').total).toBe(0);
});

test('sessão individual usa seu valor completo sem repartir novamente pelo modelo', async () => {
  db.sqlite.exec(`UPDATE procedimentos SET tem_etapas=1 WHERE id=1;
    INSERT INTO procedimento_etapas_modelo(id,procedimento_id,nome,valor) VALUES (1,1,'A',40),(2,1,'B',60);
    UPDATE itens_atendimento SET etapa_modelo_id=1,valor=40,valor_final=40 WHERE id=1;`);
  await post(creditar,{valor:40}); expect((await post(debitar,{item_atendimento_id:1,atendimento_id:1})).status).toBe(200);
  expect(await somarAlocacoesAtivasDaEtapa(1,1)).toBe(40);
});

test('divisão antiga de sessões é bloqueada antes de modificar destinos ou origem financeira', async () => {
  db.sqlite.exec(`UPDATE procedimentos SET tem_etapas=1 WHERE id=1;
    INSERT INTO procedimento_etapas_modelo(id,procedimento_id,nome,valor) VALUES (1,1,'A',40),(2,1,'B',60);`);
  await post(creditar,{valor:100}); await post(debitar,{item_atendimento_id:1,atendimento_id:1});
  db.sqlite.exec("INSERT INTO itens_atendimento_destinos(atendimento_id,item_atendimento_id,etapa_modelo_id,destino_status) VALUES (1,1,1,'agendar')");
  const result=await callRoute(selecionarHoje,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{destinos:[{item_id:1,etapa_modelo_id:1,destino_status:'fazer_hoje'}]}},createRouteContext({id:'1'}));
  expect(result.status).toBe(409);
  expect(one('SELECT destino_status FROM itens_atendimento_destinos WHERE item_atendimento_id=1').destino_status).toBe('agendar');
  expect(await somarAlocacoesAtivasDaEtapa(1,1)).toBe(40);
});


test('recebimento em unidade não habilitada já é atômico, sem iniciar rastreamento do cliente', async () => {
  const result=await callRoute(pagar,'/api/atendimentos/2/pagamentos',{method:'POST',headers:{'X-Unidade-Id':'2'},body:{valor:100,metodo:'pix',alocacoes:[{item_id:3,valor:100}]}},createRouteContext({id:'2'}));
  expect(result.status).toBe(201);
  expect(one('SELECT COUNT(*) n FROM financeiro_contas WHERE cliente_id=2').n).toBe(0);
  expect(one('SELECT COUNT(*) n FROM financeiro_itens WHERE item_id=3').n).toBe(0);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=3').valor_pago).toBe(100);
});

test('saldo legado não sobrescreve conta que aderiu durante a operação', async () => {
  db.sqlite.exec('INSERT INTO saldo_clientes(cliente_id,saldo) VALUES (2,100)');
  const persistir=saldoRepository.persistirDebitarSaldo;
  const spy=jest.spyOn(saldoRepository,'persistirDebitarSaldo').mockImplementationOnce(async input => {
    expect((await post(creditar,{valor:10},2)).status).toBe(201);
    return persistir(input);
  });
  try {
    const result=await callRoute(debitar,'/api/clientes/2/saldo/debitar',{method:'POST',headers:{'X-Unidade-Id':'2'},body:{item_atendimento_id:3,atendimento_id:2}},createRouteContext({id:'2'}));
    expect(result.status).toBe(409); expect(wallet(2)).toBe(110);
    expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=3').valor_pago).toBe(0);
  } finally { spy.mockRestore(); }
});

test('recebimento iniciado sem rastreamento revalida a cobertura após adesão em outra unidade', async () => {
  const receber=pagamentoCredito.receberComCredito;
  const spy=jest.spyOn(pagamentoCredito,'receberComCredito').mockImplementationOnce(async input => {
    expect(input.rastrear).toBe(false);
    expect((await post(creditar,{valor:100},2)).status).toBe(201);
    expect((await callRoute(debitar,'/api/clientes/2/saldo/debitar',{method:'POST',headers:{'X-Unidade-Id':'2'},body:{item_atendimento_id:3,atendimento_id:2}},createRouteContext({id:'2'}))).status).toBe(200);
    return receber(input);
  });
  try {
    const result=await callRoute(pagar,'/api/atendimentos/2/pagamentos',{method:'POST',headers:{'X-Unidade-Id':'2'},body:{valor:100,metodo:'pix',alocacoes:[{item_id:3,valor:100}]}},createRouteContext({id:'2'}));
    expect(result.status).toBe(400); expect(wallet(2)).toBe(0);
    expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=3').valor_pago).toBe(100);
    expect(one('SELECT COUNT(*) n FROM pagamentos WHERE atendimento_id=2').n).toBe(0);
  } finally { spy.mockRestore(); }
});

import { POST as trocar } from '@/app/api/atendimentos/[id]/trocar-procedimento/route';
import { GET as consultarVisita } from '@/app/api/atendimentos/[id]/route';
import { GET as consultarFicha } from '@/app/api/clientes/[id]/ficha/route';
function troca(body: Record<string, unknown>, key='troca') {
  return callRoute<Record<string, unknown>>(trocar, '/api/atendimentos/1/trocar-procedimento',
    { method: 'POST', headers: { 'Idempotency-Key': key }, body: { item_id: 1, pago_centavos: 6000, ...body } },
    createRouteContext({ id: '1' }));
}

test('troca parcial para outro item reabre orçamento integral, preserva o caixa e não usa saldo antigo', async () => {
  await post(creditar,{valor:25});
  const pix = await receber(60);
  const pedido = { destino_original:'orcamento', item_destino_id:2, saldo_destino_centavos:10000 };
  const res = await troca(pedido);
  expect(res.data).toMatchObject({ aplicado:60, restante:40, credito:0 });
  expect((await troca(pedido)).data).toEqual(res.data);
  expect(wallet()).toBe(25);
  expect(one('SELECT SUM(valor) n FROM pagamentos').n).toBe(60);
  expect(one('SELECT SUM(valor_comissao) n FROM comissoes').n).toBe(6);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(0);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=2').valor_pago).toBe(60);
  expect(one('SELECT pagamento_origem_id FROM financeiro_consumos u JOIN financeiro_creditos c ON c.id=u.credito_id').pagamento_origem_id).toBe(pix.data.id);
  const orc = await callRoute<{summary:{valor_total_aberto:number}}>(orcamentos,'/api/orcamentos-em-aberto');
  expect(orc.data.summary.valor_total_aberto).toBe(100);
  expect((await receber(40,2)).status).toBe(201);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=2').valor_pago).toBe(100);
  expect((await cancel(pix.data.id)).status).toBe(409);
});

test('desistência fica no histórico, procedimento mais barato deixa a diferença em crédito', async () => {
  await receber(60);
  db.sqlite.exec("INSERT INTO procedimentos(id,nome,valor) VALUES (2,'Limpeza',45)");
  const res = await troca({ destino_original:'desistencia', procedimento_id:2, saldo_destino_centavos:4500 });
  expect(res.data).toMatchObject({ aplicado:45, restante:0, credito:15 });
  expect(wallet()).toBe(15);
  expect(one('SELECT SUM(valor) n FROM pagamentos').n).toBe(60);
  const visita = await callRoute<{itens:{id:number}[];total:number;total_pago:number}>(consultarVisita,'/api/atendimentos/1',{},createRouteContext({id:'1'}));
  expect(visita.data).toMatchObject({total:145,total_pago:45});
  expect(visita.data.itens.map(i=>i.id)).not.toContain(1);
  const ficha = await callRoute<{procedimentos:{id:number}[];historico:{descricao:string}[]}>(consultarFicha,'/api/clientes/1/ficha',{},createRouteContext({id:'1'}));
  expect(ficha.data.procedimentos.map(i=>i.id)).not.toContain(1);
  expect(ficha.data.historico.some(e=>e.descricao?.includes('desistência'))).toBe(true);
  expect((await receber(20,1)).status).not.toBe(201);
  db.sqlite.exec("UPDATE atendimentos SET status='finalizado' WHERE id=1");
  const orc = await callRoute<{summary:{valor_total_aberto:number}}>(orcamentos,'/api/orcamentos-em-aberto');
  expect(orc.data.summary.valor_total_aberto).toBe(100);
});

test('troca exige escolha, saldo atualizado e itens ativos do mesmo atendimento', async () => {
  await receber(60);
  const dados = { destino_original:'orcamento', item_destino_id:2, saldo_destino_centavos:10000 };
  for (const invalido of [{ destino_original:'' }, { item_destino_id:3 }, { pago_centavos:5000 }, { saldo_destino_centavos:1 }]) {
    expect((await troca({...dados,...invalido})).status).toBeGreaterThanOrEqual(400);
  }
  db.sqlite.exec("UPDATE itens_atendimento SET status='executando' WHERE id=1");
  expect((await troca(dados)).status).toBe(409);
  db.sqlite.exec("UPDATE itens_atendimento SET status='pendente' WHERE id=1; UPDATE atendimentos SET status='avaliacao' WHERE id=1");
  expect((await troca(dados)).status).toBe(409);
  expect(wallet()).toBe(0);
  expect(one('SELECT COUNT(*) n FROM financeiro_liberacoes').n).toBe(0);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(60);
});

test('falha ao aplicar o crédito desfaz a troca inteira', async () => {
  await receber(60);
  db.sqlite.exec("CREATE TRIGGER interromper BEFORE INSERT ON financeiro_coberturas BEGIN SELECT RAISE(ABORT,'interrompido'); END");
  const spy = jest.spyOn(console,'error').mockImplementation(() => {});
  try {
    expect((await troca({ destino_original:'desistencia', item_destino_id:2, saldo_destino_centavos:10000 })).status).toBe(500);
  } finally { spy.mockRestore(); }
  expect(wallet()).toBe(0);
  expect(one('SELECT COUNT(*) n FROM financeiro_liberacoes').n).toBe(0);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(60);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=2').valor_pago).toBe(0);
});

test('procedimento quitado não pode ser trocado mesmo com o valor correto informado', async () => {
  await receber(100);
  const res = await troca({ pago_centavos:10000, destino_original:'desistencia', item_destino_id:2, saldo_destino_centavos:10000 });
  expect(res.status).toBe(409);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(100);
  expect(one('SELECT COUNT(*) n FROM financeiro_liberacoes').n).toBe(0);
});

import { prepararVinculos } from '@/lib/helpers/termoExecucao';
import { trocarProcedimento } from '@/modules/financeiro/server/troca-procedimento';

async function prepararSubstituicao(valor=45) {
  await receber(100);
  await prepararVinculos();
  db.sqlite.exec(`INSERT INTO procedimentos(id,nome,valor) VALUES(2,'Extração',${valor});
    UPDATE atendimentos SET status='em_execucao',created_at='2026-12-29' WHERE id=1;
    UPDATE itens_atendimento SET executor_id=1,status='executando' WHERE id=1;
    INSERT INTO notas_execucao(item_atendimento_id,usuario_id,texto) VALUES(1,1,'Preservar');
    INSERT INTO termos_atendimento(atendimento_id,documento,usuario_id) VALUES(1,'anexo:1',1);`);
  return {clinica:true, justificativa:'Mudança da indicação', item_id:1, destino_original:'desistencia',
    pago_centavos:10000, procedimento_id:2, saldo_destino_centavos:valor*100};
}

test('troca clínica aproveita quitação, preserva notas, registra autoria e invalida termo antigo',async()=>{
  const dados=await prepararSubstituicao();
  const result=await troca(dados);
  expect(result.data).toMatchObject({aplicado:45,credito:55,restante:0,exigir_termo:true});
  expect(wallet()).toBe(55);
  expect((await troca(dados)).data).toEqual(result.data);
  expect(wallet()).toBe(55);
  expect(one('SELECT sum(valor) total FROM pagamentos').total).toBe(100);
  expect(one('SELECT status FROM atendimentos WHERE id=1').status).toBe('em_execucao');
  expect(one('SELECT * FROM itens_atendimento WHERE procedimento_id=2')).toMatchObject({valor_pago:45,status:'pago',executor_id:1});
  expect(one('SELECT * FROM notas_execucao')).toMatchObject({texto:'Preservar',item_atendimento_id:1});
  expect(one('SELECT * FROM trocas_clinicas')).toMatchObject({origem_id:1,autor_id:1,justificativa:dados.justificativa,termo_anterior:'anexo:1'});
  expect(one('SELECT * FROM termos_atendimento')).toBeUndefined();
  const ficha=await callRoute<{historico:{descricao:string}[]}>(consultarFicha,'/api/clientes/1/ficha',{},createRouteContext({id:'1'}));
  expect(ficha.data.historico.some(h=>h.descricao.includes('substituído por Extração')&&h.descricao.includes(dados.justificativa))).toBe(true);
});

test('diferença volta para pagamento no mesmo atendimento e pode ser recebida',async()=>{
  const dados=await prepararSubstituicao(140);
  const res=await troca(dados);
  expect(res.data).toMatchObject({aplicado:100,restante:40,credito:0});
  expect(one('SELECT status FROM atendimentos WHERE id=1').status).toBe('aguardando_pagamento');
  expect((await receber(40,Number(res.data.item_id))).status).toBe(201);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE procedimento_id=2').valor_pago).toBe(140);
});

test('somente o responsável ou a recepção podem trocar, sempre com justificativa e antes da evolução',async()=>{
  const dados=await prepararSubstituicao();
  expect((await troca({...dados,justificativa:'  '})).status).toBe(400);
  expect((await trocarProcedimento(1,1,2,dados,'outro',true)).status).toBe(403);
  db.sqlite.exec("INSERT INTO prontuario_evolucoes(uuid,atendimento_id,usuario_id,descricao) VALUES('p',1,1,'Registro clínico'); INSERT INTO prontuario_evolucao_itens(evolucao_id,item_atendimento_id) VALUES(1,1)");
  expect((await troca(dados)).status).toBe(409);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(100);
  expect(wallet()).toBe(0);
});

test('dentista responsável pode substituir antes de iniciar, preservando a dispensa antiga',async()=>{
  const dados=await prepararSubstituicao(100);
  db.sqlite.exec("UPDATE atendimentos SET created_at='2026-10-01' WHERE id=1; UPDATE itens_atendimento SET status='pago' WHERE id=1");
  const res=await trocarProcedimento(1,1,1,dados,'resp',true);
  expect(res.body).toMatchObject({aplicado:100,credito:0,exigir_termo:false});
});

import { PUT as vincularTroca } from '@/app/api/atendimentos/[id]/termo/route';
import { addDaysToClinicDateKey, getClinicDateKey } from '@/lib/time';

test('troca aceita novo termo, recusa o anterior e impede evolução tardia na origem',async()=>{
  const dados=await prepararSubstituicao();
  db.sqlite.exec(`INSERT INTO anexos_cliente (cliente_id,usuario_id,nome_arquivo,tipo_arquivo,caminho,tamanho)
    VALUES(1,1,'Antigo','application/pdf','original.pdf',10),(1,1,'Novo','application/pdf','novo.pdf',10)`);
  expect((await troca(dados)).status).toBe(200);
  const vincular=(chave:string)=>callRoute(vincularTroca,'/api/atendimentos/1/termo',{method:'PUT',body:{chave}},createRouteContext({id:'1'}));
  expect((await vincular('anexo:1')).status).toBe(409);
  expect((await vincular('anexo:2')).status).toBe(200);
  expect(()=>db.sqlite.exec("INSERT INTO prontuarios(item_atendimento_id,usuario_id,descricao) VALUES(1,1,'Evolução atrasada')")).toThrow('substituído');
});

test('diferença pode ser programada sem novo recebimento',async()=>{
  const dados=await prepararSubstituicao(140);
  const res=await troca(dados);
  const dia=addDaysToClinicDateKey(getClinicDateKey(),1);
  const prog=await callRoute(pagar,'/api/atendimentos/1/pagamentos',{method:'POST',body:{valor:0,metodo:'dinheiro',alocacoes:[],
    programar_dinheiro:{item_id:res.data.item_id,dia}}},createRouteContext({id:'1'}));
  expect(prog.status).toBe(200);
  expect(prog.data).toMatchObject({programado:true});
  expect(one('SELECT * FROM quitacoes_dinheiro')).toMatchObject({item_id:res.data.item_id,dia});
  expect(one('SELECT sum(valor) n FROM pagamentos').n).toBe(100);
});

test('programação anterior fica no histórico e somente a entrada é aproveitada',async()=>{
  await receber(60);
  const dados=await prepararDadosParciais();
  const res=await troca(dados);
  expect(res.data).toMatchObject({aplicado:60,restante:20,credito:0});
  expect(one('SELECT count(*) n FROM quitacoes_dinheiro').n).toBe(0);
  expect(one('SELECT quitacao_anterior FROM trocas_clinicas').quitacao_anterior).toBe('2027-03-01');
  expect(one('SELECT sum(valor) n FROM pagamentos').n).toBe(60);
  async function prepararDadosParciais(){
    const {prepararQuitacoes}=await import('@/lib/helpers/quitacaoDinheiro');
    await prepararQuitacoes();
    db.sqlite.exec(`INSERT INTO procedimentos(id,nome,valor) VALUES(2,'Extração',80);
      UPDATE atendimentos SET status='em_execucao' WHERE id=1;
      INSERT INTO quitacoes_dinheiro(item_id,dia,registrado_por) VALUES(1,'2027-03-01',1);`);
    return {clinica:true,justificativa:'Indicação revista',destino_original:'desistencia',procedimento_id:2,saldo_destino_centavos:8000};
  }
});

import { POST as usarSaldo, GET as consultarSaldoVisita } from '@/app/api/atendimentos/[id]/saldo/route';

const linhaCredito=(item:number,usar:number,devido=10000,etapa:number|null=null)=>({item,etapa,usar,devido});
function usarNaVisita(disponivel:number,linhas:ReturnType<typeof linhaCredito>[],key='uso',cliente=1){
  return callRoute(usarSaldo,'/api/atendimentos/1/saldo',{method:'POST',headers:{'Idempotency-Key':key},
    body:{cliente,disponivel,linhas}},createRouteContext({id:'1'}));
}

test('saldo parcial permite receber a diferença sem duplicar o caixa',async()=>{
  await post(creditar,{valor:75});
  const linhas=[linhaCredito(1,4500)];
  expect((await usarNaVisita(7500,linhas)).data).toMatchObject({aplicado:45,saldo:30});
  expect((await usarNaVisita(7500,linhas)).status).toBe(200);
  expect(wallet()).toBe(30);
  expect(one('SELECT count(*) n FROM pagamentos').n).toBe(0);
  expect((await receber(55)).status).toBe(201);
  expect(one('SELECT valor_pago,status FROM itens_atendimento WHERE id=1')).toMatchObject({valor_pago:100,status:'pago'});
  expect(one('SELECT sum(valor) n FROM pagamentos').n).toBe(55);
  const r=await callRoute(consultarSaldoVisita,'/api/atendimentos/1/saldo',{},createRouteContext({id:'1'}));
  expect(r.data).toMatchObject({saldo:30,usos:[{valor:45}]});
});

test('usa crédito legado em vários itens sem cobrar outra vez e rejeita concorrência',async()=>{
  db.sqlite.exec("UPDATE financeiro_configuracao SET creditos_rastreaveis=0; INSERT INTO saldo_clientes(cliente_id,saldo) VALUES(1,150)");
  const linhas=[linhaCredito(1,10000),linhaCredito(2,5000)];
  const resultados=await Promise.all([usarNaVisita(15000,linhas,'a'),usarNaVisita(15000,linhas,'b')]);
  expect(resultados.filter(r=>r.status===200)).toHaveLength(1);
  expect(wallet()).toBe(0);
  expect(one('SELECT sum(valor_pago) n FROM itens_atendimento').n).toBe(150);
  expect(one('SELECT count(*) n FROM pagamentos').n).toBe(0);
});

test('não usa saldo alheio, acima do devido, em sessão incorreta ou fora da etapa',async()=>{
  await post(creditar,{valor:150});
  expect((await usarNaVisita(15000,[linhaCredito(1,100)],'a',2)).status).toBe(404);
  expect((await usarNaVisita(15000,[linhaCredito(3,100)])).status).toBe(409);
  expect((await usarNaVisita(15000,[linhaCredito(1,11000,11000)])).status).toBe(409);
  expect((await usarNaVisita(15000,[linhaCredito(1,1000),linhaCredito(2,1000,10000,99)])).status).toBe(409);
  db.sqlite.exec("UPDATE atendimentos SET status='em_execucao'");
  expect((await usarNaVisita(15000,[linhaCredito(1,1000)])).status).toBe(409);
  expect(wallet()).toBe(150);
  expect(one('SELECT sum(valor_pago) n FROM itens_atendimento').n).toBe(0);
});

test('aplica o saldo somente na sessão selecionada',async()=>{
  await post(creditar,{valor:100});
  db.sqlite.exec(`UPDATE procedimentos SET tem_etapas=1;
    INSERT INTO procedimento_etapas_modelo(id,procedimento_id,nome,valor,ordem) VALUES (1,1,'A',60,1),(2,1,'B',40,2)`);
  expect((await usarNaVisita(10000,[linhaCredito(1,3000,4000,2)])).status).toBe(200);
  expect(await somarAlocacoesAtivasDaEtapa(1,1)).toBe(0);
  expect(await somarAlocacoesAtivasDaEtapa(1,2)).toBe(30);
});

import { retirarComCredito, diferencas, conciliarDiferenca } from '@/modules/financeiro/server';

test('remoção em grupo devolve apenas os valores pagos e preserva as origens',async()=>{
  await receber(100,1);
  await receber(35,2);
  db.sqlite.exec("UPDATE atendimentos SET status='avaliacao' WHERE id=1");
  const res=await retirarComCredito(1,1,1,1,[1,2]);
  expect(res.body).toMatchObject({credito:135});
  expect(wallet()).toBe(135);
  expect(one('SELECT count(*) n FROM pagamentos_alocacoes').n).toBe(2);
  expect(one('SELECT count(*) n FROM financeiro_desistencias').n).toBe(2);
  expect((await retirarComCredito(1,1,1,1,[1,2])).status).toBe(409);
  expect(wallet()).toBe(135);
});

test('legado: 960 recebidos, 160 alocados, saldo 800 uma vez e 350 após três extrações',async()=>{
  db.sqlite.exec(`INSERT INTO pagamentos(id,atendimento_id,recebido_por_id,valor,metodo) VALUES(1,1,1,960,'pix');
    INSERT INTO pagamentos_alocacoes(pagamento_id,item_atendimento_id,valor_alocado) VALUES(1,1,80),(1,2,80);
    UPDATE itens_atendimento SET valor_pago=80,valor_final=80,status='pago' WHERE atendimento_id=1;
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final)
      VALUES (4,1,1,1,150,150),(5,1,1,1,150,150),(6,1,1,1,150,150);`);
  const d={cliente:1,pagamento:1,centavos:80000};
  expect(await diferencas(1,2)).toEqual([]);
  expect(await diferencas(1,1)).toEqual([d]);
  expect((await conciliarDiferenca(1,1,1,{...d,centavos:80001})).status).toBe(409);
  for(let i=0;i<2;i++) expect((await conciliarDiferenca(1,1,1,d)).status).toBe(200);
  expect(wallet()).toBe(800);
  expect(await diferencas(1,1)).toEqual([]);
  const res=await post(usarSaldo,{cliente:1,disponivel:80000,linhas:[4,5,6].map(item=>({item,etapa:null,devido:15000,usar:15000}))},1,'usar-3');
  expect(res.status).toBe(200);
  expect(wallet()).toBe(350);
  expect(one('SELECT sum(valor) n FROM pagamentos').n).toBe(960);
  expect((await cancel(1)).status).toBe(409);
});

import { DELETE as retirarItem } from '@/app/api/atendimentos/[id]/itens/route';
test('a lixeira devolve o pagamento integral apenas uma vez na unidade correta',async()=>{
  await receber();
  db.sqlite.exec("UPDATE atendimentos SET status='avaliacao' WHERE id=1");
  const excluir=()=>callRoute(retirarItem,'/api/atendimentos/1/itens',{method:'DELETE',searchParams:{item_id:'1'}},createRouteContext({id:'1'}));
  expect((await excluir()).status).toBe(200);
  expect((await excluir()).status).toBe(409);
  expect(wallet()).toBe(100);
  expect(one('SELECT count(*) n FROM pagamentos WHERE cancelado=0').n).toBe(1);
});
