import { readFileSync } from 'node:fs';
import { createSqliteDb } from '../helpers/sqlite-db.cjs';
import { __setMockDb, __resetMocks } from '../../__mocks__/opennextjs-cloudflare';
import { callRoute, createRouteContext } from '../helpers/api-test-helper';
import { POST as selecionar } from '@/app/api/atendimentos/[id]/selecionar-hoje/route';
import { POST as chegou } from '@/app/api/agendamentos/[id]/chegou/route';
import { POST as adicionarItem } from '@/app/api/atendimentos/[id]/itens/route';
import { POST as criarAtendimento } from '@/app/api/atendimentos/route';
import { PUT as atualizarItem } from '@/app/api/atendimentos/[id]/itens/[itemId]/route';
import { GET as fila } from '@/app/api/fila/[slug]/route';
import { GET as painel } from '@/app/api/painel-tv/[slug]/route';

jest.mock('@/lib/auth/jwt', () => ({
  extractToken: jest.fn().mockReturnValue('test'),
  verifyToken: jest.fn().mockResolvedValue({ sub: 1, role: 'admin', roles: ['admin'], unidade_ids: [1], unidade_atual: 1 }),
}));
let db: ReturnType<typeof createSqliteDb>;
beforeEach(() => {
  db = createSqliteDb();
  __setMockDb(db.binding);
  db.sqlite.exec(`
    INSERT INTO unidades(id,nome) VALUES (1,'Teste');
    INSERT INTO usuarios(id,nome,email,role) VALUES (1,'Operador','operador@example.test','admin');
    INSERT INTO categorias(id,nome,slug) VALUES (1,'Execução','geral'),(2,'Ortodontia','orto');
    INSERT INTO categoria_roles(categoria_id,role) VALUES (1,'executor'),(1,'admin'),(2,'ortodontista');
    INSERT INTO clientes(id,nome) VALUES (1,'Paciente');
    INSERT INTO procedimentos(id,nome,valor) VALUES (1,'Simples',100),(2,'Etapas',200);
    INSERT INTO procedimento_etapas_modelo(id,procedimento_id,nome,valor,ordem) VALUES (1,2,'Etapa 1',100,1),(2,2,'Etapa 2',100,2);
    INSERT INTO atendimentos(id,cliente_id,unidade_id,status,created_at) VALUES (1,1,1,'aguardando_pagamento','2020-01-01T12:00:00.000Z');
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_pago,valor_original,valor_final)
      VALUES (1,1,1,1,100,100,100,100);
    INSERT INTO pagamentos(id,atendimento_id,recebido_por_id,valor,metodo) VALUES (1,1,1,100,'pix');
    INSERT INTO pagamentos_alocacoes(id,pagamento_id,item_atendimento_id,valor_alocado) VALUES (1,1,1,100);
    INSERT INTO itens_atendimento_destinos(atendimento_id,item_atendimento_id,destino_status) VALUES (1,1,'fazer_hoje');
    INSERT INTO anexos_cliente(id,cliente_id,usuario_id,nome_arquivo,tipo_arquivo,caminho,tamanho)
      VALUES(1,1,1,'Termo','application/pdf','termo.pdf',200);
    INSERT INTO termos_atendimento(atendimento_id,documento,usuario_id) VALUES(1,'anexo:1',1);
  `);
});
afterEach(() => { __resetMocks(); db.sqlite.close(); });

function snapshot() {
  return Object.fromEntries(['atendimentos','itens_atendimento','itens_atendimento_destinos','agendamentos','pagamentos_alocacoes'].map(t => [t, db.sqlite.prepare(`SELECT * FROM ${t} ORDER BY id`).all()]));
}
function selecionarDestino(destino_status: string, acao_final = 'liberar_execucao') {
  return callRoute(selecionar, '/api/atendimentos/1/selecionar-hoje', { method: 'POST', body: { acao_final, destinos: [{ item_id: 1, destino_status }] } }, createRouteContext({ id: '1' }));
}

