import { quitacaoSql } from '@/lib/helpers/quitacaoDinheiro';
import { vinculoClinico } from '@/lib/helpers/comissaoProntuario';
import { batch, query, queryOne } from '@/lib/db';
import { beneficiosDaSessao, gravarTratamento, lerTratamento, rotulo } from '@/lib/procedimentos/tratamentos';

type Lote = Parameters<typeof batch>[0];
type Item = { id: number; executor_id: number | null; etapas_valores?: string | null };
type Retorno = { agendamento_id: number; raiz: number; numero: number; roteiro: string; dentes: string | null;
  dente_unico: string | null; valido: number; cliente_id: number; unidade_id: number; procedimento_id: number };

// Todas as alterações do direito à sessão ficam no mesmo lote da evolução.
// O agendamento sozinho nunca comprova execução, mesmo depois do check-in.
async function instalado() {
  const row = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='tratamento_retornos'");
  return row?.name === 'tratamento_retornos';
}

export async function prepararRetornos() {
  if (await instalado()) return;
  await batch([
    {sql: `CREATE TABLE IF NOT EXISTS tratamento_execucoes (
      raiz INTEGER NOT NULL REFERENCES itens_atendimento(id),
      numero INTEGER NOT NULL, item_id INTEGER NOT NULL UNIQUE REFERENCES itens_atendimento(id),
      executor_id INTEGER NOT NULL REFERENCES usuarios(id), concluido_em TEXT NOT NULL,
      valido INTEGER NOT NULL CHECK(valido=1), PRIMARY KEY(raiz,numero))`},
    {sql: `CREATE TABLE IF NOT EXISTS tratamento_retornos (
      agendamento_id INTEGER PRIMARY KEY REFERENCES agendamentos(id), raiz INTEGER NOT NULL REFERENCES itens_atendimento(id),
      numero INTEGER NOT NULL, roteiro TEXT NOT NULL, item_id INTEGER UNIQUE REFERENCES itens_atendimento(id),
      ativo INTEGER NOT NULL DEFAULT 1, valido INTEGER NOT NULL DEFAULT 1 CHECK(valido=1))`},
    {sql: 'CREATE UNIQUE INDEX IF NOT EXISTS tratamento_retorno_unico ON tratamento_retornos(raiz,numero) WHERE ativo=1'},
    // Preservar a falta e transferir o mesmo direito quando a Agenda cria outro horário.
    {sql: `CREATE TRIGGER IF NOT EXISTS tratamento_reagendar AFTER INSERT ON agendamentos
      WHEN EXISTS (SELECT 1 FROM tratamento_retornos WHERE agendamento_id=NEW.reagendado_de_id)
      BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM tratamento_retornos r JOIN agendamentos a ON a.id=r.agendamento_id
          WHERE a.id=NEW.reagendado_de_id AND a.status IN ('faltou','cancelado') AND r.ativo=1 AND r.item_id IS NULL
          AND NEW.cliente_id=a.cliente_id AND NEW.unidade_id=a.unidade_id AND NEW.procedimento_id=a.procedimento_id
          AND NEW.tipo='procedimento' AND NEW.item_atendimento_origem_id IS NULL AND NEW.etapa_modelo_id IS NULL
        ) THEN RAISE(ABORT,'retorno indisponivel') END;
        UPDATE tratamento_retornos SET ativo=0 WHERE agendamento_id=NEW.reagendado_de_id;
        INSERT INTO tratamento_retornos(agendamento_id,raiz,numero,roteiro)
          SELECT NEW.id,raiz,numero,roteiro FROM tratamento_retornos WHERE agendamento_id=NEW.reagendado_de_id;
        UPDATE agendamentos SET valor=0,valor_pago=0,pago=1,
          atendimento_origem_id=(SELECT atendimento_origem_id FROM agendamentos WHERE id=NEW.reagendado_de_id)
          WHERE id=NEW.id;
      END`},
    {sql: `CREATE TRIGGER IF NOT EXISTS tratamento_reservar BEFORE UPDATE OF status ON agendamentos
      WHEN EXISTS(SELECT 1 FROM tratamento_retornos WHERE agendamento_id=OLD.id AND (ativo=0 OR OLD.status='realizado'))
      AND NEW.status<>OLD.status BEGIN SELECT RAISE(ABORT,'retorno indisponivel'); END`},
    {sql: `CREATE TRIGGER IF NOT EXISTS tratamento_cancelar AFTER UPDATE OF status ON agendamentos
      WHEN NEW.status='cancelado' AND OLD.status<>'cancelado'
      AND EXISTS(SELECT 1 FROM tratamento_retornos WHERE agendamento_id=NEW.id AND ativo=1 AND item_id IS NULL)
      BEGIN
        INSERT INTO agendamentos(cliente_id,unidade_id,atendimento_origem_id,procedimento_id,reagendado_de_id,observacoes,pago,valor,valor_pago)
          VALUES(NEW.cliente_id,NEW.unidade_id,NEW.atendimento_origem_id,NEW.procedimento_id,NEW.id,NEW.observacoes,1,0,0);
      END`},
  ]);
}

