import type { FormaPagamentoComTaxa } from '@/lib/types';

// Forma fixa, sem recebimento. O lançamento fica em bonus_procedimentos.
export const CORTESIA = {
  id: -1, grupo: 'Cortesia', subgrupo: '', metodo_base: 'cortesia',
  ativo: 1, taxa_percentual: 0, taxa_fixa: 0,
} as const;

export type FormaDisponivel = FormaPagamentoComTaxa | (typeof CORTESIA & { unidade_id: number });

export function nomeCortesia(nome: string) {
  return nome.trim().toLowerCase() === CORTESIA.metodo_base;
}
