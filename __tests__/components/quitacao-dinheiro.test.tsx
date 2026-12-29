import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import QuitacoesDinheiro from '@/components/domain/QuitacoesDinheiro';
import {getClinicDateKey} from '@/lib/time';

const mockFetch=jest.fn();
jest.mock('@/lib/hooks/useUnitFetch',()=>({useUnitFetch:()=>mockFetch}));

it('mostra atrasos e vencimentos na Agenda e no Followup, com acesso ao saldo',async()=>{
  mockFetch.mockResolvedValueOnce({ok:true,json:async()=>['2001-02-03',getClinicDateKey(),'2099-02-03'].map((dia,i)=>({
    dia,item_id:i+1,atendimento_id:4,cliente:'Cliente',procedimento:'Procedimento',saldo:70
  }))});
  render(<QuitacoesDinheiro/>);
  expect(await screen.findByText(/1 em atraso · 1 hoje · 3 no total/)).toBeVisible();
  expect(screen.getByText(/03.02.2001 · Em atraso/)).toBeVisible();
  expect(screen.getAllByRole('link')[0]).toHaveAttribute('href','/atendimentos/4/pagamento#quitacao-1');
  mockFetch.mockResolvedValueOnce({ok:true,json:async()=>[]});
  fireEvent.focus(window);
  await waitFor(()=>expect(screen.queryByText(/Quitações em dinheiro/)).toBeNull());
});
