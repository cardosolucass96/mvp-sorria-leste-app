import { batch, query, queryOne } from '@/lib/db';
import { documentosSql } from './termoExecucao';
import { INICIO_TERMO_OBRIGATORIO } from './vigenciaTermo';
import { itemDesistidoSql } from './itensOrcamento';

export const nomesPlanos = {
  'PLANO ANUAL': 12,
  'PLANO ANUAL PRIME': 12,
  'PACOTE ANUAL PRIME': 12,
  'PLANO SEMESTRAL': 6,
  'PACOTE ORTO ANUAL': 12,
  'PACOTE ORTO SEMESTRAL': 6,
  'MANUTENÇÃO SEMESTRAL': 6,
};

export type PlanoAntigo = {
  procedimento_id:number; raiz:number; cliente_id:number; cliente:string; plano:string; total:number;
  valor:number; abertura:string; atendimento_id:number; situacao:string;
};

// O preço contratado pode ser diferente do preço atual de tabela.
// Um lançamento de retorno a zero nunca pode valer como uma segunda compra.
export async function comprasSql() {
  const liberacoes = await queryOne("SELECT name FROM sqlite_master WHERE type='table' AND name='financeiro_liberacoes'");
  return `SELECT i.id raiz,i.procedimento_id, a.cliente_id, c.nome cliente, p.nome plano, m.value total,
      COALESCE(i.valor_final,i.valor) valor, a.created_at abertura, a.id atendimento_id, a.status situacao
    FROM procedimentos p JOIN json_each(?) m ON m.key=replace(replace(upper(trim(p.nome)),'ç','Ç'),'ã','Ã')
    JOIN itens_atendimento i ON i.procedimento_id=p.id
    JOIN atendimentos a ON a.id=i.atendimento_id JOIN clientes c ON c.id=a.cliente_id
    WHERE a.unidade_id=? AND COALESCE(i.valor_final,i.valor)>0
      AND round(i.valor_pago*100)>=round(COALESCE(i.valor_final,i.valor)*100)
      AND NOT ${await itemDesistidoSql()}
      AND COALESCE(i.etapas_valores,'') NOT LIKE '{"tratamento":%'
      AND i.id NOT IN (SELECT pa.item_atendimento_id FROM pagamentos_alocacoes pa JOIN pagamentos pg ON pg.id=pa.pagamento_id
        WHERE pa.item_atendimento_id IS NOT NULL AND (pg.cancelado=1
          ${liberacoes ? 'OR EXISTS (SELECT 1 FROM financeiro_liberacoes l WHERE l.alocacao_id=pa.id)' : ''})
        GROUP BY pa.item_atendimento_id
        HAVING COALESCE((SELECT SUM(px.valor_alocado) FROM pagamentos_alocacoes px
          JOIN pagamentos pv ON pv.id=px.pagamento_id WHERE px.item_atendimento_id=pa.item_atendimento_id
          AND coalesce(pv.cancelado,0)=0 ${liberacoes ? 'AND NOT EXISTS(SELECT 1 FROM financeiro_liberacoes l WHERE l.alocacao_id=px.id)' : ''}),0)
          < (SELECT coalesce(v.valor_final,v.valor) FROM itens_atendimento v WHERE v.id=pa.item_atendimento_id))
      `;
}

export async function listarCompras(unidade:number) {
  return query<PlanoAntigo>(`${await comprasSql()} ORDER BY c.nome COLLATE NOCASE,a.id,i.id`,
    [JSON.stringify(nomesPlanos),unidade]);
}

export type ControlePlano = PlanoAntigo & {
  inicioPrevisao:string; dispensado:number; documento:string|null; inicial:number|null; saldo:number|null; referencia:string|null; proxima:string|null;
  visita:number|null; aberto:number|null; usados:string|null;
};

