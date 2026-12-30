import { NextResponse } from "next/server";
import { withUnitRole } from "@/lib/auth/middleware";
import { batch, execute, query, queryOne } from "@/lib/db";
import { lerUnidade } from "@/lib/comercial/dados";
import { normalizeDateTimeInput } from "../followup/_helpers";
import { getClinicDateKey } from "@/lib/time";

const resposta = (data: unknown, status = 200) =>
  NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const erro = (error: string, status = 400) => resposta({ error }, status);
const equipe = (uid: number) =>
  query<{ id: number; nome: string }>(
    `SELECT u.id,u.nome FROM usuarios u WHERE u.ativo=1 AND
 (u.role IN ('admin','atendente') OR EXISTS (SELECT 1 FROM usuario_roles r WHERE r.usuario_id=u.id AND r.role IN ('admin','atendente')))
 AND EXISTS(SELECT 1 FROM usuario_unidades uu WHERE uu.usuario_id=u.id AND uu.unidade_id=?) ORDER BY u.nome`,
    [uid],
  );
export const GET = withUnitRole(["admin"], async (req, { unidadeId }) => {
  try {
    const search = new URL(req.url).searchParams;
    const cursor = Number(search.get("cursor") || 0);
    if (!Number.isSafeInteger(cursor) || cursor < 0)
      return erro("Página inválida");
    if (search.has("config")) {
      const exists = await queryOne(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='comercial_config'",
      );
      const configs = exists
        ? await query<{ chave: string; valor: string }>(
            "SELECT chave,valor FROM comercial_config WHERE unidade_id=?",
            [unidadeId],
          )
        : [];
      return resposta({
        configs,
        team: await equipe(unidadeId),
        today: getClinicDateKey(),
      });
    }
    return resposta(await lerUnidade(unidadeId, cursor));
  } catch {
    return erro("Falha ao carregar os dados comerciais. Tente novamente.", 500);
  }
});
export const POST = withUnitRole(
  ["admin"],
  async (req, { unidadeId: uid, user }) => {
    try {
      if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
        return erro("Formato inválido");
      const data = await req.json();
      if (data?.action === "campanha") {
        const { ids, title, agents } = data;
        const due = normalizeDateTimeInput(data.due);
        const valid = (a: unknown): a is number[] =>
          Array.isArray(a) &&
          a.length > 0 &&
          a.length <= 50 &&
          new Set(a).size === a.length &&
          a.every((v) => Number.isSafeInteger(v) && v > 0);
        if (
          !valid(ids) ||
          !valid(agents) ||
          !due ||
          typeof title !== "string" ||
          !title.trim() ||
          title.length > 80
        )
          return erro("Confira contatos, título, prazo e responsáveis.");
        const team = await equipe(uid);
        if (!agents.every((id) => team.some((t) => t.id === id)))
          return erro("Responsável inválido para a unidade.");
        const result = await batch(
          ids.map((id, i) => ({
            sql: `INSERT INTO followup_tarefas(cliente_id,unidade_id,responsavel_usuario_id,criado_por_id,tipo,titulo,status,vencimento_em)
 SELECT ?,?,?,?,'retorno',?,'aberta',?
 WHERE (EXISTS(SELECT 1 FROM atendimentos WHERE unidade_id=? AND cliente_id=?) OR EXISTS(SELECT 1 FROM agendamentos WHERE unidade_id=? AND cliente_id=?))
 AND NOT EXISTS (SELECT 1 FROM followup_tarefas WHERE unidade_id=? AND cliente_id=? AND status='aberta' AND excluida_em IS NULL)`,
            params: [
              id,
              uid,
              agents[i % agents.length],
              user.sub,
              "Comercial · " + title.trim(),
              due,
              uid,
              id,
              uid,
              id,
              uid,
              id,
            ],
          })),
        );
        return resposta({
          created: result.reduce((n, r) => n + Number(r.meta?.changes || 0), 0),
        });
      }
      const { key, value } = data || {};
      const goals =
        typeof key === "string" &&
        /^meta:20\d\d-(0[1-9]|1[0-2])$/.test(key) &&
        Array.isArray(value) &&
        value.length === 10 &&
        value.every((n) => Number.isFinite(n) && n >= 0 && n <= 1e9) &&
        value[4] >= value[9];
      const interval =
        typeof key === "string" &&
        key.startsWith("prazo:") &&
        key.length <= 240 &&
        Number.isInteger(value) &&
        value >= 0 &&
        value <= 3650;
      if (!goals && !interval)
        return erro("Confira as metas ou o intervalo informado.");
      await execute(
        `CREATE TABLE IF NOT EXISTS comercial_config (unidade_id INTEGER NOT NULL,chave TEXT NOT NULL,valor TEXT NOT NULL,autor INTEGER NOT NULL,PRIMARY KEY(unidade_id,chave))`,
      );
      await execute(
        "INSERT INTO comercial_config(unidade_id,chave,valor,autor) VALUES(?,?,?,?) ON CONFLICT(unidade_id,chave) DO UPDATE SET valor=excluded.valor,autor=excluded.autor",
        [uid, key, JSON.stringify(value), user.sub],
      );
      return resposta({ ok: true });
    } catch {
      return erro("Não foi possível salvar. Atualize antes de repetir.", 500);
    }
  },
);
