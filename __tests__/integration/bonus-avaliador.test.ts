import { createSqliteDb } from '../helpers/sqlite-db.cjs';
import { __setMockDb, __resetMocks } from '../../__mocks__/opennextjs-cloudflare';
import { callRoute, createRouteContext } from '../helpers/api-test-helper';
import { PUT as editar } from '@/app/api/atendimentos/[id]/itens/[itemId]/route';
import { GET as consultar } from '@/app/api/atendimentos/[id]/route';

let mockRole='atendente';
jest.mock('@/lib/auth/jwt',()=>({
  extractToken:jest.fn().mockReturnValue('test'),
  verifyToken:jest.fn(async()=>({sub:1,role:mockRole,unidade_ids:[1],unidade_atual:1})),
}));
let db:ReturnType<typeof createSqliteDb>;
beforeEach(()=>{
  mockRole='atendente';
  db=createSqliteDb();
  __setMockDb(db.binding);
  db.sqlite.exec(`
    INSERT INTO unidades(id,nome) VALUES(1,'A'),(2,'B');
    INSERT INTO usuarios(id,nome,email,role,ativo) VALUES
      (1,'Recepção','a@test.local','atendente',1),(2,'Avaliador','b@test.local','avaliador',1),
      (3,'Outra unidade','c@test.local','avaliador',1),(4,'Inativo','d@test.local','avaliador',0),
      (5,'Dentista','e@test.local','executor',1);
    INSERT INTO usuario_unidades(usuario_id,unidade_id) VALUES(1,1),(2,1),(3,2),(4,1),(5,1);
    INSERT INTO clientes(id,nome) VALUES(1,'Teste');
    INSERT INTO procedimentos(id,nome,valor) VALUES(1,'Exemplo',100);
    INSERT INTO atendimentos(id,cliente_id,unidade_id,status) VALUES(1,1,1,'aguardando_pagamento');
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final,valor_pago,status)
      VALUES(1,1,1,1,100,100,0,'pendente');
  `);
});
afterEach(()=>{__resetMocks();db.sqlite.close();});
const salvar=(body:Record<string,unknown>)=>callRoute(editar,'/api/atendimentos/1/itens/1',{method:'PUT',body},createRouteContext({id:'1',itemId:'1'}));
const ficha=()=>callRoute(consultar,'/api/atendimentos/1',{},createRouteContext({id:'1'}));

test.each([1,3,4,5,999])('rejeita avaliador sem acesso ou perfil ativo %i',async id=>{
  const resposta=await salvar({bonus_avaliador_id:id,valor_final:0});
  expect(resposta.status).toBe(400);
  expect(db.sqlite.prepare('SELECT valor_final FROM itens_atendimento').get().valor_final).toBe(100);
});
test('apenas recepção e administração podem registrar bônus no pagamento',async()=>{
  mockRole='avaliador';
  expect((await salvar({bonus_avaliador_id:2,valor_final:0})).status).toBe(403);
  mockRole='atendente';
  db.sqlite.exec("UPDATE atendimentos SET status='avaliacao'");
  expect((await salvar({bonus_avaliador_id:2,valor_final:0})).status).toBe(409);
});

test('cortesia identifica o avaliador e o operador e preserva o desconto ao desfazer',async()=>{
  db.sqlite.exec("UPDATE itens_atendimento SET valor_original=120,desconto_valor=20,desconto_motivo='Ajuste'");
  expect((await salvar({bonus_avaliador_id:2})).status).toBe(200);
  expect((await ficha()).data).toMatchObject({total:0,total_pago:0,itens:[{valor_final:0,valor_pago:0,status:'pago',bonus:{avaliador_id:2,nome:'Avaliador',valor:100,forma_pagamento:'Cortesia',metodo_base:'cortesia'}}]});
  expect(db.sqlite.prepare('SELECT registrado_por FROM bonus_procedimentos').get().registrado_por).toBe(1);
  expect(db.sqlite.prepare('SELECT count(*) n FROM pagamentos').get().n).toBe(0);
  expect((await salvar({valor_final:50})).status).toBe(409);
  expect((await salvar({bonus_avaliador_id:null})).status).toBe(200);
  expect((await ficha()).data).toMatchObject({total:100,itens:[{valor_original:120,valor_final:100,desconto_valor:20,desconto_motivo:'Ajuste',status:'pendente'}]});
});
test('não converte pagamento parcial em cortesia',async()=>{
  db.sqlite.exec("UPDATE itens_atendimento SET valor_pago=30");
  expect((await salvar({bonus_avaliador_id:2})).status).toBe(409);
  expect(db.sqlite.prepare('SELECT valor_pago FROM itens_atendimento').get().valor_pago).toBe(30);
});

test('a cortesia permanece disponível para um retorno sem data sem duplicar venda',async()=>{
  const {POST}=await import('@/app/api/atendimentos/[id]/selecionar-hoje/route');
  const {GET}=await import('@/app/api/retornos-pagos/route');
  expect((await salvar({bonus_avaliador_id:2})).status).toBe(200);
  const res=await callRoute(POST,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{
    acao_final:'finalizar_continuacao',destinos:[{item_id:1,destino_status:'pago_sem_data'}]}},createRouteContext({id:'1'}));
  expect(res.status).toBe(200);
  expect((await callRoute(GET,'/api/retornos-pagos',{searchParams:{cliente_id:'1'}})).data).toMatchObject([{id:1,cortesia:1}]);
  expect((await ficha()).data).toMatchObject({itens:[{bonus:{nome:'Avaliador'}}]});
});

test('a evolução de uma cortesia não gera comissão de execução',async()=>{
  const {POST}=await import('@/app/api/execucao/evolucoes/route');
  expect((await salvar({bonus_avaliador_id:2})).status).toBe(200);
  mockRole='admin';
  db.sqlite.exec(`
    UPDATE procedimentos SET comissao_execucao=10;
    UPDATE atendimentos SET status='em_execucao',created_at='2020-11-01T12:00:00Z';
    UPDATE itens_atendimento SET executor_id=5;
  `);
  const resposta=await callRoute(POST,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[1],descricao:'Registro clínico de teste'}});
  expect(resposta.status).toBe(201);
  expect(db.sqlite.prepare('SELECT count(*) n FROM comissoes').get().n).toBe(0);
});
