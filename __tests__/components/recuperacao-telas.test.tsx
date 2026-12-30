import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import Clientes from '@/app/clientes/page';
import Atendimentos from '@/app/atendimentos/page';
import Comissoes from '@/app/comissoes/page';
import MinhasComissoes from '@/app/minhas-comissoes/page';
import MeusProcedimentos from '@/app/meus-procedimentos/page';

const mockParams = new URLSearchParams();
const mockUser = { id: 1, role: 'admin' };
const mockFetch = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({push: jest.fn()}), useSearchParams: () => mockParams,
}));
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({user: mockUser, isAdmin: true, hasRole: () => true}),
}));
jest.mock('@/lib/hooks/useUnitFetch', () => ({ useUnitFetch: () => mockFetch }));
jest.mock('@/lib/utils/usePageTitle', () => jest.fn());
const originalFetch = global.fetch;
beforeEach(() => {
  global.fetch = mockFetch;
  mockFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'Falha' }) });
});
afterEach(() => {
  cleanup();
  global.fetch = originalFetch;
  mockFetch.mockReset();
  jest.restoreAllMocks();
});

test.each([
  ['Clientes', Clientes], ['Atendimentos', Atendimentos], ['Comissões', Comissoes],
  ['Minhas Comissões', MinhasComissoes], ['Meus Procedimentos', MeusProcedimentos],
] as const)('%s permite repetir uma consulta que falhou sem derrubar a página', async (_, Page) => {
  render(<ErrorBoundary><Page /></ErrorBoundary>);
  await screen.findByText(/Não foi possível carregar/i);
  expect(screen.queryByText('Algo deu errado')).toBeNull();
  const antes = mockFetch.mock.calls.length;
  fireEvent.click(screen.getByRole('button', {name: 'Tentar novamente'}));
  await screen.findByText(/Não foi possível carregar/i);
  expect(mockFetch.mock.calls.length).toBeGreaterThan(antes);
});

test('uma falha de renderização não bloqueia a rota seguinte', () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  function Falha(): never { throw new Error('Falha simulada'); }
  const tela = render(<ErrorBoundary resetKey="1:/clientes"><Falha /></ErrorBoundary>);
  expect(screen.getByText('Algo deu errado')).toBeTruthy();
  tela.rerender(<ErrorBoundary resetKey="1:/agenda"><p>Agenda disponível</p></ErrorBoundary>);
  expect(screen.getByText('Agenda disponível')).toBeTruthy();
});

test('consulta recuperada substitui a mensagem pelo resultado', async () => {
  render(<ErrorBoundary><Clientes /></ErrorBoundary>);
  await screen.findByText(/Não foi possível carregar/i);
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({clientes: [], total: 0, totalPages: 0}) });
  fireEvent.click(screen.getByRole('button', {name: 'Tentar novamente'}));
  await screen.findByText('Nenhum cliente cadastrado');
  expect(screen.queryByText(/Não foi possível carregar/i)).toBeNull();
});

test('Clientes faz apenas uma consulta ao abrir a lista', async () => {
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({clientes: [], total: 0, totalPages: 0}) });
  render(<Clientes />);
  await screen.findByText('Nenhum cliente cadastrado');
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
