"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/utils/apiFetch";
import { useAuth } from "@/contexts/AuthContext";
import { useUnitFetch } from "@/lib/hooks/useUnitFetch";
import { getClinicDateKey, addDaysToClinicDateKey as add } from "@/lib/time";
import { nomePessoa } from "@/lib/utils/nomePessoa";
import { getOrigemLabel } from "@/lib/constants/origens";
import {
  carteira,
  recorrencia,
  metas,
  dias,
  total,
  uniq,
  mesFim,
  normal,
  manut,
  type Fonte,
  type Cliente,
  type Config,
  type Plano,
} from "@/lib/comercial/indicadores";
import type { Dados } from "@/lib/comercial/dados";
import {
  Building2,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  Layers,
  CalendarClock,
  Sparkles,
  UserRoundCheck,
  Cake,
  Wallet,
  CalendarX,
  ArrowUpRight,
  RefreshCw,
  Target,
  ChartNoAxesCombined,
  Users,
  Stethoscope,
  Megaphone,
  MapPin,
  Smile,
  Lightbulb,
  ChartColumn,
  X,
} from "lucide-react";
import "./painel.css";

const money = (n: number) =>
  n.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 2,
  });
const pct = (n: number, d: number) =>
  d
    ? ((100 * n) / d).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) +
      "%"
    : "—";
