import { quitacaoSql } from '@/lib/helpers/quitacaoDinheiro';
import { temTabelaBonus } from '@/lib/helpers/bonusAvaliador';
import { NextResponse } from 'next/server';
import { withUnitRole } from '@/lib/auth/middleware';
import { batch,query,queryOne } from '@/lib/db';
import { documentosSql,prepararVinculos,termoOuDispensaSql,temTermoOuDispensa } from '@/lib/helpers/termoExecucao';
import { itemForaDaVisitaSql } from '@/lib/helpers/itensOrcamento';
import { nomesPlanos } from '@/lib/helpers/planosAntigos';
import { prepararRetornos } from '@/lib/helpers/retornosTratamento';
import { garantirProntuarioEvolucoesSchema } from '@/lib/helpers/garantirProntuarioEvolucoesSchema';
import { validarDentesProcedimento } from '@/lib/helpers/dentesProcedimento';
import { resolverCategoriaAtendimentoAgenda } from '@/lib/helpers/categoriaAtendimentoAgenda';

const erro=(error:string,status=409)=>NextResponse.json({error},{status});
const resposta=(dados:unknown,status=200)=>NextResponse.json(dados,{status,headers:{'Cache-Control':'private, no-store'}});
const papeis=['admin','atendente'] as const;
const valido=(id:unknown):id is number=>typeof id==='number' && Number.isSafeInteger(id) && id>0;
const ativo="g.status IN ('pendente','agendado')";
const agendado=`EXISTS(SELECT 1 FROM agendamentos g WHERE g.item_atendimento_origem_id=i.id AND ${ativo})`;
const pago='coalesce(i.valor_final,i.valor)>0 AND i.valor_pago+0.001>=coalesce(i.valor_final,i.valor)';
const args=(cliente:number,unidade:number)=>[cliente,unidade,JSON.stringify(Object.keys(nomesPlanos))];
type Item={id:number;origem:number;procedimento_id:number;nome:string;por_dente:number;tem_face:number;dente:string|null;data:string|null};
async function disponiveis(){
  const liberacoes=await queryOne("SELECT name FROM sqlite_master WHERE name='financeiro_liberacoes'");
  const bonus=await temTabelaBonus()?`(i.status='pago' AND coalesce(i.valor_final,i.valor)=0 AND EXISTS(
    SELECT 1 FROM bonus_procedimentos b WHERE b.item_id=i.id AND b.atendimento_id=a.id AND b.removido_em IS NULL))`:'0';
  return `SELECT i.id,${bonus} cortesia,a.id origem,i.procedimento_id,p.nome,i.etapa_label etapa,i.dente_unico dente,
    CASE WHEN i.dente_unico IS NULL AND (i.dentes IS NULL OR i.dentes IN ('','[]')) THEN p.por_dente ELSE 0 END por_dente,p.tem_face,
    (SELECT min(g.data_agendada) FROM agendamentos g WHERE g.item_atendimento_origem_id=i.id AND ${ativo}) data
    FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id JOIN procedimentos p ON p.id=i.procedimento_id
    WHERE a.cliente_id=? AND a.unidade_id=? AND a.status IN ('aguardando_pagamento','finalizado','avaliacao','triagem')
      AND (a.status<>'finalizado' OR a.motivo_saida='continuacao' OR ${agendado} OR i.status='pago')
      AND (replace(replace(upper(trim(p.nome)),'ç','Ç'),'ã','Ã') NOT IN (SELECT value FROM json_each(?)) OR i.etapas_valores LIKE '{"tratamento":%')
      AND i.status IN ('pago','pendente') AND i.concluido_at IS NULL AND ((${pago}) OR ${bonus})
      AND NOT ${await itemForaDaVisitaSql()}
      AND NOT EXISTS(SELECT 1 FROM prontuario_evolucao_itens WHERE item_atendimento_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM prontuarios WHERE item_atendimento_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM agendamentos g WHERE g.item_atendimento_origem_id=i.id AND ${ativo}
        AND (g.cliente_id<>a.cliente_id OR g.unidade_id<>a.unidade_id OR g.procedimento_id<>i.procedimento_id OR g.etapa_modelo_id IS NOT NULL))
      AND NOT EXISTS(SELECT 1 FROM pagamentos_alocacoes pa JOIN pagamentos pg ON pg.id=pa.pagamento_id
        WHERE pa.item_atendimento_id=i.id GROUP BY pa.item_atendimento_id HAVING
        sum(CASE WHEN pg.cancelado=0 ${liberacoes?'AND NOT EXISTS(SELECT 1 FROM financeiro_liberacoes l WHERE l.alocacao_id=pa.id)':''}
          THEN pa.valor_alocado ELSE 0 END)+0.001<coalesce(i.valor_final,i.valor)
        AND max(CASE WHEN pg.cancelado=1 ${liberacoes?'OR EXISTS(SELECT 1 FROM financeiro_liberacoes l WHERE l.alocacao_id=pa.id)':''} THEN 1 ELSE 0 END)=1)`;
}