export async function prepararPlanos() {
  if (await queryOne("SELECT name FROM sqlite_master WHERE type='table' AND name='orto_montagens'")) return;
  await batch([
    {sql:`CREATE TABLE IF NOT EXISTS orto_saldos (
      raiz INTEGER PRIMARY KEY REFERENCES itens_atendimento(id),
      inicial INTEGER NOT NULL CHECK(inicial BETWEEN 0 AND 12),
      referencia TEXT NOT NULL, usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, valido INTEGER NOT NULL CHECK(valido=1))`},
    {sql:`CREATE TABLE IF NOT EXISTS orto_montagens (
      raiz INTEGER PRIMARY KEY REFERENCES orto_saldos(raiz), dia TEXT NOT NULL)`},
    {sql:`CREATE TABLE IF NOT EXISTS orto_visitas (
      raiz INTEGER NOT NULL REFERENCES orto_saldos(raiz),
      numero INTEGER NOT NULL CHECK(numero BETWEEN 1 AND 12),
      item_id INTEGER UNIQUE NOT NULL REFERENCES itens_atendimento(id),
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, valido INTEGER NOT NULL CHECK(valido=1),
      PRIMARY KEY (raiz,numero))`}
  ]);
}

// Não estimar consumo pelo tempo decorrido. Apenas a conclusão clínica baixa o saldo.
export async function controleSql() {
  return `WITH compras AS (${await comprasSql()}),
    uso AS (SELECT v.raiz, count(e.item_id) feitas,
      max(CASE WHEN e.item_id IS NULL THEN s.atendimento_id END) visita,
      group_concat(CASE WHEN e.item_id IS NOT NULL THEN json_extract(s.etapas_valores,'$.tratamento.realizados') END) usados,
      max(date(e.concluido_em,'-3 hours')) ultima
      FROM orto_visitas v JOIN itens_atendimento s ON s.id=v.item_id
      LEFT JOIN tratamento_execucoes e ON e.item_id=v.item_id AND e.raiz=v.raiz AND e.numero=v.numero
      GROUP BY v.raiz),
    abertos AS (SELECT cliente_id, 1 aberto FROM atendimentos
      WHERE status NOT IN ('encerrado','finalizado') GROUP BY cliente_id)
    SELECT c.*, coalesce(coalesce(m.dia,b.referencia)<'${INICIO_TERMO_OBRIGATORIO}',0) dispensado,
      (SELECT v.documento FROM termos_atendimento v JOIN (${documentosSql}) d ON d.chave=v.documento
        WHERE d.cliente_id=c.cliente_id AND (v.atendimento_id=c.atendimento_id OR EXISTS (
          SELECT 1 FROM orto_visitas ov JOIN itens_atendimento it ON it.id=ov.item_id
          WHERE ov.raiz=c.raiz AND it.atendimento_id=v.atendimento_id))
        ORDER BY v.vinculado_em,v.atendimento_id LIMIT 1) documento,
      b.inicial, b.inicial-coalesce(u.feitas,0) saldo,
      coalesce(u.ultima,b.referencia) referencia,
      CASE WHEN b.inicial>coalesce(u.feitas,0) THEN date(coalesce(u.ultima,b.referencia),'+30 days') END proxima,
      CASE WHEN u.ultima IS NULL THEN max(date(b.criado_em,'-3 hours'),date(b.referencia,'+30 days'))
        ELSE date(u.ultima,'+30 days') END inicioPrevisao,
      u.visita, a.aberto,u.usados
    FROM compras c LEFT JOIN orto_saldos b ON b.raiz=c.raiz LEFT JOIN orto_montagens m ON m.raiz=c.raiz LEFT JOIN uso u ON u.raiz=c.raiz
      LEFT JOIN abertos a ON a.cliente_id=c.cliente_id`;
}

export function parametros(unidade:number) {
  return [JSON.stringify(nomesPlanos),unidade];
}

// Para retornos legados, a venda preserva o procedimento original e a visita
// usa a categoria de Ortodontia. Os demais itens seguem a regra do catálogo.
export const categoriaDaSessaoSql = `CASE WHEN CASE WHEN json_valid(i.etapas_valores)
  THEN (json_extract(i.etapas_valores,'$.tratamento.legado')=1 OR json_extract(i.etapas_valores,'$.tratamento.filaOrto')=1) END=1
  THEN a.categoria_id ELSE COALESCE(p.categoria_id, a.categoria_id) END`;