export async function retornos(ids: number[]) {
  if (!ids.length || !await instalado()) return new Map<number,Retorno>();
  const rows = await query<Retorno>(`SELECT r.agendamento_id,r.raiz,r.numero,r.roteiro,i.dentes,i.dente_unico,
      a.cliente_id,a.unidade_id,i.procedimento_id,
      (r.ativo=1 AND r.item_id IS NULL AND i.status='concluido'
        AND (i.valor_pago+0.001>=COALESCE(i.valor_final,i.valor) OR ${await quitacaoSql()})
        AND (json_extract(r.roteiro,'$.tratamento.programadas') IS NULL OR EXISTS(
          SELECT 1 FROM tratamento_execucoes e WHERE e.raiz=r.raiz AND e.numero=r.numero-1))) AS valido
      FROM tratamento_retornos r JOIN itens_atendimento i ON i.id=r.raiz
      JOIN atendimentos a ON a.id=i.atendimento_id
      WHERE r.agendamento_id IN (SELECT value FROM json_each(?))`, [JSON.stringify(ids)]);
  return new Map(rows.map(r=>[r.agendamento_id,r]));
}

export async function concluirTratamentos(itens: Item[], agora: string, beneficios: Record<string, string[]> = {}, avancos: Record<string, number> = {}): Promise<Lote> {
  const comandos: Lote = [];
  if (!itens.some(i => lerTratamento(i.etapas_valores))) return comandos;
  await prepararRetornos();
  for (const item of itens) {
    const t = lerTratamento(item.etapas_valores);
    if (!t) continue;
    const realizados = beneficios?.[item.id] ?? [];
    if (!Array.isArray(realizados) || new Set(realizados).size !== realizados.length ||
        realizados.some(b => !beneficiosDaSessao(t).includes(b))) {
      throw new Error('Benefício indisponível');
    }
    const ate = avancos?.[item.id] ?? t.numero;
    if (!Number.isSafeInteger(ate) || ate<t.numero || (t.tipo==='entrega' && t.programadas && ate!==t.numero) ||
      (t.tipo==='manutencao' && ate!==t.numero) ||
      (t.tipo==='entrega' && ate>t.etapas.length) ||
      (t.tipo==='variavel' && ate>t.numero+1)) throw new Error('Avanço inválido');
    if (t.tipo==='variavel' && ate>t.numero) t.etapas.push('Sessão '+ate);
    if (t.tipo==='entrega' && ate>t.numero) t.ate=ate;
    if (realizados.length || ate!==t.numero) {
      if (realizados.includes('Limpeza')) t.limpezas = (t.limpezas ?? 0)-1;
      if (realizados.includes('Clareamento')) t.clareamento = 0;
      comandos.push({sql:'UPDATE itens_atendimento SET etapas_valores=?, etapa_label=? WHERE id=?',
        params:[gravarTratamento({...t,realizados}).etapas_valores,rotulo(t),item.id]});
    }
    const raiz = t.raiz ?? item.id;
    const total = t.etapas.length;
    const n = t.ate ?? t.numero;
    comandos.push({
      sql: `INSERT INTO tratamento_execucoes(raiz,numero,item_id,executor_id,concluido_em,valido)
        VALUES(?,?,?,?,?,EXISTS(
          SELECT 1 FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
          JOIN itens_atendimento origem ON origem.id=? JOIN atendimentos venda ON venda.id=origem.atendimento_id
          JOIN prontuario_evolucao_itens e ON e.item_atendimento_id=i.id
          WHERE i.id=? AND i.executor_id=? AND i.status='concluido' AND a.status='em_execucao'
          AND a.unidade_id=venda.unidade_id AND a.cliente_id=venda.cliente_id AND origem.procedimento_id=i.procedimento_id
          AND (origem.valor_pago+0.001>=COALESCE(origem.valor_final,origem.valor) OR ${await quitacaoSql('origem')} OR (i.id=origem.id AND i.adicionado_em_execucao=1))
          AND ${t.legado
            ? 'EXISTS (SELECT 1 FROM orto_visitas WHERE item_id=i.id AND raiz=origem.id AND numero=?)'
            : '(i.id=origem.id OR EXISTS (SELECT 1 FROM tratamento_retornos WHERE item_id=i.id AND ativo=1 AND raiz=origem.id AND numero=?))'}
        ))`, params:[raiz,t.numero,item.id,item.executor_id,agora,raiz,item.id,item.executor_id,t.numero]
    });
    if (n>0 && (t.tipo==='manutencao' || n===total)) {
      // Diferenças acumuladas em centavos evitam sobras no rateio de uma compra.
      const divisor = t.tipo==='manutencao' ? total : 1;
      const parte = divisor===1 ? 1 : n;
      comandos.push({sql:`INSERT INTO comissoes(atendimento_id,item_atendimento_id,usuario_id,tipo,origem,percentual,valor_base,valor_comissao,created_at)
        SELECT atendimento_id,?,?,'execucao','execucao',taxa,
          ROUND(valor*? / ?,2)-ROUND(valor*? / ?,2),
          ROUND(valor*taxa*? / (100.0*?),2)-ROUND(valor*taxa*? / (100.0*?),2),registrado_em
        FROM (SELECT registro.created_at registrado_em,sessao.atendimento_id,p.comissao_execucao taxa,COALESCE(i.valor_final,i.valor)*1.0 valor
          FROM itens_atendimento i JOIN procedimentos p ON p.id=i.procedimento_id
          JOIN itens_atendimento sessao ON sessao.id=?
          ${vinculoClinico("sessao.id", "sessao.atendimento_id")} WHERE i.id=?)
        WHERE taxa>0 AND valor>0`,params:[item.id,item.executor_id,parte,divisor,parte-1,divisor,parte,divisor,parte-1,divisor,item.id,raiz]});
    }
    if (n===total || t.legado) continue;
    const [anterior,...restantes]=t.historico??[];
    const prox = {...t, historico:anterior?restantes:undefined, ate:undefined, numero:n+1, raiz};
    if(t.programadas?.[n+1]){
      comandos.push({sql:'UPDATE tratamento_retornos SET roteiro=? WHERE raiz=? AND numero=? AND ativo=1 AND item_id IS NULL',
        params:[gravarTratamento(prox).etapas_valores,raiz,n+1]});
      continue;
    }
    if(anterior){
      // A evolução da etapa anterior cria apenas a próxima pendência clínica na mesma visita.
      const roteiro=gravarTratamento(prox);
      comandos.push(
        {sql:`INSERT INTO agendamentos(cliente_id,unidade_id,atendimento_origem_id,atendimento_sessao_id,procedimento_id,observacoes,pago,valor,valor_pago,status)
          SELECT a.cliente_id,a.unidade_id,origem.atendimento_id,a.id,i.procedimento_id,?,1,0,0,'realizado'
          FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id JOIN itens_atendimento origem ON origem.id=? WHERE i.id=?`,
          params:[rotulo(prox)+' · Histórico do tratamento #'+raiz,raiz,item.id]},
        {sql:`INSERT INTO tratamento_retornos(agendamento_id,raiz,numero,roteiro) VALUES(last_insert_rowid(),?,?,?)`,
          params:[raiz,n+1,roteiro.etapas_valores]},
        {sql:`INSERT INTO itens_atendimento(atendimento_id,procedimento_id,executor_id,criado_por_id,valor,valor_final,valor_pago,dentes,dente_unico,status,etapa_label,etapas_valores,origem_agendamento_id)
          SELECT atendimento_id,procedimento_id,?,?,0,0,0,dentes,dente_unico,'pago',?,?,last_insert_rowid() FROM itens_atendimento WHERE id=?`,
          params:[anterior.executor_id,anterior.autor,roteiro.etapa_label,roteiro.etapas_valores,item.id]},
        {sql:`UPDATE tratamento_retornos SET item_id=last_insert_rowid() WHERE raiz=? AND numero=? AND ativo=1 AND item_id IS NULL`,params:[raiz,n+1]}
      );
      if(anterior.dia) comandos.push({sql:`INSERT INTO execucoes_anteriores(item_id,dia,executor_id,registrado_por,registrado_em,valido)
          VALUES(last_insert_rowid(),?,?,?,?,1)`,params:[anterior.dia,anterior.executor_id,anterior.autor,anterior.registro]}
      );
      continue;
    }
    comandos.push({sql:`INSERT INTO agendamentos(cliente_id,unidade_id,atendimento_origem_id,procedimento_id,observacoes,pago,valor,valor_pago,status)
      SELECT a.cliente_id,a.unidade_id,a.id,i.procedimento_id,?,1,0,0,'pendente'
      FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id WHERE i.id=?`,
      params:[rotulo(prox)+' · Incluído no tratamento #'+raiz,raiz]},
      {sql:`INSERT INTO tratamento_retornos(agendamento_id,raiz,numero,roteiro) VALUES(last_insert_rowid(),?,?,?)`,
        params:[raiz,n+1,gravarTratamento(prox).etapas_valores]});
  }
  return comandos;
}

// O dente de um retorno vem da compra. Não solicitar nova marcação na Agenda.
export async function identificarRetornos<T extends {id:number}>(itens:T[]) {
  const mapa = await retornos(itens.map(i=>i.id));
  return itens.map(i=>{
    const r=mapa.get(i.id);
    const t=lerTratamento(r?.roteiro);
    return t ? {...i, procedimento_por_dente:0, etapa_modelo_nome:rotulo(t)+' · Incluído'} : i;
  });
}