export const GET=withUnitRole([...papeis],async(req,ctx)=>{
  const cliente=Number(req.nextUrl.searchParams.get('cliente_id'));
  if(!valido(cliente)) return erro('Cliente inválido.',400);
  await garantirProntuarioEvolucoesSchema();
  await prepararRetornos();
  const itens=await query<Item>(await disponiveis()+' ORDER BY a.id DESC,i.id',args(cliente,ctx.unidadeId));
  // Sessões incluídas e agendamentos antigos cujo valor foi transferido para a agenda.
  const sessoes=await query(`SELECT g.id,g.atendimento_origem_id origem,p.nome,g.data_agendada data,1 avulso,
    coalesce(e.nome,g.observacoes) etapa,CASE WHEN r.raiz IS NULL THEN p.por_dente ELSE 0 END por_dente,p.tem_face
    FROM agendamentos g JOIN procedimentos p ON p.id=g.procedimento_id
    LEFT JOIN procedimento_etapas_modelo e ON e.id=g.etapa_modelo_id
    LEFT JOIN tratamento_retornos r ON r.agendamento_id=g.id LEFT JOIN itens_atendimento i ON i.id=r.raiz
    JOIN atendimentos a ON a.id=g.atendimento_origem_id
    WHERE g.cliente_id=? AND g.unidade_id=? AND a.unidade_id=g.unidade_id AND a.cliente_id=g.cliente_id
      AND g.tipo='procedimento' AND ${ativo} AND g.item_atendimento_origem_id IS NULL
      AND ((r.raiz IS NULL AND g.valor>0 AND (g.valor_pago>=g.valor OR (g.pago=1 AND coalesce(g.valor_pago,0)=0)))
        OR (r.ativo=1 AND r.item_id IS NULL AND i.status='concluido' AND ((${pago}) OR ${await quitacaoSql()})
        AND (json_extract(r.roteiro,'$.tratamento.programadas') IS NULL OR EXISTS(SELECT 1 FROM tratamento_execucoes te WHERE te.raiz=r.raiz AND te.numero=r.numero-1))
        AND json_extract(r.roteiro,'$.tratamento.tipo')<>'manutencao'))`,[cliente,ctx.unidadeId]);
  return resposta([...itens,...sessoes]);
});

