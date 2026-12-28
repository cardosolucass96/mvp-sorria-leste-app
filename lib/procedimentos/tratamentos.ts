// Um roteiro clínico por compra. As chaves numéricas de etapas_valores continuam
// reservadas às alocações financeiras antigas. Nunca inferir sessões de itens históricos.
export type Tratamento = {
  tipo: 'entrega' | 'manutencao' | 'variavel';
  ate?: number;
  etapas: string[];
  numero: number;
  raiz?: number;
  legado?: boolean;
  montagemAnterior?: boolean;
  extras?: string[];
  limpezas?: number;
  clareamento?: number;
  realizados?: string[];
};
export const planosOrto: Record<string, number> = {
  'Manutenção Semestral': 6, 'Pacote Orto Semestral': 6, 'Pacote Orto Anual': 12,
};
const protese = ['Moldagem', 'Plano de cera e mordida', 'Prova dos dentes', 'Entrega'];
const movel = ['Moldagem', 'Registro da mordida', 'Prova dos dentes', 'Entrega'];
const protocolos: Record<string, string[]> = {
  'Prótese Total': protese,
  'PT (Dente Importado)': protese,
  'PT (Dente Importado + Gengiva Caracterizada)': protese,
  'Prótese PPR': ['Moldagem', 'Prova da estrutura PPR', 'Registro da mordida', 'Prova dos dentes', 'Entrega'],
  'Prótese Flex': movel,
  'Ponte Móvel': movel,
  'Ponte Móvel (Dente Importado)': movel,
  'Ponte Móvel (Dente Importado + Gengiva Caracterizada)': movel,
  'Coroa Metal': ['Moldagem', 'Prova e ajuste', 'Cimentação e entrega'],
  'Coroa Porcelana': ['Moldagem', 'Prova de coping ou da coroa', 'Cimentação e entrega'],
  'Bloco': ['Moldagem', 'Prova', 'Cimentação e entrega'],
  'Placa Bruxismo': ['Moldagem', 'Prova e ajuste', 'Entrega'],
  'Implante': ['Cirurgia', 'Acompanhamento da cicatrização', 'Moldagem', 'Prova', 'Entrega da coroa'],
  'OVERDENTURE': ['Moldagem', 'Registro da mordida', 'Provas', 'Instalação e entrega'],
  'Protocolo': ['Moldagem', 'Registro da mordida', 'Prova da barra', 'Prova dos dentes', 'Entrega'],
  'Clareamento Caseiro': ['Moldagem', 'Entrega das moldeiras e gel'],
  'Placa de conteção': ['Moldagem', 'Instalação e ajuste'],
};
const sessoesVariaveis = new Set([
  'Canal Incisivo','Canal Molar','Canal Pré-Molar','Retratamento Canal Incisivo',
  'Retratamento Canal Molar','Retratamento Canal Pré-Molar','Retratamento + Canal Incisivo/Canino',
  'Retratamento + Canal Molar','Retratamento + Canal Pré-Molar','Tratamento Periodontal','RASPAGEM SUB',
  'Cirurgia Implante Guiada','Implante + Exo + Enxerto',
]);
export const nomesComSessoes = [...Object.keys(protocolos), ...sessoesVariaveis, ...Object.keys(planosOrto)];
export function modeloTratamento(nome?: string): Tratamento | null {
  const chave = nome?.trim() ?? '';
  if (sessoesVariaveis.has(chave)) return {tipo:'variavel', numero:1, etapas:['Sessão 1']};
  if (Object.hasOwn(planosOrto, chave)) {
    return { tipo: 'manutencao', numero: 1, etapas: Array(planosOrto[chave]).fill('Manutenção'),
      ...(chave.startsWith('Pacote Orto') ? {limpezas: planosOrto[chave], clareamento: planosOrto[chave]===12 ? 1 : 0} : {}) };
  }
  return Object.hasOwn(protocolos, chave) ? { tipo: 'entrega', numero: 1, etapas: protocolos[chave] } : null;
}
export function rotulo(t: Tratamento) {
  if (t.tipo==='variavel') return t.etapas[t.numero-1];
  if (t.ate && t.ate>t.numero) return t.numero+'–'+t.ate+'/'+t.etapas.length+' · '+t.etapas.slice(t.numero-1,t.ate).join(' + ');
  return t.numero + '/' + t.etapas.length + ' · ' + t.etapas[t.numero - 1];
}
export function gravarTratamento(t: Tratamento | null) {
  return { etapa_label: t ? rotulo(t) : null, etapas_valores: t ? JSON.stringify({ tratamento: t }) : null };
}
export function lerTratamento(json?: string | null): Tratamento | null {
  if (!json?.startsWith('{"tratamento":')) return null;
  const t: Tratamento = JSON.parse(json).tratamento;
  if (!Array.isArray(t.etapas) || !Number.isInteger(t.numero) || t.numero < 1 || t.numero > t.etapas.length) {
    throw new Error('Roteiro de tratamento inválido');
  }
  return t;
}
export function progressoClinico(t: Tratamento, concluido: boolean) {
  const feitas = concluido ? (t.ate ?? t.numero) : t.numero-1;
  return t.etapas.map((nome, i) => ({
    nome: t.tipo === 'manutencao' && nome==='Manutenção' ? nome + ' ' + (i+1) : nome,
    status: i < feitas ? 'concluido' : 'pendente',
  }));
}
