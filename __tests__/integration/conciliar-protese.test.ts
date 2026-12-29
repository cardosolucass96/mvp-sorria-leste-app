import { createSqliteDb } from '../helpers/sqlite-db.cjs';
import { __setMockDb, __resetMocks } from '../../__mocks__/opennextjs-cloudflare';
import { conciliarProtese } from '@/modules/financeiro/server/conciliar-protese';
jest.mock('@/modules/financeiro/server/escopo-conciliacao', () => ({
  ...jest.requireActual('@/modules/financeiro/server/escopo-conciliacao'),
  escopoAutorizado: async (ids: number[]) => ids.join() === '1,1,1,2',
}));
let db: ReturnType<typeof createSqliteDb>;
beforeEach(() => {
  db = createSqliteDb();
  __setMockDb(db.binding);
  db.sqlite.exec(`INSERT INTO unidades(id,nome) VALUES (1,'A');
  INSERT INTO usuarios(id,nome,email,role) VALUES (1,'Teste','teste@example.test','admin');
  INSERT INTO clientes(id,nome) VALUES (1,'Paciente fictício');
  INSERT INTO procedimentos(id,nome,tem_etapas) VALUES (1,'Prótese Total',1);
  INSERT INTO procedimento_etapas_modelo(procedimento_id,nome,ordem) VALUES(1,'Moldagem',1),(1,'Prova',2),(1,'Entrega',3);
  INSERT INTO atendimentos(id,cliente_id,unidade_id,status) VALUES (1,1,1,'finalizado');
  INSERT INTO itens_atendimento(atendimento_id,procedimento_id,criado_por_id,valor,etapa_label) VALUES
  (1,1,1,650,NULL),(1,1,1,650,NULL),(1,1,1,200,'Moldagem'),(1,1,1,200,'Prova'),(1,1,1,250,'Entrega');
  INSERT INTO pagamentos(atendimento_id,recebido_por_id,valor,metodo,cancelado,created_at) VALUES
  (1,1,800,'cartao_credito',1,'2026-10-06'),(1,1,500,'pix',1,'2026-10-06');
  INSERT INTO pagamentos_alocacoes(pagamento_id,item_atendimento_id,valor_alocado) VALUES (1,1,650),(1,2,150),(2,2,500);
  INSERT INTO saldo_clientes(cliente_id,saldo) VALUES(1,650);
  INSERT INTO movimentacoes_saldo(cliente_id,item_atendimento_id,tipo,valor,saldo_anterior,saldo_novo,created_at)
  VALUES(1,2,'estorno',650,0,650,'2026-12-29');`);
});
afterEach(() => {
  __resetMocks();
  db.sqlite.close();
});
const run = (v?: string) => conciliarProtese([1, 1, 1, 2], 1, 1, v);
function one(sql: string) {
  return db.sqlite.prepare(sql).get();
}
test('preserva datas, consolida e não duplica ao repetir', async () => {
  const p = await run();
  expect(p.etapas).toEqual(['Moldagem', 'Prova', 'Entrega']);
  expect(await run(p.versao)).toEqual({ ok: true });
  expect((await run(p.versao)).error).toBeTruthy();
  expect(one('SELECT status FROM atendimentos').status).toBe('aguardando_pagamento');
  expect(one("SELECT sum(valor) n FROM pagamentos WHERE cancelado=0 AND created_at='2026-10-06'").n).toBe(
    1300,
  );
  expect(one('SELECT count(*) n FROM financeiro_desistencias').n).toBe(4);
  expect(one('SELECT saldo FROM saldo_clientes').saldo).toBe(0);
  expect(one('SELECT sum(valor_alocado) n FROM pagamentos_alocacoes WHERE item_atendimento_id=1').n).toBe(
    1300,
  );
  expect(
    JSON.parse(one('SELECT etapas_valores FROM itens_atendimento WHERE id=1').etapas_valores).tratamento
      .etapas,
  ).toEqual(p.etapas);
});
test('bloqueia outra unidade, alterações de saldo e notas clínicas', async () => {
  expect((await conciliarProtese([1, 1, 1, 2], 2, 1)).error).toBeTruthy();
  const p = await run();
  db.sqlite.exec('UPDATE saldo_clientes SET saldo=0');
  expect((await run(p.versao)).error).toBeTruthy();
  db.sqlite.exec(
    "UPDATE saldo_clientes SET saldo=650; INSERT INTO notas_execucao(item_atendimento_id,usuario_id,texto) VALUES(1,1,'Nota clínica')",
  );
  expect((await run(p.versao)).error).toBeTruthy();
});
test('falha no arquivamento reverte todo o lote', async () => {
  const p = await run();
  db.sqlite.exec("CREATE TRIGGER falha BEFORE UPDATE ON atendimentos BEGIN SELECT RAISE(ABORT,'teste'); END");
  await expect(run(p.versao)).rejects.toThrow('teste');
  expect(one('SELECT saldo FROM saldo_clientes').saldo).toBe(650);
  expect(one('SELECT sum(cancelado) n FROM pagamentos').n).toBe(2);
});
