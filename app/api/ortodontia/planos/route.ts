import { desfazerChegadaOrto } from '@/lib/helpers/desfazerChegadaOrto';
import { planosDaAgenda, prever } from '@/lib/helpers/agendaPlanos';
import { beneficiosAnuais } from '@/lib/procedimentos/tratamentos';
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
    const filtro=request.nextUrl.searchParams.get('cliente_id');
    const cliente=filtro===null?null:Number(filtro);
    if (cliente!==null && (!Number.isSafeInteger(cliente)||cliente<1)) return erro('Cliente inválido.',400);
    const compras=await query<ControlePlano>(sql+(cliente?' WHERE c.cliente_id=?':'')+' ORDER BY c.cliente COLLATE NOCASE,c.raiz',
      cliente?[...params,cliente]:params);
    if (!request.nextUrl.searchParams.has('agenda')) return resposta(compras);
    const atuais=await planosDaAgenda(unidade,cliente);
    return resposta([...compras,...atuais].map(p=>({...p,previsoes:prever(p)})));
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
  if (dados?.acao==='desfazer_chegada') {
    if (!userHasAnyRole(context.user,['admin'])) return erro('Apenas administradores podem desfazer a chegada.',403);
    if (!p.visita || dados.visita!==p.visita) return erro('Confira o atendimento atual do plano.');
    try {
      const motivo=await desfazerChegadaOrto(raiz,p.visita,unidade,usuario);
      return motivo ? erro(motivo+'. Não foi possível desfazer a chegada.') : resposta({ok:true});
    } catch {return erro('Não foi possível arquivar a visita. Confira a fila antes de tentar novamente.');}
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
  const extras=p.total!==12 ? (/^pacote orto semestral$/i.test(p.plano.trim()) ? ['Profilaxia'] : []) : beneficiosAnuais(/prime/i.test(p.plano),p.usados)
    .filter(b=>b==='Profilaxia'||numero===p.total);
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
