/** @jest-environment jsdom */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

import PagamentoPage from '@/app/atendimentos/[id]/pagamento/page';

const mockPush = jest.fn();
const mockUnitFetch = jest.fn();
const mockApiFetch = jest.fn();
const actualReactUse = React.use;

jest.mock('next/link', () => {
  function MockNextLink({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) {
    return React.createElement('a', { href, ...props }, children);
  }

  return MockNextLink;
});

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

jest.mock('@/lib/hooks/useUnitFetch', () => ({
  useUnitFetch: () => mockUnitFetch,
}));

jest.mock('@/lib/utils/apiFetch', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    currentUnidade: 1,
    hasRole: () => true,
  }),
}));

jest.mock('@/lib/utils/usePageTitle', () => jest.fn());

jest.mock('@/components/ui/Alert', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => React.createElement('div', { role: 'alert' }, children),
}));

jest.mock('@/components/ui/LoadingState', () => ({
  __esModule: true,
  default: ({ text }: { text: string }) => React.createElement('div', null, text),
}));

jest.mock('@/components/ui', () => ({
  useToast: () => ({ toast: { success: jest.fn() } }),
  Badge: ({ children }: { children: React.ReactNode }) => React.createElement('span', null, children),
  Button: ({
    children,
    onClick,
    type = 'button',
    disabled,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
  }) => React.createElement('button', { type, onClick, disabled }, children),
  Card: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
  CardContent: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
  CardDescription: ({ children }: { children: React.ReactNode }) => React.createElement('p', null, children),
  CardFooter: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
  CardHeader: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
  CardTitle: ({ children }: { children: React.ReactNode }) => React.createElement('h2', null, children),
  Checkbox: ({
    label,
    name,
    checked,
    onChange,
  }: {
    label: string;
    name: string;
    checked?: boolean;
    onChange?: (checked: boolean) => void;
  }) => React.createElement(
    'label',
    null,
    React.createElement('input', {
      type: 'checkbox',
      name,
      checked,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange?.(event.target.checked),
    }),
    label
  ),
  Divider: () => React.createElement('hr'),
  Input: ({
    label,
    name,
    value,
    onChange,
    type = 'text',
  }: {
    label: string;
    name: string;
    value?: string;
    onChange?: (value: string) => void;
    type?: string;
  }) => React.createElement(
    'label',
    null,
    label,
    React.createElement('input', {
      name,
      type,
      value: value ?? '',
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange?.(event.target.value),
    })
  ),
  Select: ({
    label,
    name,
    options,
    value,
    onChange,
    placeholder,
  }: {
    label: string;
    name: string;
    options: Array<{ value: string; label: string } | { label: string; options: Array<{ value: string; label: string }> }>;
    value?: string;
    onChange?: (value: string) => void;
    placeholder?: string;
  }) => React.createElement(
    'label',
    null,
    label,
    React.createElement(
      'select',
      {
        name,
        value: value ?? '',
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange?.(event.target.value),
      },
      placeholder ? React.createElement('option', { value: '' }, placeholder) : null,
      ...options.flatMap((option) => (
        'options' in option
          ? option.options.map((groupOption) => React.createElement('option', { key: groupOption.value, value: groupOption.value }, groupOption.label))
          : React.createElement('option', { key: option.value, value: option.value }, option.label)
      ))
    )
  ),
  Textarea: ({
    label,
    name,
    value,
    onChange,
  }: {
    label: string;
    name: string;
    value?: string;
    onChange?: (value: string) => void;
  }) => React.createElement(
    'label',
    null,
    label,
    React.createElement('textarea', {
      name,
      value: value ?? '',
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => onChange?.(event.target.value),
    })
  ),
}));

function mockJsonResponse(data: unknown, init: { ok?: boolean; status?: number } = {}) {
  return Promise.resolve({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => data,
  });
}

