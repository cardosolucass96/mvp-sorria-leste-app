import { getClinicDayUtcRange, parseStoredUtcInstant } from '@/lib/time';

// Marco fixo da implantação. A dispensa não avança a cada dia.
export const INICIO_TERMO_OBRIGATORIO = '2026-12-28';
export const INICIO_TERMO_UTC = getClinicDayUtcRange(INICIO_TERMO_OBRIGATORIO).start;

export function antesDaObrigatoriedade(valor?: string | null) {
  if (!valor) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    const data = new Date(valor+'T00:00:00Z');
    return Number.isFinite(data.getTime()) && data.toISOString().slice(0,10) === valor && valor < INICIO_TERMO_OBRIGATORIO;
  }
  const instante = parseStoredUtcInstant(valor);
  return !!instante && instante.getTime() < Date.parse(INICIO_TERMO_UTC);
}