test('recusa de continuação preserva os destinos anteriores e todo o atendimento', async () => {
  const before = snapshot();
  expect((await selecionarDestino('fazer_hoje', 'finalizar_continuacao')).status).toBe(400);
  expect(snapshot()).toEqual(before);
});

test('item de outro atendimento é recusado antes de persistir destinos', async () => {
  const before = snapshot();
  const result = await callRoute(selecionar, '/api/atendimentos/1/selecionar-hoje', { method: 'POST', body: { destinos: [{ item_id: 999, destino_status: 'pago_sem_data' }] } }, createRouteContext({ id: '1' }));
  expect(result.status).toBe(400);
  expect(snapshot()).toEqual(before);
});

test('falha após criar agenda e mover pagamento reverte também exclusões e destinos', async () => {
  db.sqlite.exec("CREATE TRIGGER falha_exclusao BEFORE DELETE ON itens_atendimento BEGIN SELECT RAISE(ABORT,'falha injetada'); END;");
  const before = snapshot();
  expect((await selecionarDestino('pago_sem_data')).status).toBe(500);
  expect(snapshot()).toEqual(before);
});

test('seleção bem-sucedida conserva valores e vincula pagamento ao agendamento recém-criado', async () => {
  expect((await selecionarDestino('pago_sem_data')).status).toBe(200);
  const agendamento = db.sqlite.prepare('SELECT * FROM agendamentos').get();
  expect(agendamento).toMatchObject({ valor: 100, valor_pago: 100, pago: 1, status: 'pendente' });
  expect(db.sqlite.prepare('SELECT item_atendimento_id,agendamento_id,valor_alocado FROM pagamentos_alocacoes').get()).toEqual({ item_atendimento_id: null, agendamento_id: agendamento.id, valor_alocado: 100 });
  expect(db.sqlite.prepare('SELECT id FROM itens_atendimento').all()).toEqual([]);
});

test('divisão legada de etapas mantém cada alocação vinculada ao item ou agenda correto', async () => {
  db.sqlite.exec(`UPDATE itens_atendimento SET procedimento_id=2,valor=200,valor_original=200,valor_final=200 WHERE id=1;
    UPDATE pagamentos_alocacoes SET etapa_modelo_id=1 WHERE id=1;`);
  const result = await callRoute(selecionar, '/api/atendimentos/1/selecionar-hoje', { method: 'POST', body: { destinos: [
    { item_id: 1, etapa_modelo_id: 1, destino_status: 'fazer_hoje' },
    { item_id: 1, etapa_modelo_id: 2, destino_status: 'nao_pago_sem_data' },
  ] } }, createRouteContext({ id: '1' }));
  expect(result.status).toBe(200);
  const item = db.sqlite.prepare('SELECT id,etapa_modelo_id,valor_pago FROM itens_atendimento').get();
  expect(item).toMatchObject({ etapa_modelo_id: 1, valor_pago: 100 });
  expect(db.sqlite.prepare('SELECT item_atendimento_id FROM pagamentos_alocacoes').get().item_atendimento_id).toBe(item.id);
  expect(db.sqlite.prepare('SELECT etapa_modelo_id,valor_pago FROM agendamentos').get()).toEqual({ etapa_modelo_id: 2, valor_pago: 0 });
});

function agendar(tipo: 'avaliacao' | 'procedimento', vinculado = false) {
  db.sqlite.prepare(`INSERT INTO agendamentos(id,cliente_id,unidade_id,tipo,status,procedimento_id,item_atendimento_origem_id,atendimento_origem_id,valor,valor_pago)
    VALUES (1,1,1,?,'agendado',?,?,?,100,100)`).run(tipo, tipo === 'procedimento' ? 1 : null, vinculado ? 1 : null, vinculado ? 1 : null);
}
function registrarChegada() {
  return callRoute<{ id: number }>(chegou, '/api/agendamentos/1/chegou', { method: 'POST', body: { agendamento_ids: [1] } }, createRouteContext({ id: '1' }));
}

