const particulas = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);

// Somente nomes de pessoas. Preserva pontuação e algarismos dos cadastros antigos.
export function nomePessoa(nome: string): string;
export function nomePessoa(nome: string | null): string | null;
export function nomePessoa(nome: string | undefined): string | undefined;
export function nomePessoa(nome: string | null | undefined): string | null | undefined;
export function nomePessoa(nome: string | null | undefined) {
  if (typeof nome !== 'string') return nome;
  // Campos legados também podem conter texto livre. Não recodificar esses valores.
  if (/[^\p{L}\p{M}\p{N}\s.'’()-]/u.test(nome)) return nome.trim();
  const palavras = nome.normalize('NFC').trim().split(/\s+/u);
  return palavras.map((parte, indice) => {
    const minuscula = parte.toLocaleLowerCase('pt-BR');
    if (indice > 0 && particulas.has(minuscula)) return minuscula;
    if (/^(ii|iii|iv|vi|vii|viii|ix)$/u.test(minuscula)) return minuscula.toUpperCase();
    return minuscula.replace(/(^|[-'’(])(\p{L})/gu, (_, separador, letra) =>
      separador + letra.toLocaleUpperCase('pt-BR'));
  }).join(' ');
}
