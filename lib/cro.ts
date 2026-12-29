const estados = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

export function exigeCro(roles: readonly string[]) {
  return roles.includes('executor') || roles.includes('avaliador');
}

export const avisoCro = 'Informe o CRO com a sigla do estado e o número, por exemplo CE 12345.';

export function normalizarCro(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const partes = /^(?:CRO[\s-]*)?([A-Z]{2})[\s-]*(\d+)$/.exec(valor.trim().toUpperCase());
  if (!partes || !estados.has(partes[1]) || !/[1-9]/.test(partes[2])) return null;
  return partes[1]+' '+partes[2];
}

export function termoComDentista(html:string) {
  return /{{\s*profissional_(?:nome|cro)\s*}}/i.test(html);
}

export type DentistaTermo = {id:number; nome:string; cro:string|null};
