import { createSqliteDb } from '../helpers/sqlite-db.cjs';
import { __setMockDb, __resetMocks } from '../../__mocks__/opennextjs-cloudflare';
import { callRoute } from '../helpers/api-test-helper';
import { GET as atendimentos } from '@/app/api/atendimentos/route';
import { GET as clientes } from '@/app/api/clientes/route';

let mockDentista = false;
jest.mock('@/lib/auth/jwt', () => ({
  extractToken: jest.fn().mockReturnValue('test'),
  verifyToken: jest.fn(async () => ({ sub: 1, role: mockDentista ? 'avaliador' : 'admin', unidade_ids: [1], unidade_atual: 1 })),
}));
let db: ReturnType<typeof createSqliteDb>;
beforeEach(() => {
  mockDentista = false;
  db = createSqliteDb();
  __setMockDb(db.binding);
  db.sqlite.exec(`
    INSERT INTO unidades(id,nome) VALUES (1,'A'),(2,'B');
    INSERT INTO usuarios(id,nome,email,role) VALUES (1,'Adm','a@test.local','admin');
    INSERT INTO categorias(id,nome,slug) VALUES (1,'Execução','geral');
    INSERT INTO clientes(id,nome,telefone) VALUES (1,'MÁRIA França','(85) 9876-1234'),(2,'Maria Silva',NULL);
    INSERT INTO procedimentos(id,nome,valor,categoria_id,comissao_execucao) VALUES(1,'Exemplo',100,1,10);
    WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<80)
    INSERT INTO atendimentos(id,cliente_id,unidade_id,status,categoria_id,created_at)
    SELECT n,CASE WHEN n=1 THEN 1 ELSE 2 END,CASE WHEN n=80 THEN 2 ELSE 1 END,
      CASE WHEN n<=40 THEN 'avaliacao' ELSE 'aguardando_pagamento' END,1,'2026-01-01' FROM seq;
    INSERT INTO itens_atendimento(atendimento_id,procedimento_id,criado_por_id,valor,status)
    VALUES(40,1,1,100,'pago');
  `);
});
afterEach(() => { __resetMocks(); db.sqlite.close(); });
type Card = { id: number; total_coluna: number; status: string };
const cards = (searchParams: Record<string,string>) => callRoute<Card[]>(atendimentos, '/api/atendimentos', {searchParams});

test('limita por coluna, mantém contagens, resumos, desempate, unidade e lista completa', async () => {
  const {data} = await cards({kanban:'1'});
  expect(data).toHaveLength(32);
  expect(data[0]).toMatchObject({id:79,total_coluna:39});
  expect(data[16]).toMatchObject({id:40,total_coluna:40,procedimentos_resumo:'Exemplo'});
  expect(data[0]).not.toHaveProperty('cliente_telefone');
  const mais = await cards({kanban:'1','mais.avaliacao':'48'});
  expect(mais.data).toHaveLength(56);
  expect(mais.data.at(-1)?.id).toBe(1);
  expect((await cards({})).data).toHaveLength(79);
});
test('busca encontra cartões fora do lote inicial e respeita perfil', async () => {
  expect((await cards({kanban:'1',busca:'franca'})).data).toMatchObject([{id:1,total_coluna:1}]);
  mockDentista = true;
  expect((await cards({kanban:'1',busca:'8598'})).data).toEqual([]);
  expect((await cards({kanban:'1'})).data.every(c => c.status === 'avaliacao')).toBe(true);
});
test('busca única preserva totais, ordem e paginação além da última página', async () => {
  const buscar = async (busca:string, page='1') => (await callRoute(clientes, '/api/clientes', {searchParams:{busca,page,limit:'1'}})).data;
  expect(await buscar('Maria')).toMatchObject({total:2,clientes:[{id:2}]});
  expect(await buscar('Maria','2')).toMatchObject({total:2,clientes:[{id:1}]});
  expect(await buscar('Maria','3')).toMatchObject({total:2,clientes:[]});
  expect(await buscar('8598')).toMatchObject({total:1,clientes:[{id:1}]});
  expect(await buscar('franca')).toMatchObject({total:1,clientes:[{id:1}]});
  expect(await buscar('xyz')).toMatchObject({total:0,clientes:[]});
  mockDentista = true;
  expect(await buscar('8598')).toMatchObject({total:0,clientes:[]});
});