export const POST=withUnitRole([...papeis],async(req,ctx)=>{
  const {cliente_id:cliente,origem,itens,termo,dentes}=await req.json();
  if(!valido(cliente)||!valido(origem)||!Array.isArray(itens)||!itens.length||!itens.every(valido)||
    new Set(itens).size!==itens.length) return erro('Seleção inválida.',400);
  await garantirProntuarioEvolucoesSchema();
  await prepararVinculos();
  const ids=JSON.stringify(itens);
  const filtro=await disponiveis()+' AND a.id=? AND i.id IN (SELECT value FROM json_each(?))';
  const params=[...args(cliente,ctx.unidadeId),origem,ids];
  const linhas=await query<Item>(filtro,params);
  if(linhas.length!==itens.length) return erro('Confira a quitação, o paciente e os procedimentos disponíveis.');
  const categoria=await resolverCategoriaAtendimentoAgenda(linhas.map(i=>i.procedimento_id));
  if(!categoria) return erro('Confira a fila dos procedimentos.');
  const aberto=`SELECT id FROM atendimentos WHERE unidade_id=? AND cliente_id=? AND id<>? AND status NOT IN ('finalizado','encerrado')`;
  const outros=[ctx.unidadeId,cliente,origem];
  const conflito=await queryOne<{id:number}>(aberto,outros);
  if(conflito) return resposta({error:'Já existe outro atendimento aberto.',atendimento_existente_id:conflito.id},409);
  const lote:Parameters<typeof batch>[0]=[];
  for(const i of linhas){
    if(!i.por_dente) continue;
    const d=validarDentesProcedimento(dentes?.[i.id],{exigirFaces:!!i.tem_face});
    if(!d.ok || d.dentes.length!==1) return erro('Informe um dente válido para '+i.nome+'.',400);
    lote.push({sql:'UPDATE itens_atendimento SET dentes=?,dente_unico=? WHERE id=? AND atendimento_id=?',
      params:[JSON.stringify(d.dentes),d.dentes[0].dente,i.id,origem]});
  }
  if(!await temTermoOuDispensa(origem)){
    const documentos=await query<{chave:string}>(`SELECT chave,nome,created_at FROM (${documentosSql}) WHERE cliente_id=? ORDER BY created_at DESC`,[cliente]);
    if(!documentos.some(d=>d.chave===termo)) return resposta({error:'Vincule o termo assinado.',documentos},428);
    lote.push({sql:`INSERT INTO termos_atendimento(atendimento_id,documento,usuario_id)
      SELECT ?,chave,? FROM (${documentosSql}) WHERE cliente_id=? AND chave=?
      ON CONFLICT(atendimento_id) DO UPDATE SET documento=excluded.documento,usuario_id=excluded.usuario_id,vinculado_em=CURRENT_TIMESTAMP`,
      params:[origem,ctx.user.sub,cliente,termo]});
  }
  // A mesma compra conserva seus itens, pagamentos e histórico. Só as linhas
  // escolhidas saem da agenda. As demais quitadas ficam disponíveis sem data.
  lote.push(
    {sql:`CREATE TABLE IF NOT EXISTS retornos_recepcao(id INTEGER PRIMARY KEY,atendimento_id INTEGER NOT NULL,
      usuario_id INTEGER NOT NULL,itens TEXT NOT NULL,criado_em TEXT DEFAULT CURRENT_TIMESTAMP,valido INTEGER NOT NULL CHECK(valido=1))`},
    {sql:`INSERT INTO retornos_recepcao(atendimento_id,usuario_id,itens,valido) VALUES(?,?,?,
      (SELECT count(*) FROM (${filtro}))=? AND NOT EXISTS(${aberto}) AND EXISTS(
        SELECT 1 FROM atendimentos WHERE id=? AND ${await termoOuDispensaSql()}))`,
      params:[origem,ctx.user.sub,ids,...params,itens.length,...outros,origem]},
    {sql:`UPDATE agendamentos SET status='realizado',atendimento_sessao_id=? WHERE unidade_id=? AND cliente_id=?
      AND status IN ('pendente','agendado') AND item_atendimento_origem_id IN (SELECT value FROM json_each(?))`,
      params:[origem,ctx.unidadeId,cliente,ids]},
    {sql:`DELETE FROM itens_atendimento_destinos WHERE atendimento_id=? AND item_atendimento_id IN (SELECT value FROM json_each(?))`,params:[origem,ids]},
    {sql:`UPDATE itens_atendimento SET status='pago' WHERE atendimento_id=? AND id IN (SELECT value FROM json_each(?))`,params:[origem,ids]},
    {sql:`INSERT INTO agendamentos(cliente_id,unidade_id,atendimento_origem_id,item_atendimento_origem_id,procedimento_id,executor_id,valor,valor_pago,pago,status)
      SELECT ?,?,i.atendimento_id,i.id,i.procedimento_id,i.executor_id,coalesce(i.valor_final,i.valor),i.valor_pago,1,'pendente'
      FROM itens_atendimento i WHERE i.atendimento_id=? AND i.id NOT IN (SELECT value FROM json_each(?))
        AND i.status IN ('pago','pendente') AND ${pago} AND NOT ${agendado} AND NOT ${await itemForaDaVisitaSql()}`,
      params:[cliente,ctx.unidadeId,origem,ids]},
    {sql:`UPDATE atendimentos SET status='em_execucao',categoria_id=?,liberado_por_id=?,liberado_em=CURRENT_TIMESTAMP,
       finalizado_at=NULL,motivo_saida=NULL WHERE id=? AND unidade_id=? AND cliente_id=?`,params:[categoria,ctx.user.sub,origem,ctx.unidadeId,cliente]}
  );
  try{await batch(lote);return resposta({id:origem,status:'em_execucao'},201);}
  catch{return erro('Não foi possível liberar. Atualize a ficha e confira o pagamento e o termo.');}
});
