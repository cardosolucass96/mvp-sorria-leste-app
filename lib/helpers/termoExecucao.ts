import { avulsoSql } from './avulsosTermo';
import { itemForaDaVisitaSql } from './itensOrcamento';
import { INICIO_TERMO_OBRIGATORIO, INICIO_TERMO_UTC } from './vigenciaTermo';
import { execute, queryOne } from '@/lib/db';
import { garantirTermosDigitaisSchema } from './garantirTermosDigitaisSchema';

export const avisoTermo = 'Selecione um termo assinado ou o anexo do termo deste atendimento antes de liberar a execução.';

export async function prepararVinculos() {
  const tabelas = await queryOne<{digitais:number; vinculos:number}>(`SELECT
    EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='termos_digitais') AS digitais,
    EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='termos_atendimento') AS vinculos`);
  if (!tabelas?.digitais) await garantirTermosDigitaisSchema();
  if (tabelas?.vinculos) return;
  await execute(`CREATE TABLE IF NOT EXISTS termos_atendimento (
    atendimento_id INTEGER PRIMARY KEY REFERENCES atendimentos(id) ON DELETE CASCADE,
    documento TEXT NOT NULL,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    vinculado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
}

// A mesma lista serve à seleção e à revalidação no instante da entrada na fila.
export const documentosSql = `
  SELECT 'digital:' || id AS chave, cliente_id, termo_titulo AS nome, created_at
  FROM termos_digitais WHERE status IN ('assinado','concluido') AND rejected_at IS NULL
  UNION ALL
  SELECT 'anexo:' || id, cliente_id, nome_arquivo, created_at
  FROM anexos_cliente WHERE tamanho > 0 AND trim(caminho) <> '' AND caminho NOT LIKE 'clientes/%/avaliacao-%'
    AND (tipo_arquivo LIKE 'image/%' OR tipo_arquivo IN
      ('application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'))`;

export const termoValidoSql = `EXISTS (
  SELECT 1 FROM termos_atendimento v JOIN (${documentosSql}) d ON d.chave = v.documento
  WHERE v.atendimento_id = atendimentos.id AND d.cliente_id = atendimentos.cliente_id
)`;

// Uma visita nova só herda a dispensa da montagem nos itens de manutenção
// vinculados à compra da mesma unidade e do mesmo paciente. Não cobre acréscimos.
const retornoAntigoSql = `(atendimentos.tipo='sessao' AND (SELECT MIN(CASE WHEN
    origem.id IS NOT NULL AND venda.cliente_id=atendimentos.cliente_id AND venda.unidade_id=atendimentos.unidade_id
    AND origem.procedimento_id=s.procedimento_id AND origem.valor_pago+0.001>=coalesce(origem.valor_final,origem.valor)
    AND s.valor=0 AND json_extract(s.etapas_valores,'$.tratamento.tipo')='manutencao'
    AND json_extract(s.etapas_valores,'$.tratamento.montagemAnterior')=1 THEN 1 ELSE 0 END)
  FROM itens_atendimento s
  LEFT JOIN itens_atendimento origem ON origem.id=CASE WHEN json_valid(s.etapas_valores)
    THEN json_extract(s.etapas_valores,'$.tratamento.raiz') END
  LEFT JOIN atendimentos venda ON venda.id=origem.atendimento_id
  WHERE s.atendimento_id=atendimentos.id)=1)`;

export async function termoOuDispensaSql() {
  const avulsos = `(SELECT MIN(CASE WHEN ${avulsoSql} THEN 1 ELSE 0 END)
    FROM itens_atendimento i LEFT JOIN procedimentos p ON p.id=i.procedimento_id
    WHERE i.atendimento_id=atendimentos.id AND NOT ${await itemForaDaVisitaSql()})=1`;
  return `(${avulsos} OR ${termoValidoSql} OR ${retornoAntigoSql} OR CASE
  WHEN length(atendimentos.created_at)=10 THEN
    date(atendimentos.created_at,'+0 days')=atendimentos.created_at AND atendimentos.created_at<'${INICIO_TERMO_OBRIGATORIO}'
  ELSE julianday(atendimentos.created_at)<julianday('${INICIO_TERMO_UTC}')
END)`;
}

export async function temTermoOuDispensa(atendimentoId: number) {
  await prepararVinculos();
  return !!(await queryOne<{id:number}>(`SELECT id FROM atendimentos WHERE id = ? AND ${await termoOuDispensaSql()}`,
    [atendimentoId]))?.id;
}
