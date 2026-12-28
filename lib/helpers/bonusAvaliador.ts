import { NextResponse } from 'next/server';
import { batch, query, queryOne } from '@/lib/db';
import { nowUtcIso } from '@/lib/time';
import { itemForaDaVisitaSql } from './itensOrcamento';
import { garantirProntuarioEvolucoesSchema } from './garantirProntuarioEvolucoesSchema';
import { lerTratamento } from '@/lib/procedimentos/tratamentos';

type Item = {
  id:number; atendimento_id:number; procedimento_id:number; status:string;
  valor:number; valor_final:number|null; valor_pago:number; etapas_valores:string|null;
};
const erro=(error:string,status=409)=>NextResponse.json({error},{status});
export async function temTabelaBonus(){
  return (await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='bonus_procedimentos'"))?.name==='bonus_procedimentos';
}

export async function bonusDoAtendimento(id:number){
  if(!await temTabelaBonus()) return [];
  return query<{item_id:number;avaliador_id:number;nome:string;valor:number}>(`
    SELECT b.item_id,b.avaliador_id,u.nome,b.valor,'Cortesia' AS forma_pagamento,'cortesia' AS metodo_base FROM bonus_procedimentos b
    JOIN usuarios u ON u.id=b.avaliador_id WHERE b.atendimento_id=? AND b.removido_em IS NULL`,[id]);
}

// A cortesia cobre o item na fila, mas não cria recebimento, alocação ou comissão.
export async function alterarBonus(item:Item,avaliador:unknown,unidade:number,autor:number){
  const remover=avaliador===null;
  const preco=item.valor_final??item.valor;
  if(!remover && (typeof avaliador!=='number'||!Number.isSafeInteger(avaliador)||avaliador<=0))
    return erro('Selecione o avaliador que concedeu o bônus.',400);
  if(item.valor_pago!==0 || (!remover && preco<=0) || (remover && preco!==0) ||
     !['pendente','pago'].includes(item.status) || lerTratamento(item.etapas_valores)?.raiz)
    return erro('A cortesia exige um procedimento sem pagamentos ou execução.');
  const ativo=`SELECT 1 FROM usuarios u JOIN usuario_unidades uu ON uu.usuario_id=u.id
    WHERE u.id=? AND uu.unidade_id=? AND u.ativo=1 AND (u.role='avaliador' OR
      EXISTS(SELECT 1 FROM usuario_roles r WHERE r.usuario_id=u.id AND r.role='avaliador'))`;
  if(!remover && !await queryOne(ativo,[avaliador,unidade])) return erro('Selecione um avaliador ativo desta unidade.',400);
  await garantirProntuarioEvolucoesSchema();
  const disponivel=`SELECT 1 FROM itens_atendimento i JOIN atendimentos a ON a.id=i.atendimento_id
    WHERE i.id=? AND a.id=? AND a.unidade_id=? AND a.status='aguardando_pagamento'
      AND i.procedimento_id=? AND i.status=? AND i.valor_pago=0 AND COALESCE(i.valor_final,i.valor)=?
      AND i.concluido_at IS NULL AND NOT ${await itemForaDaVisitaSql()}
      AND NOT EXISTS(SELECT 1 FROM agendamentos g WHERE g.item_atendimento_origem_id=i.id AND g.status IN ('agendado','pendente'))
      AND NOT EXISTS(SELECT 1 FROM prontuario_evolucao_itens e WHERE e.item_atendimento_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM pagamentos_alocacoes pa JOIN pagamentos pg ON pg.id=pa.pagamento_id
        WHERE pa.item_atendimento_id=i.id AND pg.cancelado=0 AND pa.valor_alocado>0)`;
  const args=[item.id,item.atendimento_id,unidade,item.procedimento_id,item.status,preco];
  const agora=nowUtcIso();
  const lote:Parameters<typeof batch>[0]=[
    {sql:`CREATE TABLE IF NOT EXISTS bonus_procedimentos (
      id INTEGER PRIMARY KEY, atendimento_id INTEGER NOT NULL,item_id INTEGER NOT NULL,
      avaliador_id INTEGER NOT NULL REFERENCES usuarios(id),registrado_por INTEGER NOT NULL REFERENCES usuarios(id),
      registrado_em TEXT NOT NULL, valor REAL NOT NULL CHECK(valor>0), estado TEXT NOT NULL,
      removido_por INTEGER, removido_em TEXT, valido INTEGER NOT NULL CHECK(valido=1))`},
    {sql:'CREATE UNIQUE INDEX IF NOT EXISTS bonus_item_ativo ON bonus_procedimentos(item_id) WHERE removido_em IS NULL'}
  ];
  if(remover){
    lote.push({sql:`UPDATE bonus_procedimentos SET removido_por=?,removido_em=?,valido=EXISTS(${disponivel})
      WHERE item_id=? AND atendimento_id=? AND removido_em IS NULL`,params:[autor,agora,...args,item.id,item.atendimento_id]},
      {sql:`UPDATE itens_atendimento SET (valor,valor_final,valor_original,desconto_valor,desconto_motivo,desconto_aplicado_por_id,desconto_aplicado_em,status)=
        (SELECT json_extract(estado,'$.valor'),json_extract(estado,'$.final'),json_extract(estado,'$.original'),
         json_extract(estado,'$.desconto'),json_extract(estado,'$.motivo'),json_extract(estado,'$.autor'),
         json_extract(estado,'$.data'),json_extract(estado,'$.status') FROM bonus_procedimentos WHERE item_id=? ORDER BY id DESC LIMIT 1)
        WHERE id=? AND changes()=1`,params:[item.id,item.id]});
  }else{
    lote.push({sql:`INSERT INTO bonus_procedimentos(atendimento_id,item_id,avaliador_id,registrado_por,registrado_em,valor,estado,valido)
      SELECT atendimento_id,id,?,?,?,?,json_object('valor',valor,'final',valor_final,'original',valor_original,
        'desconto',desconto_valor,'motivo',desconto_motivo,'autor',desconto_aplicado_por_id,'data',desconto_aplicado_em,'status',status),
        EXISTS(${disponivel}) AND EXISTS(${ativo}) FROM itens_atendimento WHERE id=?`,
      params:[avaliador,autor,agora,preco,...args,avaliador,unidade,item.id]},
      {sql:`UPDATE itens_atendimento SET valor_original=COALESCE(valor_original,valor),
        desconto_valor=MAX(coalesce(valor_original,valor),valor,coalesce(valor_final,valor)),desconto_motivo='Bônus do avaliador',
        desconto_aplicado_por_id=?,desconto_aplicado_em=?,valor=0,valor_final=0,status='pago' WHERE id=? AND changes()=1`,
        params:[autor,agora,item.id]});
  }
  try{
    const resultados=await batch(lote);
    if(resultados[resultados.length-1].meta?.changes===1) return NextResponse.json({ok:true});
  }catch(e){
    if(!/constraint|valido\s*=\s*1/i.test(String(e))) throw e;
  }
  return erro('Confira o pagamento, a agenda e o estado atual do procedimento antes de alterar o bônus.');
}
