import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TrocarProcedimento from '@/components/domain/TrocarProcedimento';

const mockFetch = jest.fn();
jest.mock('@/contexts/AuthContext', () => ({useAuth: () => ({ hasRole: () => true })}));
jest.mock('@/lib/hooks/useUnitFetch', () => ({useUnitFetch: () => mockFetch}));
jest.mock('@/components/ui', () => ({
  Button: ({children,disabled,onClick,title}: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button disabled={disabled} onClick={onClick} title={title}>{children}</button>, useToast: () => ({ toast: { success: jest.fn() } }),
}));
jest.mock('@/components/ui/SearchableSelect', () => function Select({onChange}: {onChange:(v:string)=>void}) {
  return <><button onClick={() => onChange('item-2')}>Escolher destino</button>
    <button onClick={()=>onChange('novo-3')}>Novo do catálogo</button></>;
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

test('não oferece a troca financeira se quitado nem em atendimento finalizado', () => {
  const props = {atendimento,item,disabled:false,atualizar:jest.fn()};
  const {rerender} = render(<TrocarProcedimento {...props} item={{...item,valor_pago:100}}/>);
  expect(screen.queryByTitle('Trocar procedimento')).toBeNull();
  rerender(<TrocarProcedimento {...props} atendimento={{...atendimento,status:'finalizado'}}/>);
  expect(screen.queryByTitle('Trocar procedimento')).toBeNull();
});

test('troca em execução exige justificativa e mostra a diferença a programar',async()=>{
  mockFetch.mockClear();
  mockFetch.mockResolvedValueOnce({ok:true,json:async()=>[{id:3,nome:'Novo',valor:120,por_dente:0}]})
    .mockResolvedValueOnce({ok:true,json:async()=>({aplicado:100,restante:20})});
  const atualizar=jest.fn();
  render(<TrocarProcedimento item={{...item,valor_pago:100,status:'executando'}}
    atendimento={{...atendimento,status:'em_execucao'}} disabled={false} atualizar={atualizar}/>);
  fireEvent.click(screen.getByTitle('Trocar procedimento'));
  fireEvent.click(await screen.findByText('Novo do catálogo'));
  expect(await screen.findByText(/programe a diferença/)).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  const campo=screen.getByLabelText(/Justificativa da troca/);
  fireEvent.change(campo,{target:{value:'  '}});
  expect((screen.getByText('Confirmar troca') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(campo,{target:{value:'Indicação revista'}});
  fireEvent.click(screen.getByText('Confirmar troca'));
  await waitFor(()=>expect(atualizar).toHaveBeenCalled());
  expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toMatchObject({clinica:true,justificativa:'Indicação revista',procedimento_id:3});
});