test.each(['avaliacao', 'procedimento'] as const)('falha ao concluir chegada de %s desfaz atendimento e itens novos', async tipo => {
  agendar(tipo);
  db.sqlite.exec("CREATE TRIGGER falha_chegada BEFORE UPDATE OF status ON agendamentos WHEN NEW.status='realizado' BEGIN SELECT RAISE(ABORT,'falha injetada'); END;");
  const before = snapshot();
  expect((await registrarChegada()).status).toBe(500);
  expect(snapshot()).toEqual(before);
});

test.each(['avaliacao', 'procedimento'] as const)('chegada de %s mantém o vínculo com o atendimento criado no lote', async tipo => {
  agendar(tipo);
  const result = await registrarChegada();
  expect(result.status).toBe(201);
  expect(result.data.id).toBeGreaterThan(1);
  expect(db.sqlite.prepare('SELECT atendimento_sessao_id,status FROM agendamentos').get()).toEqual({ atendimento_sessao_id: result.data.id, status: 'realizado' });
  if (tipo === 'procedimento') expect(db.sqlite.prepare('SELECT atendimento_id,valor_pago FROM itens_atendimento WHERE origem_agendamento_id=1').get()).toEqual({ atendimento_id: result.data.id, valor_pago: 100 });
});

test('falha na chegada vinculada preserva o encerramento e os destinos anteriores', async () => {
  db.sqlite.exec("UPDATE atendimentos SET status='encerrado',finalizado_at='2020-01-01T15:00:00.000Z' WHERE id=1;");
  agendar('procedimento', true);
  db.sqlite.exec("CREATE TRIGGER falha_chegada BEFORE UPDATE OF status ON agendamentos WHEN NEW.status='realizado' BEGIN SELECT RAISE(ABORT,'falha injetada'); END;");
  const before = snapshot();
  expect((await registrarChegada()).status).toBe(500);
  expect(snapshot()).toEqual(before);
});


test.each(['avaliacao', 'procedimento'] as const)('chegada de %s preenche a fila geral', async tipo => {
  agendar(tipo);
  const result = await registrarChegada();
  expect(result.status).toBe(201);
  expect(db.sqlite.prepare('SELECT categoria_id FROM atendimentos WHERE id=?').get(result.data.id).categoria_id).toBe(1);
});

test('sessão ortodôntica entra na fila de ortodontia', async () => {
  agendar('procedimento');
  db.sqlite.exec('UPDATE procedimentos SET categoria_id=2 WHERE id=1');
  const result = await registrarChegada();
  expect(result.status).toBe(201);
  expect(db.sqlite.prepare('SELECT categoria_id FROM atendimentos WHERE id=?').get(result.data.id).categoria_id).toBe(2);
});

test.each([null, 2])('chegada vinculada recupera fila ausente e preserva fila existente (%s)', async categoriaId => {
  agendar('procedimento', true);
  db.sqlite.prepare('UPDATE atendimentos SET categoria_id=? WHERE id=1').run(categoriaId);
  const result = await registrarChegada();
  expect(result.status).toBe(201);
  expect(result.data.id).toBe(1);
  expect(db.sqlite.prepare('SELECT categoria_id FROM atendimentos WHERE id=1').get().categoria_id).toBe(categoriaId ?? 1);
});

test('aceita chegada de procedimentos de categorias diferentes no mesmo atendimento', async () => {
  agendar('procedimento');
  db.sqlite.exec(`
    UPDATE procedimentos SET categoria_id=1 WHERE id=1;
    UPDATE procedimentos SET categoria_id=2 WHERE id=2;
    INSERT INTO agendamentos(id,cliente_id,unidade_id,tipo,status,procedimento_id,valor)
      VALUES (2,1,1,'procedimento','pendente',2,200);
  `);
  const result=await callRoute<{ id: number }>(chegou,'/api/agendamentos/1/chegou',{method:'POST',body:{agendamento_ids:[1,2]}},createRouteContext({id:'1'}));
  expect(result.status).toBe(201);
  expect(db.sqlite.prepare('SELECT procedimento_id FROM itens_atendimento WHERE atendimento_id = ? ORDER BY procedimento_id').all(result.data.id)).toEqual([{ procedimento_id: 1 }, { procedimento_id: 2 }]);
});

