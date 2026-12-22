import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TrocarProcedimento from '@/components/domain/TrocarProcedimento';

const mockFetch = jest.fn();
jest.mock('@/contexts/AuthContext', () => ({useAuth: () => ({ hasRole: () => true })}));
jest.mock('@/lib/hooks/useUnitFetch', () => ({useUnitFetch: () => mockFetch}));
jest.mock('@/components/ui', () => ({
  Button: ({children,disabled,onClick,title}: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button disabled={disabled} onClick={onClick} title={title}>{children}</button>, useToast: () => ({ toast: { success: jest.fn() } }),
}));
jest.mock('@/components/ui/SearchableSelect', () => function Select({onChange}: {onChange:(v:string)=>void}) {
  return <button onClick={() => onChange('item-2')}>Escolher destino</button>;
});

const item = { id:1, procedimento_nome:'Teste', procedimento_id:1, status:'pago', valor:100, valor_pago:60, valor_final:null };
const atendimento = { id:4, status:'aguardando_pagamento', itens:[item, {...item,id:2,valor:45,valor_pago:0,status:'pendente'}] };

test('exige escolher o destino do original e mostra o excedente antes de confirmar', async () => {
  const atualizar = jest.fn();
  mockFetch.mockResolvedValueOnce({ok:true,json:async()=>[]})
    .mockResolvedValueOnce({ok:true,json:async()=>({aplicado:45,credito:15})});
  render(<TrocarProcedimento item={item} atendimento={atendimento} disabled={false} atualizar={atualizar}/>);
  fireEvent.click(screen.getByTitle('Trocar procedimento'));
  fireEvent.click(await screen.findByText('Escolher destino'));
  expect(screen.getByText(/15,00/)).toBeTruthy();
  expect((screen.getByText('Confirmar troca') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByRole('radio').every(r=>!(r as HTMLInputElement).checked)).toBe(true);
  fireEvent.click(screen.getByText('Registrar desistência'));
  fireEvent.click(screen.getByText('Confirmar troca'));
  await waitFor(()=>expect(atualizar).toHaveBeenCalledTimes(1));
  expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toMatchObject({
    destino_original:'desistencia', item_id:1, item_destino_id:2, pago_centavos:6000, saldo_destino_centavos:4500,
  });
});

test('não oferece a troca se quitado ou fora de Aguardando Pagamento', () => {
  const props = {atendimento,item,disabled:false,atualizar:jest.fn()};
  const {rerender} = render(<TrocarProcedimento {...props} item={{...item,valor_pago:100}}/>);
  expect(screen.queryByTitle('Trocar procedimento')).toBeNull();
  rerender(<TrocarProcedimento {...props} atendimento={{...atendimento,status:'em_execucao'}}/>);
  expect(screen.queryByTitle('Trocar procedimento')).toBeNull();
});