describe('PagamentoPage runtime', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    jest.spyOn(React, 'use').mockImplementation(<T,>(value: T | Promise<T>) => {
      if (value && typeof (value as Promise<T>).then === 'function') {
        return { id: '14' } as T;
      }
      return actualReactUse(value as React.Usable<T>);
    });

    mockUnitFetch.mockImplementation((url: string) => {
      if (url === '/api/atendimentos/14') {
        return mockJsonResponse({
          id: 14,
          cliente_id: 2,
          cliente_nome: 'Maria Souza',
          status: 'aguardando_pagamento',
          motivo_saida: null,
          total: 450,
          total_pago: 0,
          itens: [
            {
              id: 101,
              procedimento_id: 9,
              procedimento_nome: 'Limpeza',
              valor: 450,
              valor_original: 450,
              valor_final: null,
              valor_pago: 0,
              desconto_valor: 0,
              desconto_motivo: null,
              status: 'pendente',
              executor_id: null,
              dente_unico: null,
              etapas: [],
              financeiro_status: 'nao_pago',
              saldo: 450,
              destino_status: 'agendar',
              destino_data_agendada: null,
              destino_executor_id: null,
            },
          ],
        });
      }

      if (url === '/api/atendimentos/14/pagamentos?grouped=1') {
        return mockJsonResponse([]);
      }

      if (url === '/api/formas-pagamento') {
        return mockJsonResponse([
          {
            id: 1,
            unidade_id: 1,
            grupo: 'PIX',
            subgrupo: '',
            metodo_base: 'pix',
            ativo: 1,
            taxa_percentual: 0.5,
            taxa_fixa: 0,
            vigente_de: '2025-01-01 00:00:00',
            vigente_ate: null,
            created_at: '2025-01-01 00:00:00',
            updated_at: '2025-01-01 00:00:00',
          },
        ]);
      }

      throw new Error(`Unhandled request: ${url}`);
    });

    mockApiFetch.mockResolvedValue(mockJsonResponse([
      { id: 7, nome: 'Dra. Ana Executor', role: 'executor', roles: ['executor'], ativo: 1 },
    ]));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('exige data para programar o saldo integral sem entrada',async()=>{
    render(React.createElement(PagamentoPage,{params:Promise.resolve({id:'14'})}));
    fireEvent.click(await screen.findByRole('button',{name:'Programar quitação em dinheiro'}));
    const confirmar=screen.getByRole('button',{name:'Confirmar programação'});
    expect(confirmar).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Data da quitação em dinheiro/),{target:{value:'2099-11-21'}});
    mockUnitFetch.mockResolvedValueOnce(mockJsonResponse({programado:true}));
    fireEvent.click(confirmar);
    await waitFor(()=>expect(mockUnitFetch).toHaveBeenCalledWith('/api/atendimentos/14/pagamentos',
      expect.objectContaining({method:'POST',body:JSON.stringify({valor:0,alocacoes:[],programar_dinheiro:{item_id:101,dia:'2099-11-21'}})})));
  });

  it('usa parte do saldo e separa o valor restante de um novo recebimento',async()=>{
    const original=mockUnitFetch.getMockImplementation()!;
    mockUnitFetch.mockImplementation((url:string,init?:RequestInit)=>url==='/api/atendimentos/14/saldo'
      ? mockJsonResponse(init?.method==='POST'?{aplicado:125,saldo:75}:{cliente_id:2,saldo:200,usos:[]})
      : original(url,init));
    render(React.createElement(PagamentoPage,{params:Promise.resolve({id:'14'})}));
    const forma=await screen.findByLabelText(/Forma de pagamento/);
    fireEvent.change(forma,{target:{value:'saldo_cliente'}});
    const valor=screen.getByLabelText(/Valor do saldo a usar/);
    const botao=screen.getByText('Confirmar uso do saldo').closest('button');
    fireEvent.change(valor,{target:{value:'201'}});
    expect(botao).toBeDisabled();
    fireEvent.change(valor,{target:{value:'125,00'}});
    expect(screen.getByText(/325,00/)).toBeVisible();
    fireEvent.click(botao!);
    await waitFor(()=>expect(mockUnitFetch).toHaveBeenCalledWith('/api/atendimentos/14/saldo',
      expect.objectContaining({method:'POST',body:expect.stringContaining('"usar":12500')})));
    expect(mockUnitFetch.mock.calls.some(([url,init])=>url.endsWith('/pagamentos')&&init?.method==='POST')).toBe(false);
    await waitFor(()=>expect(screen.queryByText('Confirmar uso do saldo')).toBeNull());
  });

  it('seleciona Cortesia pelo método e mostra o valor integral sem cobrar', async () => {
    mockApiFetch.mockResolvedValue(mockJsonResponse([{id:7,nome:'Avaliadora',role:'avaliador',ativo:1}]));
    render(React.createElement(PagamentoPage,{params:Promise.resolve({id:'14'})}));
    const forma = await screen.findByLabelText(/Forma de pagamento/);
    const item = screen.getByRole('checkbox', {name:'Limpeza'}) as HTMLInputElement;
    if (!item.checked) fireEvent.click(item);
    fireEvent.change(forma,{target:{value:'-1'}});
    expect(screen.getByText(/Limpeza · .*450,00/)).toBeVisible();
    expect(screen.getByText(/Valor a cobrar .*0,00/)).toBeVisible();
    expect(screen.queryByText('Abrir divisão')).toBeNull();
    expect(screen.getByText('Confirmar cortesia').closest('button')).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Avaliador que concedeu/),{target:{value:'7'}});
    mockUnitFetch.mockResolvedValueOnce(mockJsonResponse({ok:true}));
    fireEvent.click(screen.getByText('Confirmar cortesia'));
    await waitFor(()=>expect(mockUnitFetch).toHaveBeenCalledWith('/api/atendimentos/14/itens/101',
      expect.objectContaining({method:'PUT',body:JSON.stringify({bonus_avaliador_id:7})})));
    expect(mockUnitFetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
    await waitFor(()=>expect(screen.queryByText('Confirmar cortesia')).toBeNull());
  });

  it('exige avaliador ativo para confirmar cortesia sem gerar pagamento',async()=>{
    mockApiFetch.mockResolvedValue(mockJsonResponse([
      {id:7,nome:'Avaliadora',role:'executor',roles:['executor','avaliador'],ativo:1},
      {id:8,nome:'Inativo',role:'avaliador',ativo:0},
      {id:9,nome:'Executor',role:'executor',ativo:1},
    ]));
    render(React.createElement(PagamentoPage,{params:Promise.resolve({id:'14'})}));
    fireEvent.click(await screen.findByText('Bônus do avaliador'));
    const seletor=screen.getByLabelText(/Avaliador que concedeu/) as HTMLSelectElement;
    expect(Array.from(seletor.options,o=>o.text)).toEqual(['Selecione o avaliador','Avaliadora']);
    expect(screen.getByText('Confirmar cortesia').closest('button')).toBeDisabled();
    fireEvent.change(seletor,{target:{value:'7'}});
    mockUnitFetch.mockResolvedValueOnce(mockJsonResponse({ok:true}));
    fireEvent.click(screen.getByText('Confirmar cortesia'));
    await waitFor(()=>expect(mockUnitFetch).toHaveBeenCalledWith('/api/atendimentos/14/itens/101',
      expect.objectContaining({method:'PUT',body:JSON.stringify({bonus_avaliador_id:7})})));
    await waitFor(()=>expect(screen.queryByText('Confirmar cortesia')).toBeNull());
  });

  it('preserva o agendamento vencido e só permite mudar o destino dos itens não concluídos',async()=>{
    const base={procedimento_id:1,valor:100,valor_pago:100,valor_final:100,status:'pago',saldo:0,financeiro_status:'pago'};
    mockUnitFetch.mockResolvedValueOnce(mockJsonResponse({id:14,cliente_id:2,cliente_nome:'Teste',status:'aguardando_pagamento',total:300,total_pago:300,saldo:0,
      created_at:'2020-11-01',itens:[
        {...base,id:101,procedimento_nome:'Canal',destino_status:'agendar',possui_agendamento_ativo:1,destino_data_agendada:'2020-09-03T03:00:00Z'},
        {...base,id:102,procedimento_nome:'Restauração',status:'concluido'},
        {...base,id:103,procedimento_nome:'Manutenção'}]}));
    render(React.createElement(PagamentoPage, { params: Promise.resolve({ id: '14' }) }));
    await screen.findByText('Teste');
    expect(screen.getAllByLabelText(/^Destino/)).toHaveLength(2);
    expect(screen.getByText(/Histórico preservado/)).toBeVisible();
    expect(screen.getByText(/Agendamento existente/)).toBeVisible();
    expect(screen.getByRole('button',{name:/Salvar destinos e liberar/})).toBeEnabled();
    fireEvent.change(screen.getAllByLabelText(/^Destino/)[0],{target:{value:'anterior'}});
    expect(screen.getByLabelText(/Data da realização/)).toHaveValue('');
    expect(screen.getByLabelText(/Dentista responsável/)).toBeVisible();
    expect(screen.getByRole('button',{name:/Salvar destinos e liberar/})).toBeDisabled();
  });

  it('troca o destino e pede data e dentista em cada etapa anterior',async()=>{
    mockUnitFetch.mockResolvedValueOnce(mockJsonResponse({id:14,cliente_id:2,cliente_nome:'Teste',status:'aguardando_pagamento',total:100,total_pago:100,saldo:0,
      created_at:'2020-11-01',itens:[{id:101,procedimento_nome:'Prótese',procedimento_id:1,valor:100,valor_pago:100,valor_final:100,status:'pago',saldo:0,financeiro_status:'pago',
      etapas_valores:JSON.stringify({tratamento:{tipo:'entrega',numero:1,etapas:['Moldagem','Prova','Entrega']}})}]}));
    render(React.createElement(PagamentoPage, { params: Promise.resolve({ id: '14' }) }));
    const destino=(idx=0)=>screen.getAllByLabelText(/^Destino/)[idx] as HTMLSelectElement;
    await screen.findByText('Teste');
    expect(Array.from(destino().options,o=>o.text)).toEqual(['Realizado anteriormente','Sem data','Fazer hoje','Agendar para']);
    fireEvent.change(destino(),{target:{value:'anterior'}});
    expect(screen.getByLabelText(/Data da realização/)).toBeVisible();
    fireEvent.change(destino(1),{target:{value:'anterior'}});
    expect(screen.getAllByLabelText(/Data da realização/)).toHaveLength(2);
    expect(screen.getAllByLabelText(/Dentista responsável/)).toHaveLength(2);
    expect(destino(2)).toHaveValue('deixar_data_em_aberto');
    fireEvent.change(destino(1),{target:{value:'deixar_data_em_aberto'}});
    fireEvent.change(destino(),{target:{value:'agendar'}});
    expect(screen.getByLabelText(/Data do agendamento/)).toBeVisible();
    fireEvent.change(destino(),{target:{value:'deixar_data_em_aberto'}});
    expect(screen.queryByLabelText(/Data do agendamento/)).toBeNull();
    expect(screen.queryByLabelText(/Data da realização/)).toBeNull();
  });

  it('carrega a tela sem quebrar a ordem dos hooks após sair do loading', async () => {
    render(React.createElement(PagamentoPage, { params: Promise.resolve({ id: '14' }) }));

    expect(screen.getByText('Carregando pagamento...')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Maria Souza')).toBeInTheDocument();
    });

    expect(screen.getByText('Pagamentos registrados')).toBeInTheDocument();
    expect(screen.queryByText('Carregando pagamento...')).not.toBeInTheDocument();
  });

  it('exibe na lista o valor customizado completo de procedimento com etapas', async () => {
    mockUnitFetch.mockImplementation((url: string) => {
      if (url === '/api/atendimentos/14') {
        return mockJsonResponse({
          id: 14,
          cliente_id: 2,
          cliente_nome: 'Maria Souza',
          status: 'aguardando_pagamento',
          motivo_saida: null,
          total: 2000,
          total_pago: 0,
          itens: [
            {
              id: 101,
              procedimento_id: 9,
              procedimento_nome: 'Implante',
              valor: 2000,
              valor_original: 2000,
              valor_final: 2000,
              valor_pago: 0,
              desconto_valor: 0,
              desconto_motivo: null,
              status: 'pendente',
              executor_id: null,
              dente_unico: '18',
              etapas: [
                { id: 10100031, item_atendimento_id: 101, nome: 'Cirurgia', valor: 1333.33, valor_pago: 0, saldo: 1333.33, financeiro_status: 'nao_pago' },
                { id: 10100032, item_atendimento_id: 101, nome: 'Coroa', valor: 666.67, valor_pago: 0, saldo: 666.67, financeiro_status: 'nao_pago' },
              ],
              financeiro_status: 'nao_pago',
              saldo: 2000,
              destino_status: 'agendar',
              destino_data_agendada: null,
              destino_executor_id: null,
            },
          ],
        });
      }

      if (url === '/api/atendimentos/14/pagamentos?grouped=1') return mockJsonResponse([]);
      if (url === '/api/formas-pagamento') return mockJsonResponse([]);
      throw new Error(`Unhandled request: ${url}`);
    });

    render(React.createElement(PagamentoPage, { params: Promise.resolve({ id: '14' }) }));

    await waitFor(() => {
      expect(screen.getAllByText(/R\$\s*2\.000,00/).length).toBeGreaterThan(0);
    });

    expect(screen.getAllByText(/R\$\s*1\.333,33/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/R\$\s*666,67/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/R\$\s*1\.500,00/)).not.toBeInTheDocument();
  });

  it('usa o valor atual como base quando valor_original legado é menor ao salvar desconto', async () => {
    mockUnitFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/atendimentos/14') {
        return mockJsonResponse({
          id: 14,
          cliente_id: 2,
          cliente_nome: 'Maria Souza',
          status: 'aguardando_pagamento',
          motivo_saida: null,
          total: 100,
          total_pago: 0,
          itens: [
            {
              id: 101,
              procedimento_id: 1,
              procedimento_nome: 'Limpeza',
              valor: 100,
              valor_original: 98,
              valor_final: 100,
              valor_pago: 0,
              desconto_valor: 0,
              desconto_motivo: null,
              status: 'pendente',
              executor_id: null,
              dente_unico: null,
              etapas: [],
              financeiro_status: 'nao_pago',
              saldo: 100,
              destino_status: 'agendar',
              destino_data_agendada: null,
              destino_executor_id: null,
            },
          ],
        });
      }

      if (url === '/api/atendimentos/14/pagamentos?grouped=1') {
        return mockJsonResponse([]);
      }

      if (url === '/api/formas-pagamento') {
        return mockJsonResponse([
          {
            id: 1,
            unidade_id: 1,
            grupo: 'PIX',
            subgrupo: '',
            metodo_base: 'pix',
            ativo: 1,
            taxa_percentual: 0.5,
            taxa_fixa: 0,
            vigente_de: '2025-01-01 00:00:00',
            vigente_ate: null,
            created_at: '2025-01-01 00:00:00',
            updated_at: '2025-01-01 00:00:00',
          },
        ]);
      }

      if (url === '/api/atendimentos/14/itens/101' && init?.method === 'PUT') {
        return mockJsonResponse({ id: 101 });
      }

      throw new Error(`Unhandled request: ${url}`);
    });

    render(React.createElement(PagamentoPage, { params: Promise.resolve({ id: '14' }) }));

    await waitFor(() => {
      expect(screen.getByText('Maria Souza')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Desconto' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar desconto' }));

    await waitFor(() => {
      expect(mockUnitFetch).toHaveBeenCalledWith(
        '/api/atendimentos/14/itens/101',
        expect.objectContaining({ method: 'PUT' })
      );
    });

    const putCall = mockUnitFetch.mock.calls.find(
      ([url, init]: [string, RequestInit | undefined]) =>
        url === '/api/atendimentos/14/itens/101' && init?.method === 'PUT'
    );

    expect(JSON.parse(String(putCall?.[1]?.body))).toMatchObject({
      valor_final: 100,
    });
  });

  it('não oferece retomada na tela financeira quando os itens ficaram em orçamento', async () => {
    const original = mockUnitFetch.getMockImplementation()!;
    mockUnitFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      const response = await original(url, init);
      if (url !== '/api/atendimentos/14') return response;
      return mockJsonResponse({...await response.json(), status:'encerrado', itens:[], total:0, total_pago:0});
    });
    render(React.createElement(PagamentoPage, {params:Promise.resolve({id:'14'})}));
    await screen.findByText('Maria Souza');
    expect(screen.queryByRole('button',{name:/Retomar/i})).toBeNull();
    expect(screen.queryByLabelText(/Forma de pagamento/)).toBeNull();
  });

  it('mantém a tela em modo histórico após o encerramento', async () => {
    const original = mockUnitFetch.getMockImplementation()!;
    mockUnitFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      const response = await original(url, init);
      if (url !== '/api/atendimentos/14') return response;
      return mockJsonResponse({ ...await response.json(), status: 'finalizado', recebimento_pendente_habilitado: true });
    });
    render(React.createElement(PagamentoPage, { params: Promise.resolve({ id: '14' }) }));
    await screen.findByText('Maria Souza');
    expect(screen.queryByRole('button', { name: 'Confirmar pagamento' })).not.toBeInTheDocument();
    expect(screen.getByText('Consulte o histórico financeiro do atendimento.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enviar para orçamento em aberto — Limpeza/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /Orçar todos/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Salvar destinos e liberar/ })).not.toBeInTheDocument();
  });

  it('repete a mesma chave após falha de rede no recebimento', async () => {
    const original = mockUnitFetch.getMockImplementation()!;
    let attempts = 0;
    mockUnitFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/atendimentos/14/pagamentos' && init?.method === 'POST') {
        if (++attempts === 1) throw new Error('Conexão interrompida');
        return mockJsonResponse({ id: 123 }, { status: 201 });
      }
      return original(url, init);
    });
    render(React.createElement(PagamentoPage, { params: Promise.resolve({ id: '14' }) }));
    await screen.findByText('Maria Souza');
    const select = screen.getByRole('checkbox', { name: 'Limpeza' }) as HTMLInputElement;
    if (!select.checked) fireEvent.click(select);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar pagamento' }));
    await screen.findByText('Conexão interrompida');
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar pagamento' }));
    await waitFor(() => expect(attempts).toBe(2));
    const calls = mockUnitFetch.mock.calls.filter(([url, init]) => url === '/api/atendimentos/14/pagamentos' && init?.method === 'POST');
    const first = calls[0][1].headers['Idempotency-Key'];
    expect(first).toEqual(expect.any(String));
    expect(calls[1][1].headers['Idempotency-Key']).toBe(first);
  });

});
