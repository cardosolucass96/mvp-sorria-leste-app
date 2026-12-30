import { nomePessoa } from '@/lib/utils/nomePessoa';

describe('Padronização de nomes de pessoas', () => {
  it.each([
    ['FULANO DE TAL', 'Fulano de Tal'],
    ['  mArIa  DAS dores E   joÃO DOS santos ', 'Maria das Dores e João dos Santos'],
    ['ANA-CLÁUDIA DA COSTA DO VALE', 'Ana-Cláudia da Costa do Vale'],
    ["joão d’ÁVILA o'neill iii", "João D’Ávila O'Neill III"],
    ['00 ÉRICA M. DE SÁ', '00 Érica M. de Sá'],
    ['de souza', 'De Souza'],
    ['<texto LIVRE>', '<texto LIVRE>'],
    ['   ', ''],
  ])('%s', (entrada, esperado) => {
    expect(nomePessoa(entrada)).toBe(esperado);
    expect(nomePessoa(esperado)).toBe(esperado);
  });

  it('preserva a ausência do nome', () => {
    expect(nomePessoa(null)).toBeNull();
    expect(nomePessoa(undefined)).toBeUndefined();
  });
});
