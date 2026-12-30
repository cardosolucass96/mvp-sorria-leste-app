import type { Dados } from "./dados";
import { addDaysToClinicDateKey as add } from "@/lib/time";
export type Plano = {
  cliente_id: number;
  plano: string;
  saldo: number | null;
  total: number;
  inicioPrevisao: string | null;
};
export type Config = {
  configs: { chave: string; valor: string }[];
  team: { id: number; nome: string }[];
  today: string;
};
export type Fonte = {
  pages: Dados[];
  plans: Plano[];
  config: Config;
  unit: number;
};
export const dias = (a: string, b: string) =>
  Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export const mesFim = (s: string) =>
  new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7), 0))
    .toISOString()
    .slice(0, 10);
export const total = <T>(a: T[], fn: (v: T) => number) =>
  Math.round(a.reduce((n, x) => n + fn(x), 0) * 100) / 100;
export const uniq = <T>(a: T[]) => Array.from(new Set(a));
export const normal = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
export const manut = (s: string) =>
  /manutencao/.test(normal(s)) && !/semestral|anual/.test(normal(s));
function index<T extends { c: number }>(a: T[]) {
  const map = new Map<number, T[]>();
  for (const x of a) {
    if (!map.has(x.c)) map.set(x.c, []);
    map.get(x.c)!.push(x);
  }
  return (id: number) => map.get(id) || [];
}
export function carteira(
  fontes: Fonte[],
  inicio: string,
  fim: string,
  hoje: string,
) {
  const end = fim < hoje ? fim : hoje;
  const range = (s: string) => s >= inicio && s <= end;
  const pages = fontes.flatMap((f) => f.pages);
  const visits = index(pages.flatMap((p) => p.visits)),
    items = index(pages.flatMap((p) => p.items)),
    receipts = index(pages.flatMap((p) => p.receipts)),
    appointments = index(pages.flatMap((p) => p.appointments)),
    tasks = index(pages.flatMap((p) => p.tasks)),
    plans = index(
      fontes.flatMap((f) => f.plans.map((p) => ({ ...p, c: p.cliente_id }))),
    );
  const clients = new Map(
    pages.flatMap((p) => p.clients).map((c) => [c.id, c]),
  );
  return Array.from(clients.values())
    .map((c) => {
      const id = c.id,
        all = items(id),
        it = all.filter((i) => i.dia <= end || (i.feito && i.feito <= end));
      const exec = all
        .filter((i) => i.feito && i.feito <= end)
        .sort((a, b) => b.feito!.localeCompare(a.feito!));
      const sales = receipts(id)
        .filter((p) => p.dia <= end && p.valor > 0)
        .sort((a, b) => a.dia.localeCompare(b.dia));
      const paid = sales.filter((p) => range(p.dia)),
        base = !!sales[0] && sales[0].dia < inicio;
      const agendas = appointments(id).filter((a) => a.status !== "cancelado");
      const visitas = visits(id)
        .filter((a) => a.dia <= end)
        .sort((a, b) => a.dia.localeCompare(b.dia));
      const aval = visitas.filter(
        (a) =>
          range(a.dia) &&
          a.tipo !== "sessao" &&
          a.avaliador &&
          !["avaliacao", "triagem"].includes(a.status) &&
          it.some((i) => i.a === a.id),
      );
      const primeira = [
        ...visitas.map((a) => a.dia),
        ...agendas.map((a) => a.criado),
        sales[0]?.dia,
      ]
        .filter(Boolean)
        .sort()[0];
      const contatos = tasks(id)
        .filter((t) => t.fim && t.fim <= end)
        .sort((a, b) => a.fim!.localeCompare(b.fim!));
      const contato = contatos.find((t) => range(t.fim!))?.fim;
      const agenda = agendas
        .filter(
          (a) => range(a.criado) && (!base || (contato && a.criado >= contato)),
        )
        .sort((a, b) => a.criado.localeCompare(b.criado))[0];
      const volta =
        agenda &&
        visitas.find((a) => a.dia >= agenda.criado && a.status !== "triagem");
      const inicioJornada = base ? !!contato : !!primeira && range(primeira);
      const passou = base
        ? volta?.dia
        : aval.find((a) => agenda && a.dia >= agenda.criado)?.dia;
      const etapa = !inicioJornada
        ? 0
        : !agenda
          ? 1
          : !passou
            ? 2
            : paid.some((p) => p.dia >= passou)
              ? 4
              : 3;
      const abertos = all.filter((i) => i.aberto);
      const parcial = (i: (typeof all)[number]) =>
        all.some(
          (j) =>
            j.a === i.a &&
            j.id !== i.id &&
            !j.aberto &&
            j.valor > 0 &&
            (j.pago >= j.valor ||
              ["pago", "executando", "concluido"].includes(j.status)),
        );
      const orc = [false, true].map((b) =>
        total(
          abertos.filter((i) => parcial(i) === b),
          (i) => i.valor - i.pago,
        ),
      );
      const ltv = total(sales, (p) => p.valor),
        receita = total(paid, (p) => p.valor),
        ultimo = sales.at(-1)?.dia;
      const idade = ultimo ? dias(ultimo, end) : null;
      const perfil =
        idade === null
          ? "Sem compra"
          : idade > 180
            ? "Inativo"
            : idade > 90
              ? "Em risco"
              : ltv >= 1400 && sales.length >= 3
                ? "VIP"
                : sales.length >= 3
                  ? "Fiel"
                  : ltv >= 800
                    ? "Alto potencial"
                    : "Novo";
      return {
        ...c,
        base,
        primeira,
        aval,
        paid,
        sales,
        exec,
        it,
        orc,
        ltv,
        receita,
        ultimo,
        idade,
        perfil,
        etapa,
        agendas,
        agenda,
        visitas,
        contato,
        ultimoContato: contatos.at(-1)?.fim,
        proximo: agendas.some(
          (a) => a.dia >= hoje && ["agendado", "pendente"].includes(a.status),
        ),
        tarefas: tasks(id),
        plans: plans(id),
      };
    })
    .filter(
      (c) =>
        c.primeira <= end ||
        c.exec.length ||
        c.tarefas.some((t) => t.dia <= end),
    );
}
export type Cliente = ReturnType<typeof carteira>[number];
export function recorrencia(c: Cliente, nome: string, ate: string) {
  const feitos = c.exec.filter((i) => (nome ? i.nome === nome : manut(i.nome)));
  const datas = uniq(feitos.map((i) => i.feito!));
  return {
    feitos,
    ultima: datas[0],
    media:
      datas.length > 1
        ? Math.round(dias(datas.at(-1)!, datas[0]) / (datas.length - 1))
        : null,
    espera: datas.length ? dias(datas[0], ate) : null,
  };
}
export function metas(fontes: Fonte[], de: string, ate: string) {
  const g = Array(10).fill(0) as number[];
  for (let d = de; d <= ate; d = add(mesFim(d), 1)) {
    const fim = mesFim(d),
      peso = (1 + dias(d, fim < ate ? fim : ate)) / Number(fim.slice(-2));
    for (const f of fontes) {
      const entry = f.config.configs.find(
        (v) => v.chave === "meta:" + d.slice(0, 7),
      );
      if (!entry) continue;
      const valores = JSON.parse(entry.valor) as number[];
      g.forEach((_, i) => (g[i] += valores[i] * peso));
    }
  }
  return g.map((n) => Math.round(n));
}