test('adiciona categorias diferentes e encaminha cada procedimento à sua fila e painel', async () => {
  db.sqlite.exec(`
    UPDATE procedimentos SET categoria_id=1 WHERE id=1;
    UPDATE procedimentos SET categoria_id=2, tem_etapas=0 WHERE id=2;
    UPDATE atendimentos SET status='avaliacao', categoria_id=1 WHERE id=1;
    INSERT INTO categoria_roles(categoria_id,role) VALUES (2,'admin');
  `);
  const added = await callRoute(adicionarItem, '/api/atendimentos/1/itens', {
    method: 'POST', body: { procedimento_id: 2 },
  }, createRouteContext({ id: '1' }));
  expect(added.status).toBe(201);
  db.sqlite.exec("UPDATE atendimentos SET status='em_execucao' WHERE id=1; UPDATE itens_atendimento SET status='pago' WHERE atendimento_id=1");

  for (const [slug, expected] of [['geral', 1], ['orto', 2]] as const) {
    const queue = await callRoute<{ disponiveis: { procedimento_id: number }[] }>(fila, `/api/fila/${slug}`, { searchParams: { executor_id: '1' } }, createRouteContext({ slug }));
    expect(queue.status).toBe(200);
    expect(queue.data.disponiveis.map(item => item.procedimento_id)).toEqual([expected]);
    const screen = await callRoute<{ pacientes: { procedimentos: string[] }[] }>(painel, `/api/painel-tv/${slug}`, {}, createRouteContext({ slug }));
    expect(screen.status).toBe(200);
    expect(screen.data.pacientes[0].procedimentos).toEqual([expected === 1 ? 'Simples' : 'Etapas']);
  }
});

test('valida a categoria do procedimento ao designar profissional e ao definir o destino', async () => {
  db.sqlite.exec(`
    UPDATE procedimentos SET categoria_id=2 WHERE id=1;
    UPDATE atendimentos SET categoria_id=1 WHERE id=1;
    INSERT INTO usuarios(id,nome,email,role) VALUES
      (2,'Executor','executor@example.test','executor'),(3,'Orto','orto@example.test','executor');
    INSERT INTO usuario_roles(usuario_id,role) VALUES (2,'executor'),(3,'ortodontista');
  `);
  const ctx = createRouteContext({ id: '1', itemId: '1' });
  const wrong = await callRoute(atualizarItem, '/api/atendimentos/1/itens/1', { method: 'PUT', body: { executor_id: 2 } }, ctx);
  expect(wrong.status).toBe(400);
  const correct = await callRoute(atualizarItem, '/api/atendimentos/1/itens/1', { method: 'PUT', body: { executor_id: 3 } }, ctx);
  expect(correct.status).toBe(200);
  expect(db.sqlite.prepare('SELECT executor_id FROM itens_atendimento WHERE id=1').get().executor_id).toBe(3);

  const destination = (executor_id: number) => callRoute(selecionar, '/api/atendimentos/1/selecionar-hoje', {
    method: 'POST', body: { destinos: [{ item_id: 1, destino_status: 'fazer_hoje', executor_id }] },
  }, createRouteContext({ id: '1' }));
  expect((await destination(2)).status).toBe(400);
  expect((await destination(3)).status).toBe(200);
});

