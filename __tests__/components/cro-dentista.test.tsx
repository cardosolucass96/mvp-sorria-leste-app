import React from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import '@testing-library/jest-dom';
import {AuthProvider} from '@/contexts/AuthContext';

const original=global.fetch;
afterEach(()=>{localStorage.clear();global.fetch=original;});
test('bloqueia a ficha na sessão restaurada de um avaliador até completar o CRO',async()=>{
  localStorage.setItem('sorria-leste-user',JSON.stringify({id:2,nome:'Teste',role:'admin',roles:['admin','avaliador'],unidade_ids:[1]}));
  global.fetch=jest.fn(async (url:string,init?:RequestInit)=>({
    ok:true,status:200,json:async()=>url==='/api/unidades'?[]:{id:2,cro:init?.method==='PUT'?'CE 12345':null}
  })) as unknown as typeof fetch;
  render(<AuthProvider><p>Ficha do cliente</p></AuthProvider>);
  const campo=await screen.findByLabelText(/CRO \(estado/);
  expect(screen.queryByText('Ficha do cliente')).toBeNull();
  const botao=await screen.findByText('Salvar e continuar');
  fireEvent.change(campo,{target:{value:'ZZ 15'}});
  fireEvent.click(botao);
  expect(await screen.findByRole('alert')).toHaveTextContent('Informe o CRO');
  fireEvent.change(campo,{target:{value:'ce-12345'}});
  fireEvent.click(botao);
  expect(await screen.findByText('Ficha do cliente')).toBeVisible();
  expect(global.fetch).toHaveBeenCalledWith('/api/auth/cro',expect.objectContaining({
    method:'PUT',body:JSON.stringify({cro:'CE 12345',usuario_id:2})
  }));
});
