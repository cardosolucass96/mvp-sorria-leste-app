import { render, screen, fireEvent } from "@testing-library/react";
import Comercial from "@/app/comercial/page";
import { getClinicDateKey } from "@/lib/time";

const mockFetch = jest.fn();
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    currentUnidade: 1,
    hasRole: () => true,
    unidadeNomes: { 1: "A" },
    isLoading: false,
  }),
}));
jest.mock("@/lib/hooks/useUnitFetch", () => ({
  useUnitFetch: () => mockFetch,
}));
jest.mock("@/app/comercial/painel.css", () => ({}));
test("menu completo, tabela única, funis e lista de clientes reais da resposta", async () => {
  const today = getClinicDateKey();
  const original = global.fetch;
  const scroll = window.scrollTo;
  window.scrollTo = jest.fn();
  const page = {
    clients: [
      {
        id: 1,
        nome: "Ana Teste",
        origem: "fachada",
        endereco: "Rua, 1, Bairro",
        nasc: "",
        sexo: "",
        saldo: 0,
      },
    ],
    visits: [
      {
        id: 1,
        c: 1,
        dia: today,
        status: "finalizado",
        avaliador: "A",
        tipo: "normal",
      },
    ],
    items: [
      {
        id: 1,
        c: 1,
        a: 1,
        nome: "Limpeza",
        executor: "B",
        status: "concluido",
        dia: today,
        feito: today,
        valor: 100,
        pago: 100,
        aberto: 0,
      },
    ],
    receipts: [{ c: 1, a: 1, dia: today, valor: 100 }],
    appointments: [],
    tasks: [],
    next: null,
  };
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () =>
      String(url).includes("config")
        ? { team: [], configs: [], today }
        : String(url).includes("ortodontia")
          ? []
          : page,
  })) as unknown as typeof fetch;
  try {
    const { container } = render(<Comercial />);
    await screen.findByText("Onde agir agora");
    const tabs = container.querySelectorAll(".tabs button");
    expect(tabs.length).toBe(9);
    for (const button of Array.from(tabs)) fireEvent.click(button);
    fireEvent.click(tabs[1]);
    expect(container.querySelectorAll(".frow")).toHaveLength(8);
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(container.querySelectorAll(".legend")).toHaveLength(4);
    fireEvent.click(container.querySelector(".frow")!);
    expect(
      screen.getByRole("link", { name: /Ana Teste/ }).getAttribute("href"),
    ).toBe("/clientes/1");
  } finally {
    global.fetch = original;
    window.scrollTo = scroll;
  }
});

test("sessão vencida aciona o fluxo de login sem mostrar dados", async () => {
  const original = global.fetch;
  const expired = jest.fn();
  window.addEventListener("auth:expired", expired);
  global.fetch = jest.fn(async () => ({status:401, ok:false})) as unknown as typeof fetch;
  try {
    render(<Comercial />);
    await screen.findByText(/Sessão expirada/);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Onde agir agora")).toBeNull();
  } finally {
    window.removeEventListener("auth:expired", expired);
    global.fetch = original;
  }
});