test('abertura direta aceita profissionais de categorias diferentes no mesmo atendimento', async () => {
  db.sqlite.exec(`
    UPDATE atendimentos SET status='encerrado' WHERE id=1;
    UPDATE procedimentos SET categoria_id=1 WHERE id=1;
    UPDATE procedimentos SET categoria_id=2 WHERE id=2;
    INSERT INTO usuarios(id,nome,email,role) VALUES
      (2,'Executor','executor@example.test','executor'),(3,'Orto','orto@example.test','executor');
    INSERT INTO usuario_roles(usuario_id,role) VALUES (2,'executor'),(3,'ortodontista');
  `);
  const result = await callRoute<{ id: number }>(criarAtendimento, '/api/atendimentos', {
    method: 'POST', body: { cliente_id: 1, tipo_orto: true, procedimentos: [
      { procedimento_id: 1, executor_id: 2 }, { procedimento_id: 2, executor_id: 3 },
    ] },
  });
  expect(result.status).toBe(201);
  expect(db.sqlite.prepare('SELECT procedimento_id, executor_id FROM itens_atendimento WHERE atendimento_id=? ORDER BY procedimento_id').all(result.data.id))
    .toEqual([{ procedimento_id: 1, executor_id: 2 }, { procedimento_id: 2, executor_id: 3 }]);
});

test('fila inativa impede chegada sem deixar atendimento sem categoria', async () => {
  agendar('avaliacao');
  db.sqlite.exec('UPDATE categorias SET ativo=0 WHERE id=1');
  const before=snapshot();
  expect((await registrarChegada()).status).toBe(409);
  expect(snapshot()).toEqual(before);
});

test('backfill recupera histórico, respeita unidade, preserva fila existente e é idempotente', () => {
  agendar('procedimento');
  db.sqlite.exec(`
    INSERT INTO unidades(id,nome) VALUES (2,'Outra unidade');
    UPDATE procedimentos SET categoria_id=2 WHERE id=1;
    UPDATE atendimentos SET agendamento_id=1,status='encerrado' WHERE id=1;
    INSERT INTO agendamentos(id,cliente_id,unidade_id,tipo,status) VALUES
      (2,1,1,'avaliacao','realizado'),(3,1,1,'avaliacao','realizado'),(4,1,1,'procedimento','realizado');
    INSERT INTO atendimentos(id,cliente_id,unidade_id,status,categoria_id,agendamento_id) VALUES
      (2,1,1,'avaliacao',NULL,2),(3,1,1,'em_execucao',1,3),(4,1,2,'avaliacao',NULL,1),
      (5,1,1,'avaliacao',NULL,NULL),(6,1,1,'em_execucao',NULL,4);
    UPDATE procedimentos SET categoria_id=1 WHERE id=2;
    INSERT INTO itens_atendimento(atendimento_id,procedimento_id,criado_por_id,valor)
      VALUES (6,1,1,100),(6,2,1,200);
  `);
  const migracao=readFileSync('lib/migrations/backfill_categorias_atendimentos_agenda.sql','utf8');
  db.sqlite.exec(migracao);
  const categorias=db.sqlite.prepare('SELECT id,categoria_id FROM atendimentos ORDER BY id').all();
  expect(categorias).toEqual([
    {id:1,categoria_id:2},{id:2,categoria_id:1},{id:3,categoria_id:1},
    {id:4,categoria_id:null},{id:5,categoria_id:null},{id:6,categoria_id:null},
  ]);
  expect(db.sqlite.prepare('SELECT status FROM atendimentos WHERE id=1').get().status).toBe('encerrado');
  db.sqlite.exec(migracao);
  expect(db.sqlite.prepare('SELECT id,categoria_id FROM atendimentos ORDER BY id').all()).toEqual(categorias);
});

