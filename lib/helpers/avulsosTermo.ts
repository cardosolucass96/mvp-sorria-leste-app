// Lista explícita para não dispensar planos, pacotes ou procedimentos combinados.
const avulsos = [
  'remocao de aparelho','remocao de aparelho avulsa','remocao de aparelho ortodontico',
  'limpeza','limpeza completa','limpeza supra','limpeza sub','limpeza profunda','limpeza simples',
  'limpeza dental','limpeza avulsa','profilaxia','profilaxia dental','limpeza (profilaxia)',
  'manutencao','manutencao 1','manutencao 2','manutencao basica','manutencao avulsa',
  'manutencao mensal','manutencao simples','manutencao orto','manutencao ortodontica',
  'manutencao ortodontica avulsa','manutencao de aparelho','manutencao aparelho',
  'manutencao aparelho estetico','manutencao autoligado','manutencao aparelho autoligado',
  'manutencao aparelho simples','manutencao aparelho completa','manutencao de contencao',
  'manutencao de implante','manutencao de aparelho simples','manutencao ortodontica basica',
  'manutencao basica de aparelho','manutencao ortodontica mensal',
];

export function avulsoSemTermo(nome: string, roteiro?: string|null) {
  if (!avulsos.includes((nome || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''))) return false;
  if (!roteiro) return true;
  try {
    const t=JSON.parse(roteiro)?.tratamento;
    return t?.tipo!=='manutencao' && !t?.raiz;
  } catch { return false; }
}

export function somenteAvulsos(itens: {procedimento_nome:string; etapas_valores?:string|null}[]) {
  return itens.length>0 && itens.every(i=>avulsoSemTermo(i.procedimento_nome,i.etapas_valores));
}

// SQLite lower() cobre somente ASCII.
const nomeSql = [...'ÇÃÁÉÓÍçãáéóí'].reduce((expr,c)=>
  "replace("+expr+",'"+c+"','"+c.normalize('NFD')[0].toLowerCase()+"')","lower(trim(p.nome))");
export const avulsoSql = `(${nomeSql} IN ('${avulsos.join("','")}')
  AND CASE WHEN coalesce(i.etapas_valores,'')='' THEN 1 WHEN json_valid(i.etapas_valores)
    THEN json_extract(i.etapas_valores,'$.tratamento.tipo') IS NOT 'manutencao'
      AND json_extract(i.etapas_valores,'$.tratamento.raiz') IS NULL ELSE 0 END)`;
