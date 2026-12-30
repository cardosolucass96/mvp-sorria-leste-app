import { createSqliteDb } from "../helpers/sqlite-db.cjs";
import {
  __setMockDb,
  __resetMocks,
} from "../../__mocks__/opennextjs-cloudflare";
import { callRoute } from "../helpers/api-test-helper";
import { GET, POST } from "@/app/api/comercial/route";
import { verifyToken } from "@/lib/auth/jwt";
import { lerUnidade } from "@/lib/comercial/dados";
import { carteira, metas, recorrencia } from "@/lib/comercial/indicadores";
jest.mock("@/lib/auth/jwt", () => ({
  extractToken: () => "ok",
  verifyToken: jest
    .fn()
    .mockResolvedValue({ sub: 1, role: "admin", unidade_atual: 1 }),
}));
let db: ReturnType<typeof createSqliteDb>;
beforeEach(() => {
  db = createSqliteDb();
  __setMockDb(db.binding);
  db.sqlite.exec(`INSERT INTO unidades(id,nome) VALUES(1,'A'),(2,'B');
 INSERT INTO usuarios(id,nome,email,role) VALUES(1,'Teste','teste@test.invalid','admin');
 INSERT INTO usuario_unidades(usuario_id,unidade_id) VALUES(1,1);
 INSERT INTO clientes(id,nome) VALUES(1,'ANA DA SILVA'),(2,'Teste B'),(3,'C');
 INSERT INTO procedimentos(id,nome,valor,comissao_venda) VALUES(1,'Limpeza',100,10);
 INSERT INTO atendimentos(id,cliente_id,unidade_id,status,created_at) VALUES(1,1,1,'finalizado','2026-01-01'),(2,2,2,'finalizado','2026-01-02'),(3,3,1,'finalizado','2026-02-01');
 INSERT INTO pagamentos(atendimento_id,recebido_por_id,valor,metodo,cancelado,created_at) VALUES(1,1,80,'pix',0,'2026-02-01T01:00:00Z'),(1,1,20,'pix',0,'2026-02-03'),(3,1,50,'pix',0,'2026-02-07'),(1,1,99,'pix',1,'2026-02-10');
 INSERT INTO itens_atendimento(atendimento_id,procedimento_id,criado_por_id,valor,valor_pago,status,created_at,concluido_at) VALUES
 (1,1,1,100,100,'concluido','2026-01-01','2026-01-03T12:00:00Z'),(1,1,1,100,0,'pendente','2026-01-01',NULL),
 (3,1,1,100,50,'pendente','2026-02-04',NULL);`);
});
afterEach(() => {
  db.sqlite.close();
  __resetMocks();
});
const path = "/api/comercial";
test("escopo, cancelamentos, data local, receita e orçamentos", async () => {
  const page = await lerUnidade(1, 0);
  expect(page.clients.map((x) => x.id)).toEqual([1, 3]);
  const f = {
    unit: 1,
    pages: [page],
    plans: [],
    config: { configs: [], team: [], today: "2026-02-28" },
  };
  const [a, b] = carteira([f], "2026-02-01", "2026-02-28", "2026-02-28");
  expect(a).toMatchObject({
    nome: "Ana da Silva",
    base: true,
    receita: 20,
    ltv: 100,
    orc: [0, 100],
  });
  expect(b).toMatchObject({ base: false, receita: 50, orc: [50, 0] });
  expect(recorrencia(a, "Limpeza", "2026-02-28").ultima).toBe("2026-01-03");
  expect(metas([f], "2026-02-01", "2026-02-28")[4]).toBe(0);
});
test("restringe acesso e configura metas sem alterar outras unidades", async () => {
  (verifyToken as jest.Mock).mockResolvedValueOnce({
    sub: 3,
    role: "executor",
  });
  expect((await callRoute(GET, path)).status).toBe(403);
  const body = {
    key: "meta:2026-02",
    value: [10, 8, 6, 5, 500, 4, 3, 2, 1, 200],
  };
  expect((await callRoute(POST, path, { method: "POST", body })).status).toBe(
    200,
  );
  expect(
    db.sqlite.prepare("SELECT unidade_id FROM comercial_config").get()
      .unidade_id,
  ).toBe(1);
});
test("followup sem duplicatas e sem incluir clientes de outra unidade", async () => {
  const body = {
    action: "campanha",
    ids: [1, 2],
    agents: [1],
    title: "Retorno",
    due: "2027-02-01T09:00",
  };
  for (let i = 0; i < 2; i++)
    expect((await callRoute(POST, path, { method: "POST", body })).status).toBe(
      200,
    );
  expect(
    db.sqlite.prepare("SELECT cliente_id FROM followup_tarefas").all(),
  ).toEqual([{ cliente_id: 1 }]);
});