test.each([50,100])('Agenda confere pagamento de %i e termo antes de liberar',async valor=>{
  agendar('procedimento');
  db.sqlite.prepare('UPDATE agendamentos SET valor_pago=?').run(valor);
  db.sqlite.exec("INSERT INTO anexos_cliente(id,cliente_id,usuario_id,nome_arquivo,tipo_arquivo,caminho,tamanho) VALUES(55,1,1,'Termo','application/pdf','abc.pdf',123)");
  const chegada=(termo?:string)=>callRoute(chegou,'/api/agendamentos/1/chegou',
    {method:'POST',body:{via_agenda:true,agendamento_ids:[1],termo}},createRouteContext({id:'1'}));
  if(valor===100){
    const antes=snapshot();
    expect((await chegada()).status).toBe(428);
    expect(snapshot()).toEqual(antes);
  }
  expect((await chegada('anexo:55')).status).toBe(201);
  expect(db.sqlite.prepare('SELECT status FROM atendimentos ORDER BY id DESC LIMIT 1').get()).toEqual({
    status:valor===100?'em_execucao':'aguardando_pagamento'
  });
});

describe('retornos pagos pela recepção',()=>{
  const listar=async()=>callRoute((await import('@/app/api/retornos-pagos/route')).GET,'/api/retornos-pagos?cliente_id=1',{});
  const liberar=async(itens:number[],termo?:string)=>callRoute((await import('@/app/api/retornos-pagos/route')).POST,
    '/api/retornos-pagos',{method:'POST',body:{cliente_id:1,origem:1,itens,termo}});
  const evoluir=async()=>{
    db.sqlite.exec('UPDATE itens_atendimento SET executor_id=1 WHERE id=1');
    return callRoute((await import('@/app/api/execucao/evolucoes/route')).POST,'/api/execucao/evolucoes',{
      method:'POST',body:{item_ids:[1],descricao:'Evolução clínica registrada'}});
  };
  test('libera compra sem data com o termo correto, mantém outro item pago e não duplica a venda',async()=>{
    db.sqlite.exec(`DELETE FROM termos_atendimento;
      UPDATE atendimentos SET created_at='2027-01-01 10:00:00';
      INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_pago,status)
        VALUES(2,1,1,1,120,120,'pago')`);
    expect((await listar()).data).toHaveLength(2);
    expect((await liberar([1])).status).toBe(428);
    expect((await liberar([1],'anexo:99')).status).toBe(428);
    expect((await liberar([1],'anexo:1')).status).toBe(201);
    expect((await liberar([1])).status).toBe(409);
    expect(db.sqlite.prepare('SELECT item_atendimento_origem_id,status FROM agendamentos').all()).toEqual([{item_atendimento_origem_id:2,status:'pendente'}]);
    expect((await evoluir()).status).toBe(201);
    expect((await listar()).data).toMatchObject([{id:2}]);
    expect((await liberar([2])).status).toBe(201);
    expect(db.sqlite.prepare('SELECT count(*) n FROM pagamentos').get().n).toBe(1);
    expect(db.sqlite.prepare('SELECT count(*) n FROM itens_atendimento').get().n).toBe(2);
  });
  test('quitação por item mantém a dívida separada e volta à cobrança após evolução',async()=>{
    agendar('procedimento',true);
    db.sqlite.exec(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_pago,status)
        VALUES(2,1,1,1,120,20,'pendente')`);
    expect((await listar()).data).toMatchObject([{id:1}]);
    expect((await liberar([1,2])).status).toBe(409);
    expect((await liberar([1])).status).toBe(201);
    expect(db.sqlite.prepare('SELECT status FROM agendamentos').get().status).toBe('realizado');
    expect((await evoluir()).status).toBe(201);
    expect(db.sqlite.prepare('SELECT status FROM atendimentos').get().status).toBe('aguardando_pagamento');
    expect(db.sqlite.prepare('SELECT valor_pago FROM itens_atendimento WHERE id=2').get().valor_pago).toBe(20);
  });
  test('não usa o pagamento cancelado nem abre item concluído',async()=>{
    db.sqlite.exec('UPDATE pagamentos SET cancelado=1');
    expect((await listar()).data).toEqual([]);
    expect((await liberar([1])).status).toBe(409);
    db.sqlite.exec("UPDATE pagamentos SET cancelado=0; UPDATE itens_atendimento SET status='concluido'");
    expect((await liberar([1])).status).toBe(409);
  });
});
