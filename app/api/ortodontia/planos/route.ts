import { NextRequest, NextResponse } from 'next/server';
import { userHasAnyRole, withUnit, UnitAuthenticatedContext } from '@/lib/auth/middleware';
import { batch, query, queryOne } from '@/lib/db';
import { controleSql, parametros, prepararPlanos, type ControlePlano } from '@/lib/helpers/planosAntigos';
import { prepararRetornos } from '@/lib/helpers/retornosTratamento';
import { documentosSql, prepararVinculos } from '@/lib/helpers/termoExecucao';
import { garantirProntuarioEvolucoesSchema } from '@/lib/helpers/garantirProntuarioEvolucoesSchema';
import { gravarTratamento } from '@/lib/procedimentos/tratamentos';
import { getClinicDateKey, addDaysToClinicDateKey } from '@/lib/time';

const erro = (error:string,status=409)=>NextResponse.json({error},{status});
const resposta = (dados:unknown)=>NextResponse.json(dados,{headers:{'Cache-Control':'private, no-store'}});

async function planos(request: NextRequest, context: UnitAuthenticatedContext) {
  if (!userHasAnyRole(context.user,['admin','atendente'])) return erro('Acesso restrito à recepção e administração.',403);
  const unidade=context.unidadeId;
  const usuario=context.user.sub;
  await garantirProntuarioEvolucoesSchema();
  await prepararRetornos();
  await prepararPlanos();
  await prepararVinculos();
  const sql=await controleSql();
  const params=parametros(unidade);
  const leitura=request.method==='GET';
  const dados=leitura ? null : await request.json();
  if (leitura && !request.nextUrl.searchParams.has('raiz')) {
    const compras=await query(sql+' ORDER BY c.cliente COLLATE NOCASE,c.raiz',params);
    if (!request.nextUrl.searchParams.has('agenda')) return resposta(compras);
    const atuais=await query(`SELECT r.raiz, g.id agendamento, g.status, g.cliente_id,c.nome cliente,p.nome plano,i.atendimento_id,
      json_array_length(r.roteiro,'$.tratamento.etapas') total,
      json_array_length(r.roteiro,'$.tratamento.etapas')-r.numero+1 saldo,
      coalesce(date(g.data_agendada,'-3 hours'),date(e.concluido_em,'-3 hours','+30 days')) inicioPrevisao
      FROM tratamento_retornos r JOIN agendamentos g ON g.id=r.agendamento_id
      JOIN itens_atendimento i ON i.id=r.raiz JOIN atendimentos a ON a.id=i.atendimento_id
      JOIN clientes c ON c.id=a.cliente_id JOIN procedimentos p ON p.id=i.procedimento_id
      JOIN tratamento_execucoes e ON e.raiz=r.raiz AND e.numero=r.numero-1
      WHERE a.unidade_id=? AND g.unidade_id=a.unidade_id AND a.cliente_id=g.cliente_id
        AND i.status='concluido' AND i.valor_pago+0.001>=coalesce(i.valor_final,i.valor)
        AND r.ativo=1 AND r.item_id IS NULL AND g.status IN ('pendente','agendado','faltou')
        AND json_extract(r.roteiro,'$.tratamento.tipo')='manutencao'`,[unidade]);
    return resposta([...compras,...atuais]);
  }
  const raiz=Number(leitura ? request.nextUrl.searchParams.get('raiz') : dados?.raiz);
  if (!Number.isSafeInteger(raiz) || raiz<1) return erro('Compra inválida.',400);
  const consulta=sql+' WHERE c.raiz=?';
  const args=[...params,raiz];
  const p=await queryOne<ControlePlano>(consulta,args);
  if (!p) return erro('Plano quitado não encontrado na unidade.',404);
  if (leitura) {
    return resposta(await query(`SELECT chave,nome,created_at FROM (${documentosSql}) WHERE cliente_id=? ORDER BY created_at DESC,chave`,[p.cliente_id]));
  }
  if (dados?.acao==='saldo') {
    if (p.inicial!==null) return erro('Saldo já confirmado.');
    const {saldo,referencia,montagem}=dados;
    if (montagem && (typeof montagem!=='string' || !/^\d{4}-\d\d-\d\d$/.test(montagem) ||
        addDaysToClinicDateKey(montagem,0)!==montagem || montagem>referencia)) {
      return erro('Confira a data de montagem.',400);
    }
    if (!Number.isInteger(saldo) || saldo<0 || saldo>p.total ||
        typeof referencia!=='string' || !/^\d{4}-\d\d-\d\d$/.test(referencia) ||
        addDaysToClinicDateKey(referencia,0)!==referencia || referencia>getClinicDateKey()) {
      return erro('Confira o saldo e a data da última manutenção ou montagem.',400);
    }
    try {
      await batch([{sql:`INSERT INTO orto_saldos(raiz,inicial,referencia,usuario_id,valido)
        VALUES(?,?,?,?,EXISTS(SELECT 1 FROM (${consulta}) WHERE inicial IS NULL AND total=? AND valor=?))`,
        params:[raiz,saldo,referencia,usuario,...args,p.total,p.valor]},
        ...(montagem?[{sql:'INSERT INTO orto_montagens(raiz,dia) VALUES(?,?)',params:[raiz,montagem]}]:[])]);
      return resposta({ok:true});
    } catch {return erro('Saldo alterado ou indisponível. Atualize a lista.');}
  }
  if (dados.acao!=='manutencao' || !p.saldo || p.saldo!==dados.saldo || p.visita ||
      p.aberto) return erro('Confira o saldo e os atendimentos em aberto.');
  const categoria=await queryOne<{id:number}>("SELECT id FROM categorias WHERE slug='orto' AND ativo=1");
  if (!categoria) return erro('A fila de Ortodontia precisa estar ativa.');
  const numero=p.total-p.saldo+1;
  const extras=p.total!==12 ? [] : [
    'Profilaxia','Clareamento',
    ...(numero===12 ? ['Limpeza profunda'] : []),
    ...(/prime/i.test(p.plano)?['Remoção','Contenção superior','Contenção inferior']:[]),
  ].filter(b=>b==='Profilaxia' || !p.usados?.includes('"'+b+'"'));
  const roteiro=gravarTratamento({tipo:'manutencao',legado:true,montagemAnterior:!!p.dispensado,raiz,numero,extras,
    etapas:Array.from({length:p.total},(_,i)=>'Manutenção '+(i+1))});
  const lote:Parameters<typeof batch>[0]=[];
  const termo=p.documento || dados.termo || null;
  if (!p.dispensado && (typeof termo!=='string' || !/^(anexo|digital):[1-9]\d*$/.test(termo))) return erro('Selecione o termo assinado.');
  // A reserva e a abertura são indivisíveis. Se outro operador antecipar a
  // chegada, a restrição CHECK cancela o lote sem deixar atendimento órfão.
  lote.push({sql:`INSERT INTO atendimentos(cliente_id,unidade_id,categoria_id,status,tipo,liberado_em,liberado_por_id)
      SELECT cliente_id,?,?,'em_execucao','sessao',CURRENT_TIMESTAMP,? FROM (${consulta})
      WHERE saldo=? AND visita IS NULL AND aberto IS NULL AND cliente_id=? AND procedimento_id=? AND valor=? AND total=?`,
      params:[unidade,categoria.id,usuario,...args,p.saldo,p.cliente_id,p.procedimento_id,p.valor,p.total]},
      {sql:`INSERT INTO itens_atendimento(atendimento_id,procedimento_id,criado_por_id,valor,valor_final,valor_pago,status,etapa_label,etapas_valores)
        SELECT last_insert_rowid(),?,?,0,0,0,'pago',?,? WHERE changes()=1`,
        params:[p.procedimento_id,usuario,roteiro.etapa_label,roteiro.etapas_valores]});
  lote.push({sql:`INSERT INTO orto_visitas(raiz,numero,item_id,usuario_id,valido)
    VALUES(?,?,last_insert_rowid(),?,changes()=1 AND (?=1 OR EXISTS(
      SELECT 1 FROM (${documentosSql}) WHERE cliente_id=? AND chave=?)))`,
    params:[raiz,numero,usuario,p.dispensado,p.cliente_id,termo]});
  if (!p.dispensado) lote.push(
    {sql:`INSERT INTO termos_atendimento(atendimento_id,documento,usuario_id)
      SELECT i.atendimento_id,?,? FROM orto_visitas v JOIN itens_atendimento i ON i.id=v.item_id
      WHERE v.raiz=? AND v.numero=? ON CONFLICT(atendimento_id) DO UPDATE SET documento=excluded.documento,
      usuario_id=excluded.usuario_id,vinculado_em=CURRENT_TIMESTAMP`,params:[termo,usuario,raiz,numero]});
  try {
    await batch(lote);
    return resposta({ok:true});
  } catch {return erro('A sessão não foi liberada. Confira o termo, o saldo e a fila.');}
}

export const GET=withUnit(planos);
export const POST=withUnit(planos);
