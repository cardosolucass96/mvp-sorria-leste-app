import React from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import '@testing-library/jest-dom';
import AgendaOrto from '@/components/domain/AgendaOrto';

const mockFetch=jest.fn();
jest.mock('@/lib/hooks/useUnitFetch',()=>({useUnitFetch:()=>mockFetch}));

test('sete previsões a cada 30 dias, sem reserva e com uma única chegada',async()=>{
  mockFetch.mockResolvedValue({ok:true,json:async()=>[{
    raiz:1,cliente:'Paciente',plano:'Anual',atendimento_id:1,total:12,saldo:7,
    inicioPrevisao:'2026-12-28',dispensado:1,inicial:7
  }]});
  render(<AgendaOrto busca="" ocupado={false} chegar={jest.fn()}/>);
  fireEvent.click(await screen.findByText(/Previsões mensais \(7\)/));
  for(const dia of ['28/12/2026','27/01/2027','26/02/2027','28/03/2027','27/04/2027','27/05/2027','26/06/2027']){
    expect(screen.getByText(dia)).toBeVisible();
  }
  expect(screen.getAllByText('Chegou')).toHaveLength(1);
  fireEvent.click(screen.getByText('Chegou'));
  expect(await screen.findByText(/Termo dispensado/)).toBeVisible();
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
