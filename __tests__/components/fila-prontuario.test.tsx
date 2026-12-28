import { render, screen, fireEvent } from '@testing-library/react';
import FilaPage from '@/app/fila/[slug]/page';

const mockPush = jest.fn();
const mockFetch = jest.fn();
jest.mock('next/navigation', () => ({
  useParams: () => ({slug:'geral'}),
  useRouter: () => ({push:mockPush}),
}));
jest.mock('@/contexts/AuthContext', () => ({useAuth: () => ({user:{id:4}})}));
jest.mock('@/lib/hooks/useUnitFetch', () => ({useUnitFetch: () => mockFetch}));
jest.mock('@/lib/utils/usePageTitle', () => jest.fn());
jest.mock('@/components/domain', () => ({
  StatusBadge: () => null,
  ProntuarioDrawer: ({open}: {open:boolean}) => open ? <div>Histórico aberto</div> : null,
}));

test('Meus Pacientes separa histórico e registro por item do executor', async () => {
  const proc = {atendimento_id:1,cliente_id:3,cliente_nome:'Teste',procedimento_nome:'Limpeza',status:'pago'};
  mockFetch.mockResolvedValue({ok:true,json:async()=>({
    categoria:{nome:'Execução'},
    meusProcedimentos:[{...proc,id:10,executor_id:4},{...proc,id:11,executor_id:4,status:'executando',procedimento_nome:'Coroa'}],
    disponiveis:[{...proc,id:12,executor_id:null}],
  })});
  render(<FilaPage />);
  fireEvent.click(await screen.findByText('Ver histórico'));
  screen.getByText('Histórico aberto');
  expect(mockPush).not.toHaveBeenCalled();
  expect(screen.getAllByRole('button',{name:/Adicionar prontuário/})).toHaveLength(2);
  fireEvent.click(screen.getByRole('button',{name:/Adicionar prontuário.*Coroa/}));
  expect(mockPush).toHaveBeenCalledWith('/fila/geral/11#prontuario');
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