const fmt = (s?: string | null) => (s ? s.split("-").reverse().join("/") : "—");
const tabs = [
  "Visão comercial",
  "Metas e jornadas",
  "Oportunidades",
  "Procedimentos",
  "Ortodontia",
  "Carteira e públicos",
  "Campanhas",
  "Equipe e canais",
  "Regiões e horários",
];
const icons = [
  ChartNoAxesCombined,
  Target,
  Lightbulb,
  Stethoscope,
  Smile,
  Users,
  Megaphone,
  ChartColumn,
  MapPin,
];
const names = [
  "Entradas registradas",
  "Agendamentos",
  "Avaliações realizadas",
  "Primeira compra",
  "Faturamento total",
  "Followups concluídos",
  "Retornos agendados",
  "Comparecimentos",
  "Recompras",
  "Receita da base",
];
const stages = ["Novos clientes", "Clientes da base"];
const num = (v: string) => Math.max(0, Number(v) || 0);
type Publico = {
  title: string;
  list: Cliente[];
  detail?: (x: Cliente) => string;
  value?: (x: Cliente) => number;
};
function Card({
  title,
  value,
  sub,
  icon,
  click,
}: {
  title: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  click?: () => void;
}) {
  const inner = (
    <>
      {icon && (
        <span className="tileIcon">
          {icon}
          <ArrowUpRight size={16} />
        </span>
      )}
      <span>
        {title}
        {click && !icon && <ArrowUpRight size={16} />}
      </span>
      <strong>{value}</strong>
      <small>{sub}</small>
    </>
  );
  return click ? (
    <button className="ccard" onClick={click}>
      {inner}
    </button>
  ) : (
    <div className="ccard">{inner}</div>
  );
}
function Table({ heads, rows }: { heads: string[]; rows: ReactNode[][] }) {
  return (
    <div className="ctable">
      <table>
        <thead>
          <tr>
            {heads.map((t) => (
              <th key={t}>{t}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.length === 1 ? (
                <th colSpan={heads.length}>{r[0]}</th>
              ) : (
                r.map((v, j) => <td key={j}>{v}</td>)
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>Nenhum registro encontrado.</p>}
    </div>
  );
}
function Chart({
  people,
  start,
  end,
  today,
  goal,
}: {
  people: Cliente[];
  start: string;
  end: string;
  today: string;
  goal: number;
}) {
  const [hidden, setHidden] = useState<number[]>([]),
    [focus, setFocus] = useState<number | null>(null);
  const count = dias(start, end) + 1,
    days = dias(start, today) + 1;
  // Mover o ponteiro ou alternar a legenda não muda os recebimentos.
  const series = useMemo(() => {
    const series = Array.from({ length: count }, (_, j) => [
      0,
      0,
      0,
      (goal * (j + 1)) / count,
    ]);
    for (const c of people)
      for (const p of c.paid) series[dias(start, p.dia)][+c.base] += p.valor;
    series.forEach((d, j) => {
      for (let i = 0; i < 2; i++) d[i] += series[j - 1]?.[i] || 0;
      d[2] = d[0] + d[1];
    });
    return series;
  }, [count, goal, people, start]);
  const actual = series[days - 1],
    top = Math.max(actual[2], goal, 1),
    colors = ["#ff9b55", "#57dfbf", "#ffffff", "#b2c8c6"];
  const index = focus === null ? days - 1 : Math.min(count - 1, focus),
    x = (j: number) => (count === 1 ? 50 : (j * 100) / (count - 1)),
    y = (v: number) => 97 - (v / top) * 92;
  return (
    <section className="revenue">
      <div className="plot">
        <h2>Evolução do faturamento</h2>
        <p>
          Recebimentos acumulados até {fmt(today)} · Meta até {fmt(end)}.
        </p>
        <div className="cgrid">
          {[...stages, "Consolidado", "Meta"].map((t, i) => (
            <button
              key={t}
              className="legend"
              aria-pressed={!hidden.includes(i)}
              title="Mostrar ou ocultar série"
              onClick={() =>
                setHidden(
                  hidden.includes(i)
                    ? hidden.filter((n) => n !== i)
                    : [...hidden, i],
                )
              }
            >
              <span>
                <i
                  style={{
                    borderColor: colors[i],
                    borderTopStyle: i === 3 ? "dashed" : "solid",
                  }}
                />
                {t}
              </span>
              <b>
                {i === 3 && !goal
                  ? "Sem meta"
                  : focus !== null && index >= days && i < 3
                    ? "—"
                    : money(
                        i === 3 && focus === null ? goal : series[index][i],
                      )}
              </b>
            </button>
          ))}
        </div>
        <div
          className="cgraph"
          tabIndex={0}
          onKeyDown={(e) => {
            if (["ArrowRight", "ArrowLeft"].includes(e.key))
              setFocus(
                Math.max(
                  0,
                  Math.min(
                    count - 1,
                    index + (e.key === "ArrowRight" ? 1 : -1),
                  ),
                ),
              );
          }}
          onBlur={() => setFocus(null)}
          onPointerLeave={() => setFocus(null)}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setFocus(
              Math.max(
                0,
                Math.round(((e.clientX - r.left) / r.width) * (count - 1)),
              ),
            );
          }}
        >
          <svg
            width="100%"
            height="100%"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id="receitaArea" x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="#adf8dd" stopOpacity=".22" />
                <stop offset="100%" stopColor="#adf8dd" stopOpacity="0" />
              </linearGradient>
            </defs>
            {!hidden.includes(2) && (
              <polygon
                points={
                  series
                    .slice(0, days)
                    .map((d, j) => x(j) + "," + y(d[2]))
                    .join(" ") +
                  " " +
                  x(days - 1) +
                  ",100 0,100"
                }
                fill="url(#receitaArea)"
              />
            )}
            {[3, 2, 1, 0].map((i) =>
              hidden.includes(i) || (i === 3 && !goal) ? null : (
                <polyline
                  key={i}
                  points={series
                    .slice(0, i === 3 ? count : days)
                    .map((d, j) => x(j) + "," + y(d[i]))
                    .join(" ")}
                  fill="none"
                  stroke={colors[i]}
                  strokeDasharray={i === 3 ? "6 6" : undefined}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={i === 2 ? 3 : 2}
                  strokeLinejoin="round"
                />
              ),
            )}
          </svg>
          {colors.map((color, i) =>
            hidden.includes(i) || (i === 3 && !goal) ? null : (
              <i
                key={i}
                style={{
                  background: color,
                  left: x(i === 3 ? count - 1 : days - 1) + "%",
                  top: y(i === 3 ? goal : actual[i]) + "%",
                }}
              />
            ),
          )}
          {focus !== null && <em style={{ left: x(index) + "%" }} />}
        </div>
        <div className="cline">
          <small>{fmt(start)}</small>
          <b>{focus === null ? "" : fmt(add(start, index))}</b>
          <small>{fmt(end)}</small>
        </div>
      </div>
      <div className="pace">
        <h3>
          <Target size={17} /> Ritmo da meta
        </h3>
        <Card
          title="Projeção de fechamento"
          value={money((actual[2] * count) / days)}
        />
        <Card
          title="Falta para a meta"
          value={goal ? money(Math.max(0, goal - actual[2])) : "Sem meta"}
        />
        <Card
          title={count === days ? "Média diária" : "Necessário por dia"}
          value={
            count === days
              ? money(actual[2] / days)
              : goal
                ? money(Math.max(0, goal - actual[2]) / (count - days))
                : "—"
          }
        />
      </div>
    </section>
  );
}
function Calculator({
  goal,
  rev,
  days,
  initial,
}: {
  goal: number;
  rev: number;
  days: number;
  initial: number[];
}) {
  const [v, set] = useState([goal, 0, 0, ...initial]);
  const [g, base, neg, ticket, l, a, s] = v,
    left = Math.max(0, g - rev - base - neg),
    sales = Math.ceil(left / ticket),
    evals = Math.ceil((sales * 100) / s),
    ag = Math.ceil((evals * 100) / a),
    leads = Math.ceil((ag * 100) / l);
  return (
    <section>
      <h2>Quantos leads ainda preciso gerar?</h2>
      <p>
        Já recebido {money(rev)}. Informe somente receitas futuras, sem repetir
        as da base em negociações. Taxas iniciais são hipóteses editáveis.
      </p>
      <div className="cgrid">
        {[
          "Meta total (R$)",
          "Ainda virá da base (R$)",
          "Em negociação (R$)",
          "Ticket inicial (R$)",
          "Lead → agenda (%)",
          "Agenda → avaliação (%)",
          "Avaliação → compra (%)",
        ].map((t, i) => (
          <label key={t}>
            {t}
            <input
              type="number"
              min="0"
              value={v[i] || ""}
              placeholder="0"
              onChange={(e) =>
                set(v.map((x, j) => (i === j ? num(e.target.value) : x)))
              }
            />
          </label>
        ))}
      </div>
      {g && ticket && Math.min(l, a, s) > 0 && Math.max(l, a, s) <= 100 ? (
        <>
          <p>
            Para receber mais {money(left)} de novos clientes, estime{" "}
            {days
              ? Math.ceil(leads / days) + " leads por dia restante"
              : "os volumes abaixo"}
            .
          </p>
          <div className="cgrid">
            {[sales, evals, ag, leads].map((n, i) => (
              <Card
                key={i}
                title={
                  ["Vendas", "Avaliações", "Agendamentos", "Leads adicionais"][
                    i
                  ]
                }
                value={n}
              />
            ))}
          </div>
        </>
      ) : (
        <p>Informe meta, ticket e taxas positivas até 100%.</p>
      )}
    </section>
  );
}
export default function Comercial() {
  const { currentUnidade, unidadeNomes, hasRole, isLoading } = useAuth();
  const request = useUnitFetch(),
    allowed = hasRole(["admin"]);
  const [all, setAll] = useState(false),
    [reload, load] = useState(0),
    [data, setData] = useState<Fonte[]>([]),
    [error, fail] = useState(""),
    [msg, message] = useState(""),
    [busy, setBusy] = useState(false);
  const [tab, go] = useState(0),
    [source, setSource] = useState(""),
    [start, setStart] = useState(getClinicDateKey().slice(0, 7) + "-01"),
    [end, setEnd] = useState(mesFim(getClinicDateKey()));
  const [pub, open] = useState<Publico | null>(null),
    [term, search] = useState(""),
    [limit, more] = useState(25),
    [selected, mark] = useState<number[]>([]),
    [order, sort] = useState("Maior valor");
  const [proc, selectProc] = useState(""),
    [doc, selectDoc] = useState(""),
    [filters, setFilters] = useState<Record<string, string>>({}),
    [delta, change] = useState(5);
  const [editing, edit] = useState(false),
    [month, setMonth] = useState(getClinicDateKey().slice(0, 7)),
    [draft, setDraft] = useState<number[]>([]);
  const [campaign, setCamp] = useState(false),
    [offer, setOffer] = useState(0),
    [rate, setRate] = useState(15),
    [cost, setCost] = useState(0),
    [fixed, setFixed] = useState(0),
    [replaced, setReplaced] = useState(0),
    [investment, setInvestment] = useState<Record<string, string>>({}),
    [owner, setOwner] = useState(0);
  const [saved, setSaved] = useState<
    { title: string; f: Record<string, string> }[]
  >([]);
  const ids = (all ? Object.keys(unidadeNomes).map(Number) : [currentUnidade])
    .filter(Boolean)
    .join(",");
  useEffect(() => {
    if (!allowed || !ids) return;
    const ac = new AbortController();
    setInvestment({});
    setData([]);
    fail("");
    open(null);
    edit(false);
    async function get<T>(unit: number, path: string): Promise<T> {
      const res = await apiFetch("/api/" + path, {
        signal: ac.signal,
        cache: "no-store",
        headers: { "X-Unidade-Id": String(unit) },
      });
      if (res.status === 401) throw Error("Sessão expirada. Entre novamente.");
      if (res.status === 403) throw Error("Acesso restrito à administração.");
      if (!res.ok)
        throw Error(
          "Não foi possível carregar o painel completo. Tente atualizar.",
        );
      return res.json();
    }
    async function run() {
      const list: Fonte[] = [];
      for (const unit of ids.split(",").map(Number)) {
        async function historico() {
          const pages: Dados[] = [];
          let cursor: number | null = 0;
          do {
            const p: Dados = await get<Dados>(
              unit,
              "comercial?cursor=" + cursor,
            );
            pages.push(p);
            cursor = p.next;
          } while (cursor);
          return pages;
        }
        const config = await get<Config>(unit, "comercial?config");
        const [pages, plans] = await Promise.all([
          historico(),
          get<Plano[]>(unit, "ortodontia/planos?agenda=1").catch(() => {
            if (!ac.signal.aborted)
              message(
                "Não foi possível conferir os planos de ortodontia. Atualize antes de criar campanhas.",
              );
            return [];
          }),
        ]);
        list.push({ unit, config, pages, plans });
      }
      if (!ac.signal.aborted) setData(list);
    }
    run().catch((e) => {
      if (!ac.signal.aborted) {
        ac.abort();
        fail(e.message);
      }
    });
    return () => ac.abort();
  }, [allowed, ids, request, reload]);
  const today = data[0]?.config.today || getClinicDateKey(),
    cut = end < today ? end : today;
  const ok =
    !!start &&
    !!end &&
    start <= cut &&
    dias(start, end) <= 365 &&
    start >= "2000-01-01" &&
    end.length === 10;
  const raw = useMemo(
    () => (ok ? carteira(data, start, end, today) : []),
    [data, start, end, today, ok],
  );
  const people = useMemo(
    () => raw.filter((c) => !source || c.origem === source),
    [raw, source],
  );
  const g = useMemo(
    () => (ok ? metas(data, start, end) : []),
    [data, ok, start, end],
  );
  if (isLoading) return <p>Carregando…</p>;
  if (!allowed) return <p>Área exclusiva da administração.</p>;
  if (error || !data.length || data.map((f) => f.unit).join(",") !== ids)
    return (
      <div>
        {error || "Carregando inteligência comercial…"}
        {error && (
          <button onClick={() => load((n) => n + 1)}>Tentar novamente</button>
        )}
      </div>
    );
  const config = data[0].config;
  async function post(body: unknown) {
    const response = await request("/api/comercial", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Não foi possível salvar.");
    return result;
  }
  async function save(body: unknown) {
    if (busy || all) return;
    setBusy(true);
    try {
      const res = await post(body);
      message(
        res.created == null
          ? "Alterações salvas."
          : res.created +
              " tarefas criadas. Contatos com tarefas abertas ou sem vínculo foram ignorados.",
      );
      edit(false);
      open(null);
      load((n) => n + 1);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Erro ao salvar.");
    } finally {
      setBusy(false);
    }
  }
  function list(
    title: string,
    items: Cliente[],
    detail?: Publico["detail"],
    value?: Publico["value"],
  ) {
    open({ title, list: items, detail, value });
    search("");
    mark([]);
    more(25);
    setCamp(false);
    sort("Maior valor");
    setOwner(0);
    setCost(0);
    setFixed(0);
    setReplaced(0);
    setOffer(
      value && items.length
        ? Math.round(total(items, value) / items.length)
        : 0,
    );
  }
  function option(
    t: string,
    vals: string[],
    value: string,
    set: (s: string) => void,
  ) {
    return (
      <select
        aria-label={t}
        value={value}
        onChange={(e) => set(e.target.value)}
      >
        <option value="">{t}</option>
        {uniq(vals.filter(Boolean))
          .sort()
          .map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
      </select>
    );
  }
  function jump(n: number) {
    go(n);
    message("");
    window.scrollTo(0, 0);
  }
  const range = (d: string) => start <= d && d <= cut;
  const dashboard = () => {
    const span = dias(start, end) + 1,
      days = dias(start, cut) + 1,
      rest = span - days;
    const rev = total(people, (x) => x.receita),
      old = people.filter((x) => x.base),
      oldRev = total(old, (x) => x.receita);
    const groups = [false, true].map((b) =>
      [1, 2, 3, 4].map((n) =>
        people.filter((x) => x.base === b && x.etapa >= n),
      ),
    );
    const buyers = people.filter((x) => x.receita > 0),
      novos = buyers.filter((x) => !x.base);
    const income = (x: Cliente) => x.receita;
    const view = (
      title: string,
      l: Cliente[],
      detail?: Publico["detail"],
      value?: Publico["value"],
    ) => (
      <button className="ctext" onClick={() => list(title, l, detail, value)}>
        {l.length} ↗
      </button>
    );
    const chart = (
      <Chart people={people} start={start} end={end} today={cut} goal={g[4]} />
    );
    const flow = (i: number) => (
      <section className="funnel">
        <h2>{stages[i]}</h2>
        {groups[i].map((a, j) => (
          <button
            className="frow"
            key={j}
            onClick={() =>
              list(names[i * 5 + j], a, (x) => getOrigemLabel(x.origem), income)
            }
          >
            <i
              style={{
                width: 100 - 17 * j + "%",
                background: i ? "#14816b" : "#ee590b",
                opacity: 1 - 0.16 * j,
              }}
            />
            <span>
              {names[i * 5 + j]}
              <small>
                {j
                  ? pct(a.length, groups[i][j - 1].length) +
                    " da etapa anterior"
                  : i
                    ? "Com compra anterior"
                    : "Primeiro registro na unidade"}
              </small>
            </span>
            <b>
              {a.length} / {g[i * 5 + j] || "—"}
              <small>{pct(a.length, g[i * 5 + j])} da meta</small>
            </b>
          </button>
        ))}
        <p>
          {i ? "Recompras após followup" : "Primeira compra no funil"} ·{" "}
          {money(total(groups[i][3], income))}
        </p>
      </section>
    );
    const targets = (
      label: string,
      target: number,
      n: number,
      currency = false,
    ) => {
      const v = (x: number) =>
        currency ? money(x) : Math.round(x).toLocaleString("pt-BR");
      return [
        label,
        target ? v(target) : "—",
        target ? v((target * days) / span) : "—",
        v(n),
        pct(n, target),
        v((n * span) / days),
        rest && target ? v(Math.ceil(Math.max(0, target - n) / rest)) : "—",
      ];
    };
    const options: [
      string,
      (x: Cliente) => boolean,
      (x: Cliente) => number,
      string,
    ][] = [
      [
        "Orçamentos não fechados",
        (x) => x.orc[0] > 0,
        (x) => x.orc[0],
        "Retomar a proposta",
      ],
      [
        "Renovar planos",
        (x) => x.plans.some((p) => p.saldo != null && p.saldo <= 2),
        () => 0,
        "Até duas sessões restantes",
      ],
      [
        "Manutenções avulsas",
        (x) =>
          !x.plans.length &&
          !x.proximo &&
          (recorrencia(x, "", today).espera || 0) > 30,
        () => 0,
        "Mais de 30 dias sem retorno",
      ],
      [
        "Orçamentos parcialmente fechados",
        (x) => x.orc[1] > 0,
        (x) => x.orc[1],
        "Outros itens já contratados",
      ],
      [
        "Avaliar migração para plano",
        (x) =>
          !x.plans.length &&
          x.exec.filter((i) => manut(i.nome) && dias(i.feito!, today) <= 180)
            .length >= 4,
        () => 0,
        "Quatro manutenções em 180 dias",
      ],
      [
        "Retorno de limpeza",
        (x) =>
          !x.proximo &&
          dias(
            x.exec.find((i) => /limpeza|profilaxia/i.test(i.nome))?.feito ||
              today,
            today,
          ) > 180,
        () => 0,
        "Revisar indicação",
      ],
      [
        "Sem agendamento",
        (x) => x.etapa === 1 && !x.proximo,
        () => 0,
        "Oferecer horário",
      ],
      [
        "Reativação",
        (x) => (x.idade || 0) > 180 && !x.proximo,
        () => 0,
        "Mais de 180 dias sem compra",
      ],
      [
        "Aniversariantes",
        (x) =>
          !!x.nasc &&
          [start.slice(0, 4), end.slice(0, 4)].some(
            (y) =>
              y + x.nasc.slice(4, 10) >= start &&
              y + x.nasc.slice(4, 10) <= end,
          ),
        () => 0,
        "No período selecionado",
      ],
      [
        "Faltas",
        (x) =>
          !x.proximo &&
          x.agendas.some((a) => a.status === "faltou" && range(a.dia)),
        () => 0,
        "Sem novo horário",
      ],
      [
        "Crédito disponível",
        (x) => x.saldo > 0,
        (x) => x.saldo,
        "Saldo do cliente · não é venda",
      ],
      [
        "Pagos sem início",
        (x) => x.it.some((i) => i.status === "pago" && i.pago > 0),
        () => 0,
        "Conferir execução",
      ],
    ];
    const opportunities = (max: number) => (
      <div className="cgrid opportunities">
        {options.slice(0, max).map(([t, test, value, hint], i) => {
          const Icon = [
            ClipboardList,
            RefreshCw,
            CalendarClock,
            Layers,
            Smile,
            Sparkles,
            CalendarDays,
            UserRoundCheck,
            Cake,
            CalendarX,
            Wallet,
            Stethoscope,
          ][i];
          const a = people.filter(test),
            n = total(a, value);
          return (
            <Card
              key={t}
              title={t}
              icon={<Icon size={19} />}
              value={n ? money(n) : a.length}
              sub={(n ? a.length + " pessoas · " : "") + hint}
              click={() => list(t, a, () => hint, value)}
            />
          );
        })}
      </div>
    );

    const procedures = uniq(
      people.flatMap((x) => x.it.map((i) => i.nome)),
    ).sort();
    const active = proc || procedures.find(manut) || procedures[0] || "";
    const allExec = people.flatMap((x) =>
      x.exec.filter((i) => range(i.feito!)).map((i) => ({ ...i, x })),
    );
    function bars(
      title: string,
      stats: { name: string; n: number; l: Cliente[] }[],
      cash = false,
    ) {
      const mx = Math.max(1, ...stats.map((s) => s.n));
      return (
        <section>
          <h2>{title}</h2>
          {stats.length ? (
            stats
              .sort((a, b) => b.n - a.n)
              .slice(0, 12)
              .map((s) => (
                <button
                  key={s.name}
                  className="cbar"
                  onClick={() =>
                    list(s.name, s.l, undefined, cash ? income : undefined)
                  }
                >
                  <span>{s.name}</span>
                  <i style={{ width: (s.n / mx) * 100 + "%" }} />
                  <b>{cash ? money(s.n) : s.n}</b>
                </button>
              ))
          ) : (
            <p>Sem registros.</p>
          )}
        </section>
      );
    }
    const sources = uniq(people.map((c) => c.origem));
    const canais = () =>
      bars(
        "Receita por origem",
        sources.map((s) => {
          const l = people.filter((x) => x.origem === s && x.receita);
          return { name: getOrigemLabel(s), l, n: total(l, income) };
        }),
        true,
      );
    if (tab === 0) {
      const first = groups[0],
        ticket = total(novos, income) / (novos.length || 1);
      return (
        <>
          {chart}
          <div className="cline">
            <h2>Onde agir agora</h2>
            <button className="ctext" onClick={() => jump(2)}>
              Explorar 12 públicos ↗
            </button>
          </div>
          {opportunities(4)}
          <section>
            <div className="cline">
              <h2>Qual etapa pode gerar mais receita?</h2>
              <label>
                A cada 100 pessoas, quantas a mais avançam?
                <select value={delta} onChange={(e) => change(+e.target.value)}>
                  {[2, 5, 10].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="cgrid three">
              {[
                "Agendar mais",
                "Aumentar comparecimento",
                "Fechar mais avaliações",
              ].map((t, i) => {
                const a = first[i],
                  b = first[i + 1],
                  newCount = Math.min(
                    a.length,
                    b.length + (delta * a.length) / 100,
                  ),
                  extra = b.length
                    ? Math.round(
                        ((newCount - b.length) * first[3].length) / b.length,
                      )
                    : 0;
                return (
                  <Card
                    key={t}
                    title={t}
                    value={
                      first[3].length
                        ? "+" + money(extra * ticket)
                        : "Sem referência"
                    }
                    sub={
                      <>
                        Conversão atual {pct(b.length, a.length)} → projetada{" "}
                        {pct(newCount, a.length)} · +{extra} vendas
                      </>
                    }
                    click={() =>
                      list(
                        t,
                        a.filter((x) => x.etapa === i + 1),
                      )
                    }
                  />
                );
              })}
            </div>
            <p>
              Cenários independentes. Entradas registradas no sistema, sem leads
              externos do Kommo. Não some as projeções.
            </p>
          </section>
          <section>
            <h2>Prioridades da equipe</h2>
            <Table
              heads={["Paciente", "Motivo", "Em aberto", "Ação"]}
              rows={people
                .filter(
                  (x) =>
                    x.orc[0] + x.orc[1] > 0 && !x.tarefas.some((t) => !t.fim),
                )
                .sort((a, b) => b.orc[0] + b.orc[1] - a.orc[0] - a.orc[1])
                .slice(0, 10)
                .map((x) => [
                  x.nome,
                  x.orc[0] ? "Retomar proposta" : "Revisar itens",
                  money(x.orc[0] + x.orc[1]),
                  view("Retomar proposta", [x]),
                ])}
            />
          </section>
          <div className="cgrid">
            <Card
              title="Novos compradores"
              value={money(rev - oldRev)}
              sub={novos.length + " pessoas"}
              click={() => list("Novos compradores", novos, undefined, income)}
            />
            <Card
              title="Carteira"
              value={money(oldRev)}
              sub={pct(oldRev, rev) + " da receita"}
              click={() =>
                list("Carteira", old.filter(income), undefined, income)
              }
            />
            <Card
              title="Ticket por recebimento"
              value={money(rev / (total(buyers, (x) => x.paid.length) || 1))}
              click={() => list("Recebimentos", buyers, undefined, income)}
            />
            <Card
              title="Conversão no funil"
              value={pct(first[3].length, first[0].length)}
              click={() => jump(1)}
            />
          </div>
          <div className="cgrid two">
            {canais()}
            {bars(
              "Execuções por procedimento",
              uniq(allExec.map((i) => i.nome)).map((name) => {
                const a = allExec.filter((i) => i.nome === name);
                return { name, n: a.length, l: uniq(a.map((i) => i.x)) };
              }),
            )}
          </div>
        </>
      );
    }
    if (tab === 1)
      return (
        <>
          <div className="cgrid two">
            {flow(0)}
            {flow(1)}
          </div>
          <p>
            Sem Kommo, usamos a primeira entrada registrada e tarefas concluídas
            como referências. Etapas em sequência no período, sem presumir que
            um followup gerou uma venda. Avaliação com avaliador e itens após a
            etapa de avaliação. O total inclui vendas fora do funil.
          </p>
          <div className="cgrid">
            {[
              "Faturamento total",
              "Receita da base",
              "Após followup",
              "Outras recompras",
            ].map((t, i) => {
              const a = [
                buyers,
                old.filter(income),
                groups[1][3],
                old.filter((x) => x.receita && x.etapa !== 4),
              ][i];
              return (
                <Card
                  key={t}
                  title={t}
                  value={money(total(a, income))}
                  sub={a.length + " pessoas"}
                  click={() => list(t, a, undefined, income)}
                />
              );
            })}
          </div>
          {chart}
          <section>
            <div className="cline">
              <h2>Acompanhamento das metas</h2>
              {!all && (
                <button
                  onClick={() => {
                    setDraft([]);
                    setMonth(start.slice(0, 7));
                    edit(true);
                  }}
                >
                  Editar metas
                </button>
              )}
            </div>
            <Table
              heads={[
                "Indicador",
                "Meta",
                "Esperado até aqui",
                "Realizado",
                "Atingimento",
                "Projeção",
                "Falta por dia",
              ]}
              rows={[
                ...groups.flatMap((a, i) => [
                  [stages[i]],
                  ...a.map((l, j) =>
                    targets(names[i * 5 + j], g[i * 5 + j], l.length),
                  ),
                ]),
                ["Faturamento"],
                targets("Novos clientes", g[4] - g[9], rev - oldRev, true),
                targets("Clientes da base", g[9], oldRev, true),
                targets("Faturamento total", g[4], rev, true),
              ]}
            />
            <p>
              Metas mensais proporcionais aos dias corridos. A meta de novos
              clientes é o total menos a base. Sem meta cadastrada, exibimos um
              traço. O filtro de origem mantém a meta da unidade.
            </p>
          </section>
          <h2>Quem não avançou?</h2>
          {groups.map((a, i) => (
            <section key={i}>
              <h3>{stages[i]}</h3>
              <div className="cgrid three">
                {a.slice(0, 3).map((l, j) => {
                  const t = [
                      "Sem agendamento",
                      "Sem comparecimento registrado",
                      "Sem compra",
                    ][j],
                    b = l.filter((x) => x.etapa === j + 1);
                  return (
                    <Card
                      key={j}
                      title={t}
                      value={b.length}
                      click={() => list(t, b)}
                    />
                  );
                })}
              </div>
            </section>
          ))}
          <Calculator
            key={start + end + source + g.join(",")}
            goal={g[4]}
            rev={rev}
            days={rest}
            initial={[
              Math.round((rev - oldRev) / (novos.length || 1)),
              70,
              75,
              70,
            ]}
          />
        </>
      );
    if (tab === 2)
      return (
        <>
          <p>
            Saldos e orçamentos atuais. O potencial não é receita. A
            classificação considera outros itens contratados no mesmo
            atendimento. Os públicos podem se sobrepor.
          </p>
          {opportunities(12)}
          {bars(
            "Orçamentos por último followup concluído",
            [
              "Sem registro",
              "Até 7 dias",
              "8 a 30 dias",
              "Mais de 30 dias",
            ].map((name, i) => {
              const l = people.filter(
                (x) =>
                  x.orc.some(Boolean) &&
                  (x.ultimoContato
                    ? dias(x.ultimoContato, cut) <= 7
                      ? 1
                      : dias(x.ultimoContato, cut) <= 30
                        ? 2
                        : 3
                    : 0) === i,
              );
              return { name, n: l.length, l };
            }),
          )}
        </>
      );
    if (tab === 3) {
      const exec = people.filter((x) =>
          x.exec.some((i) => i.nome === active && (!doc || doc === i.executor)),
        ),
        rows = allExec.filter((i) => i.nome === active),
        r = (x: Cliente) => recorrencia(x, active, cut);
      const setting = config.configs.find((v) => v.chave === "prazo:" + active);
      const interval =
        !all && setting ? Number(setting.valor) : manut(active) ? 30 : 0;
      const sold = people.filter((x) =>
        x.it.some(
          (i) =>
            i.nome === active &&
            range(i.dia) &&
            i.valor > 0 &&
            i.pago >= i.valor,
        ),
      );
      const saleValue = (x: Cliente) =>
        total(
          x.it.filter(
            (i) =>
              i.nome === active &&
              range(i.dia) &&
              i.valor > 0 &&
              i.pago >= i.valor,
          ),
          (i) => i.valor,
        );
      const repeat = exec.filter((x) => r(x).media != null),
        late = exec.filter((x) => interval && (r(x).espera || 0) > interval);
      const detail = (x: Cliente) =>
        fmt(r(x).ultima) +
        " · " +
        (r(x).espera || 0) +
        " dias · " +
        (r(x).feitos[0]?.executor || "Sem executor");
      const done = rows.filter((i) => !doc || i.executor === doc),
        clients = uniq(done.map((i) => i.x));
      return (
        <>
          <div className="cline">
            {option("Procedimento", procedures, active, (v) => {
              selectProc(v);
              selectDoc("");
            })}
            {option(
              "Todos os executores",
              uniq(
                people.flatMap((x) =>
                  x.exec
                    .filter((i) => i.nome === active)
                    .map((i) => i.executor),
                ),
              ),
              doc,
              selectDoc,
            )}
          </div>
          <div className="cgrid">
            <Card
              title="Execuções no período"
              value={done.length}
              sub={clients.length + " pacientes"}
              click={() =>
                list(
                  active,
                  clients,
                  (x) =>
                    done.filter((i) => i.x === x).length +
                    " execuções · " +
                    detail(x),
                )
              }
            />
            <Card
              title="Retorno médio"
              value={
                repeat.length
                  ? Math.round(
                      total(repeat, (x) => r(x).media || 0) / repeat.length,
                    ) + " dias"
                  : "—"
              }
              sub={pct(repeat.length, exec.length) + " repetiram"}
              click={() => list("Recorrentes", repeat, detail)}
            />
            <Card
              title="LTV médio recebido"
              value={money(total(exec, (x) => x.ltv) / (exec.length || 1))}
              click={() => list(active, exec, detail)}
            />
            <Card
              title="Atrasados"
              value={interval ? late.length : "Sem prazo"}
              click={() => list("Atrasados", late, detail)}
            />
          </div>
          <div className="cgrid three">
            <Card
              title="Itens quitados"
              value={money(total(sold, saleValue))}
              sub={
                sold.length +
                " compradores · por data do item, todos os executores"
              }
              click={() => list(active, sold, undefined, saleValue)}
            />
            <Card
              title="Sem retorno marcado"
              value={late.filter((x) => !x.proximo).length}
              sub="Atrasados sem agendamento"
              click={() =>
                list(
                  "Atrasados sem agenda",
                  late.filter((x) => !x.proximo),
                  detail,
                )
              }
            />
            <Card
              title="Realizaram uma vez"
              value={exec.filter((x) => r(x).feitos.length === 1).length}
              click={() =>
                list(
                  "Uma execução",
                  exec.filter((x) => r(x).feitos.length === 1),
                  detail,
                )
              }
            />
          </div>
          {bars(
            "Quem executou no período",
            uniq(rows.map((i) => i.executor)).map((d) => {
              const a = rows.filter((i) => i.executor === d);
              return {
                name: d || "Sem executor",
                n: a.length,
                l: uniq(a.map((i) => i.x)),
              };
            }),
          )}
          <section>
            <h2>Histórico até {fmt(cut)}</h2>
            <p>
              Retorno por datas distintas da realização, sem faltas. O prazo é
              uma referência comercial da unidade. Zero desativa o aviso.
            </p>
            {!all && active && (
              <form
                key={active}
                onSubmit={(e) => {
                  e.preventDefault();
                  save({
                    key: "prazo:" + active,
                    value: Number(new FormData(e.currentTarget).get("prazo")),
                  });
                }}
                className="cline"
              >
                <label>
                  Prazo em dias
                  <input
                    name="prazo"
                    type="number"
                    min={0}
                    max={3650}
                    required
                    defaultValue={interval}
                  />
                </label>
                <button disabled={busy}>Salvar prazo</button>
              </form>
            )}
            <button
              className="ctext"
              onClick={() => list(active, exec, detail)}
            >
              Lista completa · {exec.length} pessoas ↗
            </button>
            <Table
              heads={[
                "Paciente",
                "Última realização",
                "Dentista",
                "Média",
                "Sem vir",
                "Retorno",
              ]}
              rows={exec
                .sort((a, b) => r(a).ultima.localeCompare(r(b).ultima))
                .slice(0, 100)
                .map((x) => [
                  x.nome,
                  fmt(r(x).ultima),
                  nomePessoa(r(x).feitos[0].executor),
                  r(x).media ? r(x).media + " dias" : "—",
                  r(x).espera + " dias",
                  x.proximo ? "Agendado" : "Sem agenda",
                ])}
            />
          </section>
        </>
      );
    }
    if (tab === 4) {
      const l = people.filter((x) => x.plans.length),
        plans = l.flatMap((x) => x.plans.map((p) => ({ ...p, x })));
      return (
        <>
          <p>
            Planos da fila de ortodontia e saldos atuais. A data prevista não
            consome sessão. Saldo ausente precisa de conferência.
          </p>
          <div className="cgrid">
            {uniq(plans.map((p) => p.plano)).map((t) => {
              const a = plans.filter((p) => p.plano === t);
              return (
                <Card
                  key={t}
                  title={t}
                  value={a.length}
                  sub="Planos"
                  click={() =>
                    list(t, uniq(a.map((i) => i.x)), (x) =>
                      x.plans.map((p) => p.saldo ?? "Conferir").join(", "),
                    )
                  }
                />
              );
            })}
          </div>
          {bars(
            "Sessões restantes",
            [
              "Conferir",
              "Esgotado",
              "Última sessão",
              "Duas restantes",
              "Três ou mais",
            ].map((name, i) => {
              const l = uniq(
                plans
                  .filter(
                    (p) =>
                      (p.saldo == null ? 0 : Math.min(4, p.saldo + 1)) === i,
                  )
                  .map((p) => p.x),
              );
              return { name, n: l.length, l };
            }),
          )}
          <section>
            <Table
              heads={["Paciente", "Plano", "Feitas", "Restam", "Previsão"]}
              rows={plans
                .sort((a, b) => (a.saldo ?? 99) - (b.saldo ?? 99))
                .map((p) => [
                  <Link
                    prefetch={false}
                    key={p.x.id}
                    href={"/clientes/" + p.x.id}
                  >
                    {p.x.nome}
                  </Link>,
                  p.plano,
                  p.saldo == null ? "—" : p.total - p.saldo,
                  p.saldo ?? "Conferir",
                  fmt(p.inicioPrevisao),
                ])}
            />
          </section>
        </>
      );
    }

    if (tab === 5) {
      const f = filters,
        match = people.filter((c) => {
          const age = c.nasc
            ? Math.floor(dias(c.nasc, today) / 365.2425)
            : null;
          const hist = c.exec.filter(
            (i) =>
              (!f.sim || i.nome === f.sim) &&
              (!f.prof || i.executor === f.prof),
          );
          return (
            (!f.nome || normal(c.nome).includes(normal(f.nome))) &&
            (!f.end || normal(c.endereco).includes(normal(f.end))) &&
            (!f.perfil || c.perfil === f.perfil) &&
            (!f.sexo || c.sexo === f.sexo) &&
            (!f.mes || Number(c.nasc.slice(5, 7)) === Number(f.mes)) &&
            (!f.dia || Number(c.nasc.slice(8, 10)) === Number(f.dia)) &&
            (!f.idade || (age != null && age >= +f.idade)) &&
            (!f.ate || (age != null && age <= +f.ate)) &&
            (!f.ltv || c.ltv >= +f.ltv) &&
            (!f.inativo || (c.idade != null && c.idade >= +f.inativo)) &&
            (!(f.sim || f.prof) || hist.length > 0) &&
            (!f.min || hist.length >= +f.min) &&
            (!f.nao || !c.exec.some((i) => i.nome === f.nao)) &&
            (!f.ag || c.proximo === (f.ag === "Agendado")) &&
            (!f.plan || c.plans.some((p) => p.plano === f.plan)) &&
            (!f.sit || options.find((o) => o[0] === f.sit)?.[1](c))
          );
        });
      const lists: Record<string, string[]> = {
        sim: procedures,
        nao: procedures,
        prof: people.flatMap((x) => x.exec.map((i) => i.executor)),
        perfil: people.map((x) => x.perfil),
        sexo: people.map((x) => x.sexo),
        ag: ["Agendado", "Sem agenda"],
        plan: people.flatMap((x) => x.plans.map((p) => p.plano)),
        sit: options.map((o) => o[0]),
      };
      return (
        <>
          <section>
            <div className="cline">
              <h2>Filtros Inteligentes</h2>
              <button onClick={() => setFilters({})}>Limpar</button>
            </div>
            <div className="buttons">
              {saved.map((s, i) => (
                <button key={i} onClick={() => setFilters(s.f)}>
                  {s.title}
                </button>
              ))}
            </div>
            <div className="cgrid">
              {Object.entries({
                nome: "Nome",
                end: "Bairro, rua ou CEP",
                mes: "Mês de aniversário",
                dia: "Dia do aniversário",
                perfil: "Perfil RFM",
                sexo: "Sexo",
                idade: "Idade mínima",
                ate: "Idade máxima",
                ltv: "LTV mínimo",
                inativo: "Dias sem comprar",
                sim: "Já realizou",
                nao: "Nunca realizou",
                min: "Mínimo de execuções",
                prof: "Executado por",
                ag: "Próximo retorno",
                plan: "Plano",
                sit: "Oportunidade",
              }).map(([k, t]) => (
                <label key={k}>
                  {t}
                  {lists[k] ? (
                    option("Todos", lists[k], f[k] || "", (v) =>
                      setFilters({ ...f, [k]: v }),
                    )
                  ) : (
                    <input
                      type={["nome", "end"].includes(k) ? "text" : "number"}
                      value={f[k] || ""}
                      min={0}
                      onChange={(e) =>
                        setFilters({ ...f, [k]: e.target.value })
                      }
                    />
                  )}
                </label>
              ))}
            </div>
            <div className="cline">
              <b>
                {match.length} pessoas · LTV somado{" "}
                {money(total(match, (x) => x.ltv))}
              </b>
              <button
                onClick={() => {
                  const title = prompt("Nome para salvar nesta sessão");
                  if (title) setSaved([...saved, { title, f }]);
                }}
              >
                Salvar nesta sessão
              </button>
              <button
                className="orange"
                onClick={() => list("Público filtrado", match)}
              >
                Ver lista e simular campanha
              </button>
            </div>
          </section>
          {bars(
            "Perfil por recência, frequência e valor",
            uniq(people.map((x) => x.perfil)).map((name) => {
              const l = people.filter((x) => x.perfil === name);
              return { name, l, n: l.length };
            }),
          )}
          <p>
            Perfil indicativo por recebimentos. Em risco após 90 dias, inativo
            após 180. VIP a partir de R$ 1.400 e três recebimentos. Ausência de
            registro não pressupõe indicação clínica.
          </p>
        </>
      );
    }
    if (tab === 6) {
      const tasks = people.flatMap((x) =>
        x.tarefas.filter((t) => range(t.dia)).map((t) => ({ ...t, x })),
      );
      return (
        <>
          <div className="cline">
            <p>
              Atividades registradas no Followup. Conclusão de tarefa não
              comprova venda.
            </p>
            <button className="orange" onClick={() => jump(5)}>
              Criar público
            </button>
            <Link href="/followup">Abrir Followup ↗</Link>
          </div>
          {["Campanhas", "Responsáveis"].map((t, i) => {
            const a = i
                ? tasks
                : tasks.filter((r) => r.titulo.startsWith("Comercial · ")),
              key = (r: (typeof a)[number]) => (i ? r.nome : r.titulo);
            return (
              <section key={t}>
                <h2>{t}</h2>
                <Table
                  heads={[
                    t,
                    "Tarefas",
                    "Abertas",
                    "Atrasadas",
                    "Concluídas",
                    "Pessoas",
                  ]}
                  rows={uniq(a.map(key)).map((k) => {
                    const l = a.filter((x) => key(x) === k);
                    return [
                      k,
                      l.length,
                      l.filter((x) => !x.fim).length,
                      l.filter((x) => !x.fim && x.prazo < today).length,
                      l.filter((x) => x.fim).length,
                      view(k, uniq(l.map((x) => x.x))),
                    ];
                  })}
                />
              </section>
            );
          })}
        </>
      );
    }
    if (tab === 7) {
      const docs = uniq(people.flatMap((x) => x.aval.map((a) => a.avaliador)));
      return (
        <>
          {canais()}
          <section>
            <h2>Avaliações e fechamento</h2>
            <Table
              heads={[
                "Profissional",
                "Avaliações",
                "Com pagamento",
                "Conversão",
                "Recebido",
                "Sem pagamento",
              ]}
              rows={docs.map((d) => {
                const a = people.flatMap((x) =>
                    x.aval
                      .filter((v) => v.avaliador === d)
                      .map((v) => ({
                        x,
                        n: total(
                          x.paid.filter((p) => p.a === v.id),
                          (p) => p.valor,
                        ),
                      })),
                  ),
                  b = a.filter((q) => q.n);
                return [
                  nomePessoa(d),
                  a.length,
                  b.length,
                  pct(b.length, a.length),
                  money(total(a, (v) => v.n)),
                  view(d, uniq(a.filter((q) => !q.n).map((q) => q.x))),
                ];
              })}
            />
          </section>
          <section>
            <h2>Aquisição por origem</h2>
            <Table
              heads={[
                "Origem",
                "Entradas",
                "Primeiras compras",
                "Ticket inicial",
                "LTV médio dos pagantes",
                "Investimento (R$)",
                "CAC estimado",
              ]}
              rows={sources.map((s) => {
                const l = people.filter((x) => x.origem === s),
                  a = l.filter((x) => x.ltv),
                  b = l.filter((x) => !x.base && x.receita);
                return [
                  getOrigemLabel(s),
                  view(
                    s,
                    l.filter((x) => range(x.primeira)),
                  ),
                  view(s, b),
                  money(total(b, (x) => x.sales[0].valor) / (b.length || 1)),
                  money(total(a, (x) => x.ltv) / (a.length || 1)),
                  <input
                    key={s}
                    aria-label={"Investimento em " + s}
                    style={{ width: 110 }}
                    type="number"
                    min="0"
                    placeholder="Simular"
                    value={investment[s] || ""}
                    onChange={(e) =>
                      setInvestment({ ...investment, [s]: e.target.value })
                    }
                  />,
                  b.length && investment[s]
                    ? money(num(investment[s]) / b.length)
                    : "—",
                ];
              })}
            />
          </section>
        </>
      );
    }
    const bairro = (x: Cliente) =>
      x.endereco.split(",")[2]?.trim() || "Bairro não identificado";
    const regions = new Map<string, Cliente[]>();
    for (const x of people) {
      const b = bairro(x);
      if (!regions.has(b)) regions.set(b, []);
      regions.get(b)!.push(x);
    }
    const a = people.flatMap((x) =>
      x.agendas
        .filter((e) => range(e.dia))
        .map((e) => ({
          x,
          h: Number(e.hora.slice(0, 2)),
          d: new Date(e.dia + "T12:00Z").getUTCDay(),
        })),
    );
    return (
      <>
        {bars(
          "Receita por bairro",
          Array.from(regions, ([name, l]) => ({
            name,
            l,
            n: total(l, income),
          })),
        )}
        <p>
          Bairro estimado pelo terceiro campo do endereço separado por vírgulas.
          Use os filtros de endereço para conferir.
        </p>
        <section>
          <h2>Agendamentos por horário</h2>
          <Table
            heads={["Faixa", "Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"]}
            rows={Array.from({ length: 12 }, (_, i) => [
              i * 2 + "h – " + (i * 2 + 2) + "h",
              ...Array.from({ length: 7 }, (_, j) => {
                const l = a.filter(
                  (v) => v.d === j && Math.floor(v.h / 2) === i,
                );
                return (
                  <button
                    key={j}
                    style={{
                      background:
                        "rgba(245,115,35," +
                        Math.min(
                          0.85,
                          (l.length / Math.max(1, a.length)) * 12,
                        ) +
                        ")",
                    }}
                    onClick={() =>
                      list("Pacientes agendados", uniq(l.map((v) => v.x)))
                    }
                  >
                    {l.length}
                  </button>
                );
              }),
            ])}
          />
        </section>
      </>
    );
  };
  const values = draft.length
    ? draft
    : (JSON.parse(
        config.configs.find((v) => v.chave === "meta:" + month)?.valor ||
          "[0,0,0,0,0,0,0,0,0,0]",
      ) as number[]);
  const val = pub?.value || ((x: Cliente) => x.ltv);
  const filtered = (pub?.list || [])
    .filter((x) => normal(x.nome + " " + x.id).includes(normal(term)))
    .sort((a, b) =>
      order === "Nome"
        ? a.nome.localeCompare(b.nome)
        : order === "Maior espera"
          ? (a.ultimoContato || "").localeCompare(b.ultimoContato || "")
          : val(b) - val(a),
    );
  const available = (x: Cliente) => !x.tarefas.some((t) => !t.fim);
  const count = selected.length;
  const presets = [
    ["Hoje", today, today],
    ["7 dias", add(today, -6), today],
    ["30 dias", add(today, -29), today],
    ["Este mês", today.slice(0, 7) + "-01", mesFim(today)],
    [
      "Mês anterior",
      add(today.slice(0, 7) + "-01", -1).slice(0, 7) + "-01",
      add(today.slice(0, 7) + "-01", -1),
    ],
  ];
  const navItems = tabs.map((t, i) => {
    const Icon = icons[i];
    return (
      <button
        key={i}
        aria-pressed={i === tab}
        onClick={(e) => {
          e.currentTarget.closest("details")?.removeAttribute("open");
          jump(i);
        }}
      >
        <Icon size={16} />
        {t}
      </button>
    );
  });
  return (
    <div className="comercial">
      <div className="cline titleRow">
        <h1>
          <ChartNoAxesCombined size={23} />
          Inteligência comercial
        </h1>
        <button aria-label="Atualizar" onClick={() => load((n) => n + 1)}>
          <RefreshCw size={15} />
          <span>Atualizar</span>
        </button>
      </div>
      <nav className="tabs" aria-label="Áreas comerciais">
        {navItems.slice(0, 4)}
        <details
          className="more"
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.open = false;
          }}
          onBlur={(e) => {
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
              e.currentTarget.open = false;
          }}
        >
          <summary data-active={tab >= 4}>
            {tab >= 4 ? tabs[tab] : "Mais áreas"}
            <ChevronDown size={15} />
          </summary>
          <div>{navItems.slice(4)}</div>
        </details>
      </nav>
      <select
        className="mobileTabs"
        aria-label="Área comercial"
        value={tab}
        onChange={(e) => jump(+e.target.value)}
      >
        {tabs.map((t, i) => (
          <option key={t} value={i}>
            {t}
          </option>
        ))}
      </select>
      <div className="filters">
        <div>
          <Building2 size={16} />
          <select
            aria-label="Unidade"
            value={all ? "all" : "current"}
            onChange={(e) => {
              setSource("");
              setAll(e.target.value === "all");
            }}
          >
            <option value="current">
              {unidadeNomes[currentUnidade || 0] || "Unidade atual"}
            </option>
            <option value="all">Todas as unidades</option>
          </select>
        </div>
        <div>
          <Megaphone size={16} />
          {option(
            "Todas as origens",
            raw.map((x) => x.origem),
            source,
            setSource,
          )}
        </div>
        <div>
          <CalendarDays size={16} />
          <select
            aria-label="Atalhos de período"
            value={presets.findIndex(([, a, b]) => start === a && end === b)}
            onChange={(e) => {
              const preset = presets[+e.target.value];
              if (preset) {
                setStart(preset[1]);
                setEnd(preset[2]);
              }
            }}
          >
            <option value="-1" disabled>
              Personalizado
            </option>
            {presets.map(([t], i) => (
              <option key={t} value={i}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div className="dates">
          <label>
            De
            <input
              type="date"
              max={today}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            Até
            <input
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </div>
      </div>
      {msg && <p role="status">{msg}</p>}
      {ok ? (
        <>
          <details className="info">
            <summary>
              Dados até {fmt(cut)} <ChevronDown size={13} />
            </summary>
            <p>
              Faturamento por recebimentos não cancelados. Planos, orçamentos,
              saldos e agenda futura refletem a situação atual.
            </p>
          </details>
          {dashboard()}
        </>
      ) : (
        <p>Selecione um período de até 366 dias com início até hoje.</p>
      )}
      {editing && (
        <dialog open>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save({ key: "meta:" + month, value: values });
            }}
          >
            <div className="cline">
              <h2>Metas mensais</h2>
              <button type="button" onClick={() => edit(false)}>
                <X />
              </button>
            </div>
            <input
              type="month"
              value={month}
              required
              onChange={(e) => {
                setMonth(e.target.value);
                setDraft([]);
              }}
            />
            {stages.map((t, i) => (
              <section key={t}>
                <h3>{t}</h3>
                <div className="cgrid two">
                  {values.slice(i * 5, i * 5 + 5).map((v, j) => (
                    <label key={j}>
                      {names[i * 5 + j]}
                      <input
                        type="number"
                        min={0}
                        step={j === 4 ? "0.01" : "1"}
                        value={v || ""}
                        placeholder="Sem meta"
                        onChange={(e) =>
                          setDraft(
                            values.map((n, k) =>
                              k === i * 5 + j ? num(e.target.value) : n,
                            ),
                          )
                        }
                      />
                    </label>
                  ))}
                </div>
              </section>
            ))}
            <p>A receita da base está incluída no faturamento total.</p>
            <button className="orange" disabled={busy}>
              Salvar metas
            </button>
          </form>
        </dialog>
      )}
      {pub && (
        <dialog open>
          <div className="cline">
            <h2>
              {pub.title} · {filtered.length}
            </h2>
            <button onClick={() => open(null)}>
              <X />
            </button>
          </div>
          <div className="buttons">
            <input
              placeholder="Nome ou código"
              value={term}
              onChange={(e) => search(e.target.value)}
            />
            <select value={order} onChange={(e) => sort(e.target.value)}>
              <option>Maior valor</option>
              <option>Maior espera</option>
              <option>Nome</option>
            </select>
            <button
              onClick={() =>
                mark(
                  filtered
                    .filter(available)
                    .slice(0, 50)
                    .map((x) => x.id),
                )
              }
            >
              Selecionar até 50
            </button>
            <button onClick={() => mark([])}>Limpar</button>
            <button
              className="orange"
              disabled={!count}
              onClick={() => setCamp(!campaign)}
            >
              Simular campanha ({count})
            </button>
          </div>
          {campaign && count > 0 && (
            <section>
              <h3>Simular receita</h3>
              <div className="cgrid three">
                {[
                  "Oferta média (R$)",
                  "Conversão (%)",
                  "Custo por venda (R$)",
                  "Custo fixo (R$)",
                  "Receita substituída por venda (R$)",
                ].map((t, i) => (
                  <label key={i}>
                    {t}
                    <input
                      type="number"
                      min="0"
                      value={[offer, rate, cost, fixed, replaced][i] || ""}
                      onChange={(e) =>
                        [setOffer, setRate, setCost, setFixed, setReplaced][i](
                          Math.min(i === 1 ? 100 : 1e8, num(e.target.value)),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
              <Table
                heads={[
                  "Conversão",
                  "Vendas",
                  "Receita bruta",
                  "Ganho estimado",
                ]}
                rows={uniq([
                  Math.max(0, rate - 10),
                  rate,
                  Math.min(100, rate + 10),
                ]).map((r) => {
                  const n = Math.round((count * r) / 100);
                  return [
                    r + "%",
                    n,
                    money(n * offer),
                    money(n * (offer - cost - replaced) - fixed),
                  ];
                })}
              />
              <p>
                Em migrações de plano, desconte a receita avulsa que o paciente
                já geraria. Os cenários são estimativas.
              </p>
              {all ? (
                <p>Selecione uma unidade para gerar tarefas.</p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    if (
                      confirm(
                        "Criar " +
                          count +
                          " tarefas reais no Followup da unidade? Nenhuma mensagem será enviada.",
                      )
                    )
                      save({
                        action: "campanha",
                        ids: selected,
                        title: f.get("title"),
                        due: f.get("due"),
                        agents: owner ? [owner] : config.team.map((x) => x.id),
                      });
                  }}
                >
                  <div className="cgrid three">
                    <label>
                      Nome da campanha
                      <input
                        name="title"
                        maxLength={80}
                        required
                        defaultValue={pub.title.slice(0, 80)}
                      />
                    </label>
                    <label>
                      Vencimento
                      <input type="datetime-local" name="due" required />
                    </label>
                    <label>
                      Responsável
                      <select
                        value={owner}
                        onChange={(e) => setOwner(+e.target.value)}
                      >
                        <option value={0}>Distribuir na equipe</option>
                        {config.team.map((t) => (
                          <option key={t.id} value={t.id}>
                            {nomePessoa(t.nome)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p>
                    Confira autorização de contato e seleção. Tarefas abertas
                    bloqueiam nova inclusão.
                  </p>
                  <button
                    disabled={busy || !config.team.length}
                    className="orange"
                  >
                    Criar tarefas no Followup
                  </button>
                </form>
              )}
            </section>
          )}
          <Table
            heads={[
              "",
              "Paciente",
              pub.value ? "Valor / indicador" : "LTV recebido",
              "Detalhe",
              "Último followup",
            ]}
            rows={filtered.slice(0, limit).map((x) => [
              <input
                key={x.id}
                type="checkbox"
                aria-label={x.nome}
                disabled={
                  !available(x) || (count >= 50 && !selected.includes(x.id))
                }
                checked={selected.includes(x.id)}
                onChange={(e) =>
                  mark(
                    e.target.checked
                      ? [...selected, x.id]
                      : selected.filter((id) => id !== x.id),
                  )
                }
              />,
              <Link prefetch={false} key={x.id} href={"/clientes/" + x.id}>
                {x.nome} ↗
              </Link>,
              money(val(x)),
              pub.detail?.(x) || x.perfil,
              available(x) ? fmt(x.ultimoContato) : "Tarefa aberta",
            ])}
          />
          {limit < filtered.length && (
            <button onClick={() => more(limit + 50)}>Ver mais</button>
          )}
        </dialog>
      )}
    </div>
  );
}
