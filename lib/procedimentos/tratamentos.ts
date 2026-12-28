// Um roteiro clínico por compra. As chaves numéricas de etapas_valores continuam
// reservadas às alocações financeiras antigas. Nunca inferir sessões de itens históricos.
export type Tratamento = {
  tipo: 'entrega' | 'manutencao' | 'variavel';
  ate?: number;
  etapas: string[];
  numero: number;
  raiz?: number;
  legado?: boolean;
  filaOrto?: boolean;
  montagemAnterior?: boolean;
  montagem?: string;
  prime?: boolean;
  extras?: string[];
  limpezas?: number;
  clareamento?: number;
  realizados?: string[];
  programadas?: Record<number,string>;
  historico?: {dia:string|null;executor_id:number|null;autor:number;registro:string}[];
};
export const planosOrto: Record<string, number> = {
  'PLANO ANUAL':12, 'PLANO ANUAL PRIME':12, 'PACOTE ANUAL PRIME':12, 'PLANO SEMESTRAL':6,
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
  const plano=Object.keys(planosOrto).find(k=>k.toUpperCase()===chave.toUpperCase());
  if (plano) {
    const total=planosOrto[plano];
    // A montagem é a sessão zero. A primeira manutenção continua disponível.
    return {tipo:'manutencao',numero:0,etapas:Array(total).fill('Manutenção'),
      prime:plano.endsWith('PRIME'),...(total===12 || plano.startsWith('Pacote Orto') ?
        {limpezas:total,clareamento:total===12?1:0}:{})};
  }
  return Object.hasOwn(protocolos, chave) ? { tipo: 'entrega', numero: 1, etapas: protocolos[chave] } : null;
}
export function rotulo(t: Tratamento) {
  if (t.tipo==='manutencao' && t.numero===0) return t.montagem || 'Montagem do aparelho';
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
  if (!Array.isArray(t.etapas) || !Number.isInteger(t.numero) || t.numero < (t.tipo==='manutencao' && !t.raiz ? 0 : 1) || t.numero > t.etapas.length) {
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

// A agenda e o prontuário usam a mesma lista. A previsão nunca comprova execução.
export function beneficiosDaSessao(t:Tratamento,numero=t.numero):string[] {
  if (t.tipo!=='manutencao' || !numero) return [];
  const ultima=numero===t.etapas.length;
  if (t.legado) return (t.extras??[]).filter(b=>b==='Profilaxia'||ultima);
  return [
    ...(t.limpezas ? ['Limpeza'] : []),
    ...(ultima && t.clareamento ? ['Clareamento'] : []),
    ...(ultima && t.etapas.length===12 && t.limpezas!==undefined ? ['Limpeza profunda'] : []),
    ...(ultima && t.prime ? ['Remoção','Contenção superior','Contenção inferior'] : []),
  ];
}

export function beneficiosAnuais(prime:boolean,usados?:string|null) {
  return ['Profilaxia','Clareamento','Limpeza profunda',
    ...(prime?['Remoção','Contenção superior','Contenção inferior']:[])
  ].filter(b=>b==='Profilaxia'||!usados?.includes('"'+b+'"'));
}
