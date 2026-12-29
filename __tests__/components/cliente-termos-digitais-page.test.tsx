import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

import ClienteDetalhePage from '@/app/clientes/[id]/page';

const mockPush = jest.fn();
const mockUseAuth = jest.fn();
const mockUnitFetch = jest.fn();
const actualReactUse = React.use;

jest.mock('next/link', () => {
  const NextLinkMock = ({ children, href, ...props }: { children: React.ReactNode; href: string; [key: string]: unknown }) => (
    <a href={href as string} {...props}>{children}</a>
  );
  NextLinkMock.displayName = 'NextLinkMock';
  return NextLinkMock;
});

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock('@/lib/hooks/useUnitFetch', () => ({
  useUnitFetch: () => mockUnitFetch,
}));

jest.mock('@/lib/utils/print', () => ({
  finalizarJanelaDeImpressao: jest.fn(),
}));

jest.mock('@/components/domain', () => ({
  StatusBadge: ({ status }: { status: string }) => <span>{status}</span>,
  ClienteForm: () => null,
  AnexosGallery: () => <div>AnexosGallery</div>,
}));

jest.mock('@/components/ui', () => ({
  useToast: () => ({ toast: { success: jest.fn(), error: jest.fn() } }),
  Alert: ({ children }: { children: React.ReactNode }) => <div role="alert">{children}</div>,
  LoadingState: ({ text }: { text?: string }) => <div>{text || 'Carregando...'}</div>,
  EmptyState: ({ title }: { title: string }) => <div>{title}</div>,
  ConfirmDialog: () => null,
  Card: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  PageHeader: ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
    <div>
      <h1>{title}</h1>
      <div>{actions}</div>
    </div>
  ),
  Button: ({
    children,
    onClick,
    disabled,
    type = 'button',
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    type?: 'button' | 'submit' | 'reset';
  }) => (
    <button type={type} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
  Modal: ({
    isOpen,
    title,
    children,
    footer,
  }: {
    isOpen: boolean;
    title: string;
    children: React.ReactNode;
    footer?: React.ReactNode;
  }) => isOpen ? (
    <div>
      <h2>{title}</h2>
      <div>{children}</div>
      <div>{footer}</div>
    </div>
  ) : null,
  Tabs: ({
    tabs,
    activeTab,
    onTabChange,
  }: {
    tabs: Array<{ key: string; label: string; count?: number }>;
    activeTab: string;
    onTabChange: (value: string) => void;
  }) => (
    <div>
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          aria-pressed={activeTab === tab.key}
          onClick={() => onTabChange(tab.key)}
        >
          {tab.label}{tab.key==='agendamentos' && tab.count}
        </button>
      ))}
    </div>
  ),
  Input: ({
    label,
    name,
    value,
    onChange,
    error,
  }: {
    label: string;
    name: string;
    value: string;
    onChange: (value: string) => void;
    error?: string;
  }) => (
    <label>
      <span>{label}</span>
      <input aria-label={label} name={name} value={value} onChange={(e) => onChange(e.target.value)} />
      {error ? <span>{error}</span> : null}
    </label>
  ),
  Textarea: ({
    label,
    name,
    value,
    onChange,
    error,
  }: {
    label: string;
    name: string;
    value: string;
    onChange: (value: string) => void;
    error?: string;
  }) => (
    <label>
      <span>{label}</span>
      <textarea aria-label={label} name={name} value={value} onChange={(e) => onChange(e.target.value)} />
      {error ? <span>{error}</span> : null}
    </label>
  ),
}));

function jsonResponse(data: unknown, init: { ok?: boolean; status?: number } = {}) {
  return Promise.resolve({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => data,
  });
}

