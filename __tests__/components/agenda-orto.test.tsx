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

import AgendaPlanoCliente from '@/components/domain/AgendaPlanoCliente';
import type { PlanoAgenda } from '@/components/domain/AgendaOrto';

const plano={
  raiz:5,cliente_id:11,cliente:'Paciente',plano:'Anual',atendimento_id:1,total:12,saldo:2,
  inicioPrevisao:'2026-12-28',dispensado:1,inicial:7,
  previsoes:[{dia:'2026-12-28',numero:11,beneficios:[]},{dia:'2027-01-27',numero:12,beneficios:[]}]
} as unknown as PlanoAgenda;

test.each([undefined,42])('recepção abre uma única manutenção pela ficha, agendamento %s',async agendamento=>{
  const atualizar=jest.fn();
  mockFetch.mockReset().mockResolvedValue({ok:true,status:201,json:async()=>({status:'em_execucao'})});
  render(<AgendaPlanoCliente planos={[{...plano,agendamento}]} atualizar={atualizar} erro={false}/>);
  fireEvent.click(screen.getByRole('button',{name:'Chegou'}));
  expect(mockFetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Enviar à fila de Ortodontia'));
  await screen.findByRole('button',{name:'Chegou'});
  expect(atualizar).toHaveBeenCalledTimes(1);
  expect(mockFetch).toHaveBeenCalledTimes(1);
  const [url,init]=mockFetch.mock.calls[0];
  expect(url).toBe(agendamento?'/api/agendamentos/42/chegou':'/api/ortodontia/planos');
  expect(JSON.parse(init.body)).toMatchObject(agendamento?{agendamento_ids:[42],plano_orto:5,cliente_id:11}:
    {acao:'manutencao',raiz:5,saldo:2});
});

test('ficha bloqueia chegada duplicada, falta e montagem pendente',()=>{
  render(<AgendaPlanoCliente planos={[{...plano,visita:20},{...plano,raiz:6,status:'faltou'},
    {...plano,raiz:7,montagem:1}]} atualizar={jest.fn()} erro={false}/>);
  expect(screen.queryByText('Chegou')).not.toBeInTheDocument();
  expect(screen.queryByText('Desfazer chegada')).not.toBeInTheDocument();
  expect(screen.getByText('Em atendimento · #20')).toHaveAttribute('href','/atendimentos/20');
});

test.each([0,5,12])('converte %i realizadas em saldo inicial',async feitas=>{
  mockFetch.mockReset().mockResolvedValue({ok:true});
  const atualizar=jest.fn();
  render(<AgendaPlanoCliente planos={[{...plano,inicial:null,saldo:null,previsoes:[]}]} atualizar={atualizar} erro={false}/>);
  fireEvent.click(screen.getByText('Conferir saldo'));
  const input=screen.getByLabelText('Manutenções já realizadas');
  fireEvent.change(input,{target:{value:'13'}});
  expect(screen.getByText('Confirmar saldo').closest('button')).toBeDisabled();
  fireEvent.change(input,{target:{value:String(feitas)}});
  expect(screen.getByText(feitas===12?'Plano concluído · 0 restantes':`${12-feitas} restantes · Próxima ${feitas+1}/12`)).toBeVisible();
  fireEvent.change(screen.getByLabelText(feitas?'Data da última manutenção':'Data da montagem'),{target:{value:'2025-01-01'}});
  fireEvent.click(screen.getByText('Confirmar saldo'));
  await screen.findByText('Conferir saldo');
  expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({acao:'saldo',raiz:5,saldo:12-feitas,referencia:'2025-01-01',montagem:feitas?'':'2025-01-01'});
});
