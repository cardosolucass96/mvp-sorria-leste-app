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
  FROM anexos_cliente WHERE tamanho > 0 AND trim(caminho) <> ''
    AND (tipo_arquivo LIKE 'image/%' OR tipo_arquivo IN
      ('application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'))`;

export const termoValidoSql = `EXISTS (
  SELECT 1 FROM termos_atendimento v JOIN (${documentosSql}) d ON d.chave = v.documento
  WHERE v.atendimento_id = atendimentos.id AND d.cliente_id = atendimentos.cliente_id
)`;

// Só a abertura do atendimento define a dispensa. Datas sem hora são dias locais.
export const termoOuDispensaSql = `(${termoValidoSql} OR CASE
  WHEN length(atendimentos.created_at)=10 THEN
    date(atendimentos.created_at,'+0 days')=atendimentos.created_at AND atendimentos.created_at<'${INICIO_TERMO_OBRIGATORIO}'
  ELSE julianday(atendimentos.created_at)<julianday('${INICIO_TERMO_UTC}')
END)`;

export async function temTermoOuDispensa(atendimentoId: number) {
  await prepararVinculos();
  return !!(await queryOne<{id:number}>(`SELECT id FROM atendimentos WHERE id = ? AND ${termoOuDispensaSql}`,
    [atendimentoId]))?.id;
}
