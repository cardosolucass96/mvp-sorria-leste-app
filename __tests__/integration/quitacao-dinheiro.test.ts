import {readFileSync} from 'node:fs';
import {createSqliteDb} from '../helpers/sqlite-db.cjs';
import {__setMockDb, __resetMocks} from '../../__mocks__/opennextjs-cloudflare';
import {callRoute,createRouteContext} from '../helpers/api-test-helper';
import {POST as pagar} from '@/app/api/atendimentos/[id]/pagamentos/route';
import {GET as consultar,PUT as mover} from '@/app/api/atendimentos/[id]/route';
import {POST as selecionar} from '@/app/api/atendimentos/[id]/selecionar-hoje/route';
import {POST as evoluir} from '@/app/api/execucao/evolucoes/route';
import {listarQuitacoes} from '@/lib/helpers/quitacaoDinheiro';
import {addDaysToClinicDateKey,getClinicDateKey} from '@/lib/time';

jest.mock('@/lib/auth/jwt',()=>({
  extractToken:jest.fn().mockReturnValue('test'),
  verifyToken:jest.fn(async()=>({sub:1,role:'admin',roles:['admin'],unidade_ids:[1],unidade_atual:1})),
}));
const ctx=createRouteContext({id:'1'});
const amanha=addDaysToClinicDateKey(getClinicDateKey(),1);
let db:ReturnType<typeof createSqliteDb>;
const one=(sql:string)=>db.sqlite.prepare(sql).get();
beforeEach(()=>{
  db=createSqliteDb();__setMockDb(db.binding);
  db.sqlite.exec(`
    INSERT INTO unidades(id,nome) VALUES(1,'A'),(2,'B');
    INSERT INTO usuarios(id,nome,email,role) VALUES(1,'Recepção','adm@test.local','admin'),(2,'Dentista','exec@test.local','executor');
    INSERT INTO clientes(id,nome) VALUES(1,'Teste');
    INSERT INTO procedimentos(id,nome,valor) VALUES(1,'Restauração',100);
    INSERT INTO atendimentos(id,cliente_id,unidade_id,status,created_at) VALUES(1,1,1,'aguardando_pagamento','2026-11-01');
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final,executor_id) VALUES(1,1,1,1,100,100,2);
  `);
});
afterEach(()=>{__resetMocks();db.sqlite.close();});
const receber=(valor:number,extra:Record<string,unknown>,metodo='dinheiro')=>callRoute(pagar,'/api/atendimentos/1/pagamentos',
  {method:'POST',body:{valor,metodo,alocacoes:valor?[{item_id:1,valor}]:[],...extra}},ctx);
const programar=(valor:number,dia=amanha)=>receber(valor,{programar_dinheiro:{item_id:1,dia}},'pix');
const avancar=()=>callRoute(mover,'/api/atendimentos/1',{method:'PUT',body:{status:'em_execucao'}},ctx);

test.each(['','2026-02-30',getClinicDateKey(),'2099-02-30'])('recusa data inválida ou não futura %s',async dia=>{
  expect((await programar(30,dia)).status).toBe(400);
  expect(one('SELECT count(*) n FROM pagamentos').n).toBe(0);
  expect((await avancar()).status).toBe(400);
});

test.each([false,true])('entrada parcial, execução, atraso e quitação sem reabrir a clínica (crédito %s)',async credito=>{
  if(credito) db.sqlite.exec(readFileSync('lib/migrations/financeiro/0001_creditos_rastreaveis.sql','utf8')+';INSERT INTO financeiro_configuracao VALUES(1,1);');
  expect((await programar(30)).status).toBe(201);
  expect((await programar(20)).status).toBe(400);
  expect(one('SELECT sum(valor) n FROM pagamentos').n).toBe(30);
  expect(await listarQuitacoes(1)).toMatchObject([{saldo:70,dia:amanha}]);
  expect(await listarQuitacoes(2)).toEqual([]);
  expect((await callRoute(consultar,'/api/atendimentos/1',{},ctx)).data).toMatchObject({itens:[{quitacao_dinheiro:amanha,valor_pago:30,status:'pendente'}]});
  db.sqlite.exec("UPDATE quitacoes_dinheiro SET dia='2020-01-01'");
  const escolha=await callRoute(selecionar,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{
    acao_final:'liberar_execucao',destinos:[{item_id:1,destino_status:'fazer_hoje',executor_id:2}]}},ctx);
  expect(escolha.status).toBe(200);
  expect((await avancar()).status).toBe(200);
  const evolucao=await callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[1],descricao:'Registro clínico do procedimento'}});
  expect(evolucao.status).toBe(201);
  expect(one('SELECT status FROM atendimentos').status).toBe('finalizado');
  expect((await receber(70,{})).status).toBe(400);
  expect((await receber(71,{quitar_item:1})).status).toBe(400);
  expect((await receber(70,{quitar_item:1},'pix')).status).toBe(400);
  expect((await receber(70,{quitar_item:1})).status).toBe(201);
  expect((await receber(70,{quitar_item:1})).status).toBe(400);
  expect(one('SELECT SUM(valor) n FROM pagamentos').n).toBe(100);
  expect(await listarQuitacoes(1)).toEqual([]);
  expect(one('SELECT status FROM atendimentos').status).toBe('finalizado');
  expect(one('SELECT status FROM itens_atendimento').status).toBe('concluido');
});

test('programação sem entrada não gera caixa e preserva a exigência do termo',async()=>{
  db.sqlite.exec("UPDATE atendimentos SET created_at='2027-01-01'");
  expect((await programar(0)).status).toBe(200);
  expect(one('SELECT count(*) n FROM pagamentos').n).toBe(0);
  expect(await listarQuitacoes(1)).toMatchObject([{saldo:100}]);
  expect((await avancar()).status).toBe(409);
});