describe('ClienteDetalhePage', () => {
  let nascimento: string;
  let termosDigitaisMock: Array<Record<string, unknown>>;
  let termosMock: Array<Record<string, unknown>>;
  let followupsMock: Array<Record<string, unknown>>;

  beforeEach(() => {
    jest.clearAllMocks();
    nascimento = '1990-01-20';
    termosDigitaisMock = [];
    followupsMock = [];
    termosMock = [
      { id: 99, slug: 'termo-consentimento', titulo: 'Termo de Consentimento', permite_autentique: 1 },
    ];

    jest.spyOn(React, 'use').mockImplementation(<T,>(value: T | Promise<T>) => {
      if (value && typeof (value as Promise<T>).then === 'function') {
        return { id: '10' } as T;
      }
      return actualReactUse(value as React.Usable<T>);
    });

    mockUseAuth.mockReturnValue({
      currentUnidade: 1, hasRole: () => true,
      user: { id: 1, nome: 'Admin', role: 'admin', roles: ['admin'] },
    });

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.endsWith('/api/clientes/10')) {
        return jsonResponse({
          id: 10,
          nome: 'Maria Teste',
          cpf: '12345678910',
          telefone: '85999999999',
          email: 'maria@example.com',
          data_nascimento: nascimento,
          endereco: 'Rua Exemplo, 10',
          origem: 'indicacao',
          sexo: 'feminino',
          plano_odontologico: 'Clin',
          observacoes: null,
          created_at: '2026-07-10T12:00:00.000Z',
        });
      }

      if (url.endsWith('/api/clientes/10/ficha')) {
        return jsonResponse({
          atendimentos: [],
          procedimentos: [],
          pagamentos: [],
          pagamentos_alocacoes: [],
          historico: [],
          prontuarios: [],
          movimentacoes: [],
        });
      }

      if (url.endsWith('/api/clientes/10/termos')) {
        return jsonResponse(termosMock);
      }

      if (url.endsWith('/api/clientes/10/termos-digitais')) {
        return jsonResponse(termosDigitaisMock);
      }

      if (url.endsWith('/api/clientes/10/vinculos')) {
        return jsonResponse([]);
      }

      if (url.endsWith('/api/clientes/10/saldo')) {
        return jsonResponse({ saldo: 0, saldo_calculado: 0 });
      }

      if (url.endsWith('/api/clientes/10/anexos')) {
        return jsonResponse([]);
      }

      throw new Error(`fetch não mockado: ${url}`);
    }) as jest.Mock;

    mockUnitFetch.mockImplementation(async (input: string, init?: RequestInit) => {
      if(input==='/api/termos/dentistas') return jsonResponse([
        {id:5,nome:'Dra. Marina',cro:'CE 12345'},{id:6,nome:'Dr. Paulo',cro:null},{id:7,nome:'Dra. Luana',cro:'RN 100'}
      ]);
      if(input.startsWith('/api/ortodontia/planos')) return jsonResponse([]);
      if (input.startsWith('/api/agendamentos')) {
        return jsonResponse([]);
      }

      if (input.startsWith('/api/followup')) {
        return jsonResponse({ items: followupsMock });
      }

      if (input.endsWith('/render')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const profissional = body.placeholders?.profissional_nome || '';
        return jsonResponse({
          html: `<p><strong class="termo-variable">Maria Teste</strong></p><p><strong class="termo-variable">${profissional}</strong></p>`,
          titulo: 'Termo de Consentimento',
          slug: 'termo-consentimento',
          placeholdersNaoEncontrados: [],
          draft: {
            campos: [
              { key: 'cliente_nome', label: 'Nome do paciente', tipo: 'text', value: 'Maria Teste', required: true, source: 'cliente' },
              { key: 'profissional_nome', label: 'Nome do profissional', tipo: 'text', value: profissional, required: true, source: 'manual' },
            ],
            pendentes: profissional ? [] : ['profissional_nome'],
            placeholdersUsados: ['cliente_nome', 'profissional_nome'],
          },
        });
      }

      if (input.endsWith('/autentique')) {
        termosDigitaisMock = [{
          id: 1,
          cliente_id: 10,
          unidade_id: 1,
          termo_id: 99,
          termo_slug: 'termo-consentimento',
          termo_titulo: 'Termo de Consentimento',
          signatario_nome: 'Maria Teste',
          signatario_cpf: '12345678910',
          signatario_email: 'maria@example.com',
          signatario_telefone: '85999999999',
          placeholders_json: '{"profissional_nome":"Dra. Helena"}',
          html_renderizado: '<p>ok</p>',
          autentique_document_id: 'doc-1',
          autentique_signature_public_id: 'signature-1',
          autentique_short_link: 'https://assina.ae/assinatura-1',
          status: 'criado',
          pdf_assinado_url: null,
          viewed_at: null,
          signed_at: null,
          rejected_at: null,
          finished_at: null,
          created_by: 1,
          created_at: '2026-07-18T12:00:00.000Z',
          updated_at: '2026-07-18T12:00:00.000Z',
        }];

        return jsonResponse({
          documentoId: 'doc-1',
          signaturePublicId: 'signature-1',
          shortLink: 'https://assina.ae/assinatura-1',
          status: 'criado',
        }, { status: 201 });
      }

      throw new Error(`unitFetch não mockado: ${input}`);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('mostra as previsões e o benefício final na ficha sem contar duas vezes o retorno agendado',async()=>{
    const anterior=mockUnitFetch.getMockImplementation()!;
    mockUnitFetch.mockImplementation(async (url:string,init?:RequestInit)=>{
      if(url==='/api/ortodontia/planos?agenda=1&cliente_id=10') return jsonResponse([{
        cliente_id:10,plano:'PLANO ANUAL',raiz:15,agendamento:22,total:12,saldo:2,atendimento_id:8,
        previsoes:[{numero:11,dia:'2027-01-01',beneficios:['Profilaxia']},{numero:12,dia:'2027-01-31',beneficios:['Clareamento']}]
      }]);
      if(url.startsWith('/api/agendamentos?')) return jsonResponse([{id:22,status:'pendente',tipo:'procedimento'}]);
      return anterior(url,init);
    });
    render(<ClienteDetalhePage params={Promise.resolve({id:'10'})}/>);
    fireEvent.click(await screen.findByRole('button',{name:/Agendamentos.*2/}));
    expect(await screen.findByText('Manutenção 12/12')).toBeVisible();
    expect(screen.getByText('31/01/2027')).toBeVisible();
    expect(screen.getByText('Clareamento')).toBeVisible();
  });

  it('permite orçar apenas o procedimento com saldo de uma visita encerrada da unidade atual', async () => {
    const original = global.fetch;
    const item = { atendimento_id: 17, valor: 200, valor_pago: 50, status: 'pendente', created_at: '2023-01-01T12:00:00Z' };
    global.fetch = jest.fn(async (input: RequestInfo | URL) => String(input).endsWith('/api/clientes/10/ficha')
      ? jsonResponse({
        atendimentos: [{ id: 17, unidade_id: 1, status: 'encerrado' }, { id: 18, unidade_id: 2, status: 'finalizado' }],
        procedimentos: [
          { ...item, id: 21, procedimento_nome: 'Clareamento' },
          { ...item, id: 22, procedimento_nome: 'Limpeza', valor_pago: 200 },
          { ...item, id: 23, procedimento_nome: 'Extração', atendimento_id: 18 },
          { ...item, id: 24, procedimento_nome: 'Restauração', status: 'pago', valor_pago: 0 },
        ],
        pagamentos: [], historico: [], prontuarios: [], movimentacoes: [],
      }) : original(input)) as typeof fetch;
    render(<ClienteDetalhePage params={Promise.resolve({ id: '10' })} />);
    fireEvent.click(await screen.findByRole('button', { name: /Procedimentos/ }));
    expect(await screen.findByRole('button', { name: 'Orçar todos (1)' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: /Enviar para orçamento em aberto/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Enviar para orçamento em aberto — Clareamento/ }));
    mockUnitFetch.mockResolvedValueOnce(jsonResponse({ enviados: 1 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar para orçamento' }));
    await waitFor(() => expect(mockUnitFetch).toHaveBeenCalledWith('/api/atendimentos/17/orcamento',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ itens: [21] }) })));
  });

  it('abre a ficha sem consultar anexos e termos, carregando-os ao abrir Anexos', async () => {
    render(<ClienteDetalhePage params={Promise.resolve({ id: '10' })} />);
    await screen.findByRole('heading', { name: 'Maria Teste' });

    const chamadas = () => (global.fetch as jest.Mock).mock.calls.map(([url]) => String(url));
    expect(chamadas().some(url => /\/(anexos|termos|termos-digitais)$/.test(url))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Anexos' }));
    await waitFor(() => {
      expect(chamadas()).toContain('/api/clientes/10/anexos');
      expect(chamadas()).toContain('/api/clientes/10/termos-digitais');
    });
  });

  it('inicia agenda, saldo e vínculos enquanto a ficha ainda está carregando', async () => {
    const fetchOriginal = (global.fetch as jest.Mock).getMockImplementation()!;
    let liberarFicha!: (resposta: Response) => void;
    (global.fetch as jest.Mock).mockImplementation((input: RequestInfo | URL) => {
      if (String(input).endsWith('/ficha')) return new Promise<Response>(resolve => { liberarFicha = resolve; });
      return fetchOriginal(input);
    });
    render(<ClienteDetalhePage params={Promise.resolve({ id: '10' })} />);
    await waitFor(() => {
      expect(mockUnitFetch).toHaveBeenCalledWith(expect.stringContaining('/api/agendamentos?'));
      expect(global.fetch).toHaveBeenCalledWith('/api/clientes/10/saldo');
      expect(global.fetch).toHaveBeenCalledWith('/api/clientes/10/vinculos');
    });
    liberarFicha({ ok: true, json: async () => ({ atendimentos: [], procedimentos: [], pagamentos: [], historico: [], prontuarios: [], movimentacoes: [] }) } as Response);
    await screen.findByRole('heading', { name: 'Maria Teste' });
  });

  it('exibe todos os followups na aba Dados, abaixo do saldo, sem uma aba própria', async () => {
    followupsMock = [
      {
        id: 21,
        cliente_id: 10,
        unidade_id: 1,
        responsavel_usuario_id: 2,
        criado_por_id: 1,
        concluida_por_id: null,
        excluida_por_id: null,
        tipo: 'retorno',
        titulo: 'Confirmar retorno',
        descricao: 'Ligar para a cliente pela manhã.',
        status: 'aberta',
        vencimento_em: '2026-08-03T12:00:00.000Z',
        nota_conclusao: null,
        concluida_em: null,
        excluida_em: null,
        created_at: '2026-08-01T12:00:00.000Z',
        updated_at: '2026-08-01T12:00:00.000Z',
        cliente_nome: 'Maria Teste',
        cliente_telefone: '85999999999',
        responsavel_usuario_nome: 'Ana',
        criado_por_nome: 'Admin',
        concluida_por_nome: null,
      },
      {
        id: 22,
        cliente_id: 10,
        unidade_id: 1,
        responsavel_usuario_id: 2,
        criado_por_id: 1,
        concluida_por_id: 2,
        excluida_por_id: null,
        tipo: 'cobranca',
        titulo: 'Cobrança concluída',
        descricao: null,
        status: 'concluida',
        vencimento_em: '2026-07-30T12:00:00.000Z',
        nota_conclusao: 'Pagamento confirmado.',
        concluida_em: '2026-07-30T14:00:00.000Z',
        excluida_em: null,
        created_at: '2026-07-29T12:00:00.000Z',
        updated_at: '2026-07-30T14:00:00.000Z',
        cliente_nome: 'Maria Teste',
        cliente_telefone: '85999999999',
        responsavel_usuario_nome: 'Ana',
        criado_por_nome: 'Admin',
        concluida_por_nome: 'Ana',
      },
    ];

    render(<ClienteDetalhePage params={Promise.resolve({ id: '10' })} />);

    await waitFor(() => {
      expect(screen.getByText('Confirmar retorno')).toBeInTheDocument();
      expect(screen.getByText('Cobrança concluída')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Followups' })).not.toBeInTheDocument();

    const saldoHeading = screen.getByRole('heading', { name: 'Saldo do Cliente' });
    const followupsHeading = screen.getByRole('heading', { name: 'Followups' });
    expect(saldoHeading.compareDocumentPosition(followupsHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(screen.getByText('Aberta')).toBeInTheDocument();
    expect(screen.getByText('Concluída')).toBeInTheDocument();
    expect(screen.getByText('Pagamento confirmado.')).toBeInTheDocument();
    expect(mockUnitFetch).toHaveBeenCalledWith('/api/followup?cliente_id=10&status=aberta,concluida');

    fireEvent.click(screen.getByRole('button', { name: 'Novo Followup' }));
    expect(mockPush).toHaveBeenCalledWith('/followup?open=1&cliente_id=10');
  });

  it('exige responsável para imprimir e mantém os dados ao mudar para digital', async()=>{
    nascimento='2017-01-01';
    render(<ClienteDetalhePage params={Promise.resolve({id:'10'})}/>);
    fireEvent.click(await screen.findByRole('button',{name:'Gerar termo'}));
    fireEvent.change(await screen.findByRole('combobox'),{target:{value:'termo-consentimento'}});
    const imprimir=screen.getByRole('button',{name:'Gerar e abrir'});
    expect(imprimir).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Nome completo do responsável'),{target:{value:'Responsável Teste'}});
    fireEvent.change(screen.getByLabelText('CPF do responsável'),{target:{value:'52998224725'}});
    fireEvent.change(screen.getByLabelText('Relação com o paciente'),{target:{value:'Mãe'}});
    expect(imprimir).toBeEnabled();
    fireEvent.click(screen.getByRole('button',{name:'Digital no Autentique'}));
    expect(screen.getByLabelText('Nome completo do responsável')).toHaveValue('Responsável Teste');
    await screen.findByLabelText('Nome do profissional');
  });

  it.each([true,false])('seleciona apenas dentista com CRO e atualiza o campo, digital %s',async digital=>{
    termosMock[0].exige_dentista=true;
    render(<ClienteDetalhePage params={Promise.resolve({ id:'10' })}/>);
    fireEvent.click(await screen.findByRole('button',{name:'Gerar termo'}));
    if(digital) fireEvent.click(await screen.findByRole('button',{name:'Digital no Autentique'}));
    fireEvent.change(await screen.findByRole('combobox'),{target:{value:'termo-consentimento'}});
    expect(await screen.findByRole('option',{name:/Dr. Paulo/})).toBeDisabled();
    const campo=screen.getByRole('combobox',{name:/Dentista responsável/});
    fireEvent.change(campo,{target:{value:'5'}});
    expect(screen.getByLabelText('CRO do profissional')).toHaveValue('CE 12345');
    fireEvent.change(campo,{target:{value:'7'}});
    expect(screen.getByLabelText('CRO do profissional')).toHaveValue('RN 100');
    if(digital) await waitFor(()=>expect(mockUnitFetch).toHaveBeenCalledWith(expect.stringMatching(/render$/),
      expect.objectContaining({body:expect.stringContaining('"dentista_id":7')})));
  });

  it('alterna para digital, revisa os campos e mostra o link gerado', async () => {
    render(<ClienteDetalhePage params={Promise.resolve({ id: '10' })} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Gerar termo' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Gerar termo' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Digital no Autentique' }));

    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'termo-consentimento' },
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Nome do paciente')).toHaveValue('Maria Teste');
      expect(screen.getByLabelText('Nome do profissional')).toBeInTheDocument();
    });

    expect(screen.queryByText('Campo obrigatório.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gerar link no Autentique' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Gerar link no Autentique' }));

    await waitFor(() => {
      expect(screen.getByText(/Preencha os campos obrigatórios antes de gerar o link:/)).toBeInTheDocument();
      expect(screen.getByText('Campo obrigatório.')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Nome do profissional'), {
      target: { value: 'Dra. Helena' },
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Gerar link no Autentique' })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Gerar link no Autentique' }));

    await waitFor(() => {
      expect(screen.getByText('Link de assinatura criado')).toBeInTheDocument();
      expect(screen.getByText('https://assina.ae/assinatura-1')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Anexos' }));

    await waitFor(() => {
      expect(screen.getAllByText('Termo de Consentimento').length).toBeGreaterThan(0);
      expect(screen.getByText('Aguardando assinatura')).toBeInTheDocument();
    });
  });

  it('indica quando o termo selecionado é somente para impressão', async () => {
    termosMock = [
      { id: 101, slug: 'referencia-implante', titulo: 'Referência implante', permite_autentique: 0 },
    ];

    render(<ClienteDetalhePage params={Promise.resolve({ id: '10' })} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Gerar termo' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Gerar termo' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Digital no Autentique' }));
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'referencia-implante' },
    });

    await waitFor(() => {
      expect(screen.getByText('Este termo é somente para impressão')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Disponível só para impressão' })).toBeDisabled();
    });
  });
});
