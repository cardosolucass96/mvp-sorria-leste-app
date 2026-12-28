import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TermoExecucao from '@/components/domain/TermoExecucao';

const mockFetch = jest.fn();
jest.mock('@/lib/hooks/useUnitFetch', () => ({useUnitFetch: () => mockFetch}));
const resposta = (data:unknown) => ({ok:true,json:async()=>data});
const lista = (vinculado:number) => resposta({documentos:[{
  chave:'anexo:8',nome:'Consentimento',created_at:'2026-10-15T12:00:00Z',vinculado,
}]});

test('um documento na ficha só libera após escolha e confirmação do servidor', async () => {
  const alterar = jest.fn();
  mockFetch.mockResolvedValueOnce(lista(0)).mockResolvedValueOnce(resposta({ok:true})).mockResolvedValueOnce(lista(1));
  render(<TermoExecucao atendimentoId={45} clienteId={7} onChange={alterar}/>);
  await screen.findByText(/Consentimento/);
  fireEvent.change(screen.getByLabelText('Termo do atendimento'),{target:{value:'anexo:8'}});
  expect(alterar).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByText('Vincular termo'));
  await waitFor(()=>expect(alterar).toHaveBeenLastCalledWith(true));
  expect(mockFetch).toHaveBeenCalledWith('/api/atendimentos/45/termo',expect.objectContaining({
    method:'PUT',body:JSON.stringify({chave:'anexo:8'}),
  }));
});

test('envia o arquivo para a ficha e vincula ao atendimento em andamento', async () => {
  mockFetch.mockResolvedValueOnce(resposta({documentos:[]})).mockResolvedValueOnce(resposta({id:8}))
    .mockResolvedValueOnce(resposta({ok:true})).mockResolvedValueOnce(lista(1));
  render(<TermoExecucao atendimentoId={46} clienteId={9}/>);
  await screen.findByText('Obrigatório para executar');
  fireEvent.change(screen.getByLabelText('Enviar e vincular termo assinado'),{
    target:{files:[new File(['teste'],'termo.pdf',{type:'application/pdf'})]},
  });
  await screen.findByText('Termo vinculado');
  expect(mockFetch).toHaveBeenCalledWith('/api/clientes/9/anexos',expect.objectContaining({method:'POST'}));
  expect(mockFetch).toHaveBeenCalledWith('/api/atendimentos/46/termo',expect.objectContaining({method:'PUT'}));
});

test('ao voltar para a aba, mostra a assinatura confirmada sem liberar automaticamente', async () => {
  const alterar = jest.fn();
  mockFetch.mockResolvedValueOnce(resposta({documentos:[],pendentes:[{id:2,nome:'Termo',created_at:'2026-01-01T15:00:00Z'}]}))
    .mockResolvedValueOnce(resposta({documentos:[{chave:'digital:2',nome:'Termo',created_at:'2026-01-01T15:00:00Z',vinculado:0}]}));
  render(<TermoExecucao atendimentoId={48} clienteId={7} onChange={alterar}/>);
  await screen.findByText('Verificar na Autentique');
  fireEvent.focus(window);
  await screen.findByText(/Digital · Termo/);
  expect(alterar).toHaveBeenLastCalledWith(false);
  expect(screen.queryByText('Verificar na Autentique')).toBeNull();
});

test('atualiza a tela sem clique e consulta a origem se o termo continuar pendente', async()=>{
  const {act} = await import('@testing-library/react');
  jest.useFakeTimers();
  mockFetch.mockReset();
  const pendente = resposta({documentos:[],pendentes:[{id:2,nome:'Termo',created_at:'2026-01-01T15:00:00Z'}]});
  mockFetch.mockResolvedValueOnce(pendente).mockResolvedValueOnce(pendente)
    .mockResolvedValueOnce(resposta({status:'assinado'})).mockResolvedValueOnce(resposta({
      documentos:[{chave:'digital:2',nome:'Termo',created_at:'2026-01-01T15:00:00Z',vinculado:0}],
    }));
  try {
    await act(async()=>{render(<TermoExecucao atendimentoId={48} clienteId={7}/>);});
    await act(async()=>{await jest.advanceTimersByTimeAsync(4000);});
    expect(mockFetch).toHaveBeenCalledWith('/api/clientes/7/termos-digitais',expect.objectContaining({
      method:'POST',body:JSON.stringify({automatico:true}),
    }));
    expect(screen.getByText(/Digital · Termo/)).toBeTruthy();
    expect(screen.queryByText('Termo vinculado')).toBeNull();
  } finally { jest.useRealTimers(); }
});
