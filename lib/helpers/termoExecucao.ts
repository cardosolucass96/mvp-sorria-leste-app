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
  FROM anexos_cliente WHERE tamanho > 0 AND trim(caminho) <> ''
    AND (tipo_arquivo LIKE 'image/%' OR tipo_arquivo IN
      ('application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'))`;

export const termoValidoSql = `EXISTS (
  SELECT 1 FROM termos_atendimento v JOIN (${documentosSql}) d ON d.chave = v.documento
  WHERE v.atendimento_id = atendimentos.id AND d.cliente_id = atendimentos.cliente_id
)`;

// Na entrada e no encerramento, conferir a visita inteira. Na evolução, somente
// os itens selecionados. Uma visita vazia ou sem datas confiáveis não dá dispensa.
export async function termoOuDispensaSql(porItem = false) {
  const historico = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='execucoes_anteriores'");
  const comHistorico = historico?.name === 'execucoes_anteriores';
  return `(${termoValidoSql} OR (SELECT MIN(CASE
    ${comHistorico ? `WHEN ea.item_id IS NOT NULL THEN CASE WHEN ea.valido=1
      AND date(ea.dia,'+0 days')=ea.dia AND ea.dia<'${INICIO_TERMO_OBRIGATORIO}' THEN 1 ELSE 0 END` : ''}
    WHEN atendimentos.status='em_execucao'
      AND julianday(atendimentos.liberado_em)<julianday('${INICIO_TERMO_UTC}')
      AND julianday(i.created_at)<julianday('${INICIO_TERMO_UTC}') THEN 1
    ELSE 0 END)
    FROM itens_atendimento i
    ${comHistorico ? 'LEFT JOIN execucoes_anteriores ea ON ea.item_id=i.id' : ''}
    WHERE i.atendimento_id=atendimentos.id AND ${porItem
      ? 'i.id IN (SELECT value FROM json_each(?))'
      : 'NOT '+await itemForaDaVisitaSql()})=1)`;
}

export async function temTermo(atendimentoId: number, ids?: number[]) {
  await prepararVinculos();
  return !!(await queryOne<{id:number}>(`SELECT id FROM atendimentos WHERE id = ? AND ${await termoOuDispensaSql(!!ids)}`,
    ids ? [atendimentoId, JSON.stringify(ids)] : [atendimentoId]))?.id;
}
