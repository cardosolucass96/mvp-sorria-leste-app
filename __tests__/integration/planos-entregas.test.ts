import { listarPlanos } from '@/lib/financeiro/planos-orto';
import { getClinicDateKey } from '@/lib/time';
import { PUT as mover } from '@/app/api/atendimentos/[id]/route';
import { GET as consultar } from '@/app/api/atendimentos/[id]/route';
import { lerTratamento } from '@/lib/procedimentos/tratamentos';
import { createSqliteDb } from '../helpers/sqlite-db.cjs';
import { __setMockDb, __resetMocks } from '../../__mocks__/opennextjs-cloudflare';
import { callRoute, createRouteContext } from '../helpers/api-test-helper';
import { POST as chegou } from '@/app/api/agendamentos/[id]/chegou/route';
import { PUT as alterar } from '@/app/api/agendamentos/[id]/route';
import { POST as remarcar } from '@/app/api/agendamentos/route';
import { POST as adicionar } from '@/app/api/atendimentos/[id]/itens/route';
import { POST as evoluir } from '@/app/api/execucao/evolucoes/route';
import { POST as receber } from '@/app/api/atendimentos/[id]/pagamentos/route';
import { POST as selecionar } from '@/app/api/atendimentos/[id]/selecionar-hoje/route';

jest.mock('@/lib/auth/jwt', () => ({
  extractToken: jest.fn().mockReturnValue('test'),
  verifyToken: jest.fn().mockResolvedValue({ sub: 1, role: 'admin', roles: ['admin'], unidade_ids: [1], unidade_atual: 1 }),
}));
let db: ReturnType<typeof createSqliteDb>;
const ctx = (id:number) => createRouteContext({id:String(id)});
const one = (sql:string) => db.sqlite.prepare(sql).get();
beforeEach(() => {
  db = createSqliteDb();
  __setMockDb(db.binding);
  db.sqlite.exec(`
    INSERT INTO unidades(id,nome) VALUES (1,'Teste');
    INSERT INTO usuarios(id,nome,email,role) VALUES (1,'Recepção','1@test.local','admin'),(2,'A','2@test.local','executor'),(3,'B','3@test.local','executor');
    INSERT INTO categorias(id,nome,slug) VALUES (1,'Execução','geral');
    INSERT INTO categoria_roles(categoria_id,role) VALUES (1,'executor');
    INSERT INTO clientes(id,nome) VALUES (1,'Paciente');
    INSERT INTO procedimentos(id,nome,valor,categoria_id,comissao_execucao,tem_etapas) VALUES
      (1,'Manutenção Semestral',300,1,10,0),(2,'Prótese Total',600,1,10,0),(3,'Pacote Orto Anual',500,1,10,0);

    INSERT INTO atendimentos(id,cliente_id,unidade_id,status,categoria_id) VALUES (1,1,1,'avaliacao',1);
    INSERT INTO anexos_cliente(id,cliente_id,usuario_id,nome_arquivo,tipo_arquivo,caminho,tamanho)
      VALUES(1,1,1,'Termo','application/pdf','termo.pdf',200);
    INSERT INTO termos_atendimento(atendimento_id,documento,usuario_id) VALUES(1,'anexo:1',1);
  `);
});
afterEach(() => { __resetMocks(); db.sqlite.close(); });
async function venda(proc:number,valor:number) {
  const res=await callRoute(adicionar,'/api/atendimentos/1/itens',{method:'POST',body:{procedimento_id:proc}},ctx(1));
  expect(res.status).toBe(201);
  db.sqlite.exec("UPDATE atendimentos SET status='aguardando_pagamento' WHERE id=1");
  const pix=await callRoute(receber,'/api/atendimentos/1/pagamentos',{method:'POST',body:{valor,metodo:'pix',alocacoes:[{item_id:1,valor}]}},ctx(1));
  expect(pix.status).toBe(201);
}
async function concluir(id:number,executor:number) {
  db.sqlite.prepare("INSERT OR IGNORE INTO termos_atendimento VALUES(?,'anexo:1',1,CURRENT_TIMESTAMP)").run(id);
  const selecao=await callRoute(selecionar,'/api/atendimentos/'+id+'/selecionar-hoje',{method:'POST',body:{
    acao_final:'liberar_execucao',destinos:[{item_id:id,destino_status:'fazer_hoje'}]}},ctx(id));
  expect(selecao.status).toBe(200);
  const avancar=await callRoute(mover,'/api/atendimentos/'+id,{method:'PUT',body:{status:'em_execucao'}},ctx(id));
  expect(avancar.status).toBe(200);
  db.sqlite.prepare('UPDATE itens_atendimento SET executor_id=? WHERE id=?').run(executor,id);
  const result=await registrar(id);
  expect(result.status).toBe(201);
}
const registrar=(id:number)=>callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[id],descricao:'Evolução registrada.'}});
async function chegar() {
  const ag=one("SELECT id FROM agendamentos WHERE status IN ('pendente','agendado')");
  const res=await callRoute(chegou,'/api/agendamentos/'+ag.id+'/chegou',{method:'POST',body:{}},ctx(ag.id));
  expect(res.status).toBe(201);
  expect(one('SELECT valor,valor_pago,status FROM itens_atendimento ORDER BY id DESC LIMIT 1')).toEqual({valor:0,valor_pago:0,status:'pago'});
}
test.each([[1,6,300],[3,12,500]])('plano %i mantém uma venda e paga somente o executor de cada manutenção',async (proc,n,valor)=>{
  await venda(proc,valor);
  await concluir(1,2);
  expect(one("SELECT COUNT(*) n FROM comissoes WHERE tipo='execucao'").n).toBe(0);
  for(let i=1;i<=n;i++){
    await chegar();
    expect(one("SELECT COUNT(*) n FROM comissoes WHERE tipo='execucao'").n).toBe(i-1);
    await concluir(i+1,2+i%2);
    expect(one("SELECT usuario_id FROM comissoes WHERE tipo='execucao' ORDER BY id DESC LIMIT 1").usuario_id).toBe(2+i%2);
    expect((await registrar(i+1)).status).toBeGreaterThanOrEqual(400);
  }
  expect(one("SELECT COUNT(*) n FROM agendamentos WHERE status='pendente'").n).toBe(0);
  expect(one("SELECT COUNT(*) n, ROUND(SUM(valor_comissao),2) valor FROM comissoes WHERE tipo='execucao'")).toEqual({n,valor:valor/10});
  expect(one('SELECT COUNT(*) n,SUM(valor) valor FROM pagamentos')).toEqual({n:1,valor});
});
test('prótese só remunera o profissional da entrega pelo valor integral',async()=>{
  await venda(2,600);
  for(let i=1;i<=4;i++){
    if(i>1) await chegar();
    expect(one("SELECT COUNT(*) n FROM comissoes WHERE tipo='execucao'").n).toBe(0);
    await concluir(i,i===4?3:2);
  }
  expect(one("SELECT usuario_id,valor_base,valor_comissao FROM comissoes WHERE tipo='execucao'")).toEqual({usuario_id:3,valor_base:600,valor_comissao:60});
});
test('falta, reagendamento, cancelamento e passagem de tempo preservam a sessão',async()=>{
  await venda(1,300);
  await concluir(1,2);
  const falta=await callRoute(alterar,'/api/agendamentos/1',{method:'PUT',body:{status:'faltou'}},ctx(1));
  expect(falta.status).toBe(200);
  const outro=await callRoute(remarcar,'/api/agendamentos',{method:'POST',body:{cliente_id:1,procedimento_id:1,atendimento_origem_id:1,reagendado_de_id:1,data_agendada:'2037-03-03T09:00',pago:1}});
  expect(outro.status).toBe(201);
  const cancel=await callRoute(alterar,'/api/agendamentos/2',{method:'PUT',body:{status:'cancelado',motivo_cancelamento:'Indisponível'}},ctx(2));
  expect(cancel.status).toBe(200);
  expect(one('SELECT agendamento_id,numero FROM tratamento_retornos WHERE ativo=1')).toEqual({agendamento_id:3,numero:1});
  await chegar();
  expect(one('SELECT COUNT(*) n FROM tratamento_execucoes').n).toBe(1);
  await concluir(2,3);
  expect(one('SELECT COUNT(*) n FROM tratamento_execucoes').n).toBe(2);
});

test('a compra aparece uma vez em janeiro, sem repetir em fevereiro quando há execução',async()=>{
  await venda(1,300);
  await concluir(1,2);
  await chegar();
  const retorno=await callRoute(consultar,'/api/atendimentos/2',{},ctx(2));
  expect(retorno.data).toMatchObject({total:0,total_pago:0,itens:[expect.objectContaining({financeiro_status:'pago',saldo:0,etapas:[]})]});
  await concluir(2,3);
  db.sqlite.exec(`UPDATE pagamentos SET created_at='2026-01-05T12:00:00Z';
    UPDATE itens_atendimento SET concluido_at=CASE WHEN id=1 THEN '2026-01-05T12:00:00Z' ELSE '2026-02-05T12:00:00Z' END;`);
  const mes=async(m:string,dia:string)=>(await listarPlanos(1,'2026-'+m+'-01','2026-'+m+'-'+dia)).find(p=>p.nome==='Manutenção Semestral');
  expect(await mes('01','31')).toMatchObject({vendidos:1,contratado:300,recebido:300,realizadas:0,ativos:1,restantes:6,profissionais:null});
  expect(await mes('02','28')).toMatchObject({vendidos:0,contratado:0,recebido:0,realizadas:1,ativos:1,restantes:5,profissionais:'B (1)'});
  expect((await listarPlanos(2,'2026-01-01','2026-01-31')).every(p=>p.vendidos===0 && p.realizadas===0)).toBe(true);
});

test('montagem não consome benefícios e clareamento fica para a última manutenção',async()=>{
  await venda(3,500);
  await concluir(1,2);
  await chegar();
  db.sqlite.exec("INSERT INTO termos_atendimento VALUES(2,'anexo:1',1,CURRENT_TIMESTAMP); UPDATE atendimentos SET status='em_execucao' WHERE id=2; UPDATE itens_atendimento SET executor_id=2 WHERE id=2");
  const registrarExtras=(extras:string[])=>callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{
    item_ids:[2],descricao:'Testando os benefícios do plano',beneficios:{2:extras}}});
  expect((await registrarExtras(['Clareamento','Clareamento'])).status).toBe(409);
  expect((await registrarExtras(['Clareamento'])).status).toBe(409);
  expect((await registrarExtras(['Limpeza'])).status).toBe(201);
  await chegar();
  expect(lerTratamento(one('SELECT etapas_valores FROM itens_atendimento WHERE id=3').etapas_valores)).toMatchObject({numero:2,limpezas:11,clareamento:1});
  expect(one('SELECT COUNT(*) n FROM pagamentos').n).toBe(1);
  expect((await listarPlanos(1,getClinicDateKey(),getClinicDateKey())).find(p=>p.nome==='Pacote Orto Anual')).toMatchObject({vendidos:1,realizadas:1});
});

test('abertura direta pela fila de orto vincula seis sessões à venda com desconto',async()=>{
  db.sqlite.exec(`UPDATE atendimentos SET status='encerrado' WHERE id=1;
    INSERT INTO categorias(id,nome,slug,pula_avaliacao) VALUES(2,'Ortodontia','orto',1);
    INSERT INTO categoria_roles(categoria_id,role) VALUES(2,'ortodontista');
    INSERT INTO usuario_roles(usuario_id,role) VALUES(2,'ortodontista');
    UPDATE procedimentos SET categoria_id=2 WHERE id=1;`);
  const criar=(await import('@/app/api/atendimentos/route')).POST;
  const res=await callRoute(criar,'/api/atendimentos',{method:'POST',body:{cliente_id:1,tipo_orto:true,
    procedimentos:[{procedimento_id:1,executor_id:2,valor:240}]}});
  expect(res.status).toBe(201);
  const item=one('SELECT * FROM itens_atendimento WHERE id=1');
  expect(lerTratamento(item.etapas_valores)?.etapas).toHaveLength(6);
  expect(item.valor_final).toBe(240);
  const pix=await callRoute(receber,'/api/atendimentos/2/pagamentos',{method:'POST',body:{valor:240,metodo:'pix',alocacoes:[{item_id:1,valor:240}]}},ctx(2));
  expect(pix.status).toBe(201);
  db.sqlite.exec("INSERT INTO termos_atendimento VALUES(2,'anexo:1',1,CURRENT_TIMESTAMP); UPDATE atendimentos SET status='em_execucao' WHERE id=2");
  const pular=await callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[1],descricao:'Controle de sessão',avancos:{1:6}}});
  expect(pular.status).toBe(409);
  expect((await registrar(1)).status).toBe(201);
  expect(one("SELECT COUNT(*) n FROM comissoes WHERE tipo='execucao'").n).toBe(0);
  expect(one('SELECT numero FROM tratamento_retornos').numero).toBe(1);
});

test('duas etapas na mesma visita e remuneração somente na entrega',async()=>{
  await venda(2,600);
  db.sqlite.exec("UPDATE atendimentos SET status='em_execucao'; UPDATE itens_atendimento SET executor_id=2");
  const salvar=(id:number,ate:number)=>callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{
    item_ids:[id],descricao:'Etapas realizadas em conjunto',avancos:{[id]:ate}}});
  expect((await salvar(1,2)).status).toBe(201);
  expect(one("SELECT COUNT(*) n FROM comissoes WHERE tipo='execucao'").n).toBe(0);
  await chegar();
  db.sqlite.exec("INSERT OR IGNORE INTO termos_atendimento VALUES(2,'anexo:1',1,CURRENT_TIMESTAMP); UPDATE atendimentos SET status='em_execucao' WHERE id=2; UPDATE itens_atendimento SET executor_id=3 WHERE id=2");
  expect((await salvar(2,4)).status).toBe(201);
  expect(one("SELECT usuario_id,valor_comissao FROM comissoes WHERE tipo='execucao'")).toEqual({usuario_id:3,valor_comissao:60});
  expect(one("SELECT COUNT(*) n FROM agendamentos WHERE status='pendente'").n).toBe(0);
});

test('canal pode ter um retorno sem cobrança e só comissiona a conclusão',async()=>{
  db.sqlite.exec("UPDATE procedimentos SET nome='Canal Molar' WHERE id=1");
  await venda(1,300);
  db.sqlite.exec("UPDATE atendimentos SET status='em_execucao'; UPDATE itens_atendimento SET executor_id=2");
  const res=await callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[1],descricao:'Continuar em outro dia',avancos:{1:2}}});
  expect(res.status).toBe(201);
  expect(one("SELECT COUNT(*) n FROM comissoes WHERE tipo='execucao'").n).toBe(0);
  await chegar();
  await concluir(2,3);
  expect(one("SELECT usuario_id,valor_comissao FROM comissoes WHERE tipo='execucao'")).toEqual({usuario_id:3,valor_comissao:30});
});

test('editor mantém sessões existentes, inclui novas e respeita desativação',async()=>{
  const {preencherSessoes,tratamentoDoCadastro}=await import('@/lib/helpers/sessoesCatalogo');
  const {PUT}=await import('@/app/api/procedimentos/[id]/route');
  db.sqlite.exec(`UPDATE procedimentos SET tem_etapas=1 WHERE id=2;
    INSERT INTO procedimento_etapas_modelo(id,procedimento_id,nome,valor,ordem) VALUES(99,2,'Original',600,0);`);
  await preencherSessoes();
  const proc={id:2,nome:'Prótese Total'};
  expect((await tratamentoDoCadastro(proc))?.etapas).toEqual(['Original']);
  const salvar=(etapas:unknown[])=>callRoute(PUT,'/api/procedimentos/2',{method:'PUT',body:{tem_etapas:!!etapas.length,etapas}},ctx(2));
  expect((await salvar([{id:99,nome:'Prova',valor:600},{nome:'Entrega'}])).status).toBe(200);
  await preencherSessoes();
  expect(one('SELECT nome FROM procedimento_etapas_modelo WHERE id=99').nome).toBe('Prova');
  expect((await tratamentoDoCadastro(proc))?.etapas).toEqual(['Prova','Entrega']);
  expect((await salvar([])).status).toBe(200);
  expect(await tratamentoDoCadastro(proc)).toBeNull();
  expect(one('SELECT COUNT(*) n FROM procedimento_etapas_modelo WHERE procedimento_id=1').n).toBe(7);
  expect(one('SELECT COUNT(*) n FROM procedimento_etapas_modelo WHERE procedimento_id=3').n).toBe(13);
});

test('procedimento novo e renomeado leva as sessões do editor à evolução e aos retornos', async () => {
  const {POST: criar} = await import('@/app/api/procedimentos/route');
  const {PUT: editar} = await import('@/app/api/procedimentos/[id]/route');
  const {GET: execucao} = await import('@/app/api/execucao/item/[id]/route');
  const novo = await callRoute(criar, '/api/procedimentos', {method:'POST',body:{
    nome:'Modelo personalizado', valor:360, categoria_id:1, tem_etapas:true, comissao_execucao:10,
    etapas:[{nome:'Início'},{nome:'Fim'}],
  }});
  expect(novo.status).toBe(201);
  const id = one("SELECT id FROM procedimentos WHERE nome='Modelo personalizado'").id;
  const nomes = ['Primeira visita','Ajuste especial','Revisão final'];
  const atualizar = (sessoes:string[]) => callRoute(editar, '/api/procedimentos/'+id, {method:'PUT',body:{
    nome:'Nome escolhido pela clínica', tem_etapas:true, etapas:sessoes.map(nome=>({nome})),
  }},ctx(id));
  expect((await atualizar(nomes)).status).toBe(200);
  await venda(id,360);
  expect((await atualizar(['Novo roteiro'])).status).toBe(200);
  db.sqlite.exec("UPDATE atendimentos SET status='em_execucao'; UPDATE itens_atendimento SET executor_id=1");
  const detalhe = await callRoute(execucao,'/api/execucao/item/1',{method:'GET'},ctx(1));
  expect(detalhe.status).toBe(200);
  expect(detalhe.data).toMatchObject({itens_elegiveis_evolucao:[expect.objectContaining({
    etapa_label:'1/3 · Primeira visita',
    etapas_valores:JSON.stringify({tratamento:{tipo:'entrega',numero:1,etapas:nomes}}),
  })]});
  db.sqlite.exec('UPDATE itens_atendimento SET executor_id=2');
  expect((await registrar(1)).status).toBe(201);
  for (const i of [2,3]) {
    await chegar();
    expect(one('SELECT etapa_label FROM itens_atendimento WHERE id='+i).etapa_label).toBe(i+'/3 · '+nomes[i-1]);
    await concluir(i,3);
  }
  expect(one("SELECT COUNT(*) n, SUM(valor_comissao) valor FROM comissoes WHERE tipo='execucao'")).toEqual({n:1,valor:36});
  expect(one('SELECT COUNT(*) n FROM pagamentos').n).toBe(1);
});

test.each([0,1])('chegada avulsa com pago=%i usa a sessão única do catálogo', async pago=>{
  db.sqlite.exec(`
    UPDATE atendimentos SET status='finalizado' WHERE id=1;
    INSERT INTO procedimentos(id,nome,valor,categoria_id,tem_etapas) VALUES(4,'Outro procedimento',125,1,1);
    INSERT INTO procedimento_etapas_modelo(procedimento_id,nome,ordem) VALUES(4,'Visita única',0);
    INSERT INTO agendamentos(id,cliente_id,unidade_id,procedimento_id,tipo,status,valor,pago)
      VALUES(1,1,1,4,'procedimento','agendado',125,${pago});
  `);
  const res = await callRoute(chegou,'/api/agendamentos/1/chegou',{method:'POST',body:{}},ctx(1));
  expect(res.status).toBe(201);
  expect(one('SELECT etapa_label FROM itens_atendimento WHERE procedimento_id=4').etapa_label).toBe('1/1 · Visita única');
});

describe('Planos de Ortodontia antigos',()=>{
  beforeEach(()=>{
    db.sqlite.exec(`
      UPDATE atendimentos SET status='encerrado' WHERE id=1;
      INSERT INTO categorias(id,nome,slug) VALUES(2,'Ortodontia','orto');
      UPDATE procedimentos SET categoria_id=2 WHERE id=3;
      INSERT INTO procedimentos(id,nome,valor,categoria_id) VALUES
        (4,'PLANO ANUAL',600,1),(5,'Pacote Anual Prime',840,1),(6,'plano semestral',300,1),
        (7,'Pacote Orto Semestral',300,2);
      INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final,valor_pago,status)
        VALUES(1,1,4,1,600,600,600,'pago');
      INSERT INTO pagamentos(id,atendimento_id,valor,metodo,recebido_por_id) VALUES(1,1,600,'pix',1);
      INSERT INTO pagamentos_alocacoes(pagamento_id,item_atendimento_id,valor_alocado) VALUES(1,1,600);
    `);
  });

  test('separa unidade e compra, exclui retorno a zero, parcial e estorno',async()=>{
    const {listarCompras}=await import('@/lib/helpers/planosAntigos');
    db.sqlite.exec(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final,valor_pago,status)
      VALUES(2,1,4,1,0,0,0,'pendente'),(3,1,6,1,300,300,100,'pendente'),
            (4,1,5,1,840,800,800,'pago'),(5,1,6,1,300,300,300,'concluido')`);
    expect(await listarCompras(2)).toEqual([]);
    expect((await listarCompras(1)).map(p=>[p.raiz,p.total])).toEqual([[1,12],[4,12],[5,6]]);
    db.sqlite.exec('UPDATE pagamentos SET cancelado=1');
    expect((await listarCompras(1)).map(p=>p.raiz)).toEqual([4,5]);
  });

  const operar=(body:Record<string,unknown>)=>import('@/app/api/ortodontia/planos/route')
    .then(({POST})=>callRoute(POST,'/api/ortodontia/planos',{method:'POST',body:{raiz:1,...body}}));
  const saldo=async()=> {
    const {GET}=await import('@/app/api/ortodontia/planos/route');
    const r=await callRoute(GET,'/api/ortodontia/planos',{});
    return (r.data as {saldo:number;proxima:string;visita:number;avulso:number}[])[0];
  };
  test('montagem a partir do corte exige um termo válido para o plano',async()=>{
    db.sqlite.exec('DELETE FROM termos_atendimento');
    await operar({acao:'saldo',saldo:3,referencia:'2020-07-21'});
    db.sqlite.exec("UPDATE orto_saldos SET referencia='2026-12-28'");
    expect((await operar({acao:'manutencao',saldo:3})).status).toBe(409);
    expect((await operar({acao:'manutencao',saldo:3,termo:'anexo:1'})).status).toBe(200);
    db.sqlite.exec('UPDATE itens_atendimento SET executor_id=2 WHERE id=2');
    expect((await registrar(2)).status).toBe(201);
    expect((await operar({acao:'manutencao',saldo:2})).status).toBe(200);
    db.sqlite.exec('UPDATE itens_atendimento SET executor_id=2 WHERE id=3');
    expect((await registrar(3)).status).toBe(201);
    db.sqlite.exec('DELETE FROM anexos_cliente');
    expect((await operar({acao:'manutencao',saldo:1})).status).toBe(409);
  });
  test.each(['aguardando_pagamento','em_execucao'])('desfazer chegada em %s arquiva só a visita livre e permite reabrir a mesma manutenção',async etapa=>{
    await operar({acao:'saldo',saldo:7,referencia:'2020-07-21'});
    expect((await operar({acao:'manutencao',saldo:7})).status).toBe(200);
    db.sqlite.prepare('UPDATE atendimentos SET status=? WHERE id=2').run(etapa);
    const desfazer=(visita=2)=>operar({acao:'desfazer_chegada',visita});
    expect((await desfazer(1)).status).toBe(409);
    db.sqlite.exec('UPDATE itens_atendimento SET executor_id=2 WHERE id=2');
    expect((await desfazer()).status).toBe(409);
    db.sqlite.exec('UPDATE itens_atendimento SET executor_id=NULL WHERE id=2');
    expect((await desfazer()).status).toBe(200);
    expect((await desfazer()).status).toBe(409);
    expect(one('SELECT status FROM atendimentos WHERE id=2').status).toBe('encerrado');
    expect(one('SELECT count(*) n FROM itens_atendimento').n).toBe(1);
    expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(600);
    expect(one('SELECT estado_anterior FROM orto_chegadas_arquivadas').estado_anterior).toBe(etapa);
    expect(one('SELECT plano_numero FROM orto_chegadas_arquivadas').plano_numero).toBe(6);
    expect(await saldo()).toMatchObject({saldo:7,visita:null});
    expect((await operar({acao:'manutencao',saldo:7})).status).toBe(200);
    expect(await saldo()).toMatchObject({saldo:7,visita:3});
  });

  test('sete sessões restantes sem gerar outra venda', async ()=>{
    db.sqlite.exec('DELETE FROM termos_atendimento');
    const inicio={acao:'saldo',saldo:7,referencia:'2020-07-21'};
    expect((await operar(inicio)).status).toBe(200);
    expect((await operar(inicio)).status).toBe(409);
    expect(await saldo()).toMatchObject({saldo:7,proxima:'2020-08-20',visita:null});
    for (let n=7;n>0;n--) {
      const liberar={acao:'manutencao',saldo:n};
      expect((await operar(liberar)).status).toBe(200);
      expect((await operar(liberar)).status).toBe(409);
      const id=9-n;
      expect(await saldo()).toMatchObject({saldo:n,visita:id});
      expect(one('SELECT categoria_id,status FROM atendimentos ORDER BY id DESC LIMIT 1')).toEqual({categoria_id:2,status:'em_execucao'});
      db.sqlite.prepare('UPDATE itens_atendimento SET executor_id=2 WHERE id=?').run(id);
      expect((await registrar(id)).status).toBe(201);
      expect(await saldo()).toMatchObject({saldo:n-1,visita:null});
    }
    expect((await saldo()).proxima).toBeNull();
    expect(one('SELECT COUNT(*) n FROM termos_atendimento').n).toBe(0);
    expect(one('SELECT COUNT(*) n,SUM(valor) valor FROM pagamentos')).toEqual({n:1,valor:600});
    expect(one('SELECT COUNT(*) n FROM tratamento_execucoes')).toEqual({n:7});
  });

  test.each([4,5])('benefícios do plano %i e retorno após 30 dias', async proc=>{
    db.sqlite.prepare('UPDATE itens_atendimento SET procedimento_id=? WHERE id=1').run(proc);
    expect((await operar({acao:'saldo',saldo:2,referencia:'2020-07-21'})).status).toBe(200);
    expect((await operar({acao:'manutencao',saldo:2,termo:'anexo:1'})).status).toBe(200);
    const extras=()=>lerTratamento(one('SELECT etapas_valores FROM itens_atendimento ORDER BY id DESC LIMIT 1').etapas_valores)?.extras;
    expect(extras()).toContain('Profilaxia');
    expect(extras()).toEqual(['Profilaxia']);
    expect(extras()).not.toContain('Limpeza profunda');
    db.sqlite.exec('UPDATE itens_atendimento SET executor_id=2 WHERE id=2');
    const registro=await callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{
      item_ids:[2],descricao:'Registro de manutenção de teste',beneficios:{2:['Profilaxia']}}});
    expect(registro.status).toBe(201);
    const {addDaysToClinicDateKey}=await import('@/lib/time');
    expect((await saldo()).proxima).toBe(addDaysToClinicDateKey(getClinicDateKey(),30));
    expect((await operar({acao:'manutencao',saldo:1,termo:'anexo:1'})).status).toBe(200);
    expect(extras()).toContain('Limpeza profunda');
    expect(extras()).toContain('Clareamento');
    expect(extras()?.includes('Contenção inferior')).toBe(proc===5);
  });
});

test('Agenda prevê o saldo da compra e reaproveita o termo na manutenção',async()=>{
  await venda(1,300);
  await concluir(1,2);
  db.sqlite.exec("UPDATE itens_atendimento SET concluido_at='2026-12-28 14:00:00' WHERE id=1");
  const {GET}=await import('@/app/api/ortodontia/planos/route');
  const r=await callRoute(GET,'/api/ortodontia/planos?agenda=1',{});
  expect(r.data).toMatchObject([{saldo:6,total:6,agendamento:1}]);
  const res=await callRoute(chegou,'/api/agendamentos/1/chegou',{method:'POST',body:{via_agenda:true,agendamento_ids:[1]}},ctx(1));
  expect(res.status).toBe(201);
  expect(one('SELECT status FROM atendimentos WHERE id=2').status).toBe('em_execucao');
  expect(one('SELECT documento FROM termos_atendimento WHERE atendimento_id=2').documento).toBe('anexo:1');
});

test.each(['PLANO ANUAL','Pacote Anual Prime','PLANO SEMESTRAL'])('ficha prevê %s desde a quitação, sem reserva',async nome=>{
  db.sqlite.prepare('UPDATE procedimentos SET nome=? WHERE id=3').run(nome);
  await venda(3,500);
  const {GET}=await import('@/app/api/ortodontia/planos/route');
  const ficha=async(id=1)=>(await callRoute<{saldo:number;visita:number;previsoes:{dia:string;beneficios:string[]}[]}[]>(
    GET,'/api/ortodontia/planos?agenda=1&cliente_id='+id,{})).data;
  db.sqlite.exec("UPDATE pagamentos SET created_at='2026-01-01 12:00:00'; UPDATE itens_atendimento SET valor_pago=200");
  expect(await ficha()).toEqual([]);
  db.sqlite.exec("UPDATE itens_atendimento SET valor_pago=500");
  expect(await ficha(2)).toEqual([]);
  const total=nome.includes('SEMESTRAL')?6:12;
  const [plano]=await ficha();
  expect(plano.previsoes).toHaveLength(total);
  expect(plano.previsoes[0].dia).toBe('2026-01-31');
  expect(plano.previsoes[0].beneficios).not.toContain('Clareamento');
  if(total===12) expect(plano.previsoes[11].beneficios).toEqual(expect.arrayContaining(['Profilaxia','Clareamento','Limpeza profunda']));
  expect(plano.previsoes[total-1].beneficios.includes('Remoção')).toBe(nome.endsWith('Prime'));
  expect(one('SELECT count(*) n FROM agendamentos').n).toBe(0);
  await concluir(1,2);
  db.sqlite.exec("UPDATE tratamento_execucoes SET concluido_em='2026-01-08 12:00:00'");
  expect((await ficha())[0].previsoes[0].dia).toBe('2026-02-07');
  await chegar();
  expect(await ficha()).toMatchObject([{visita:2,saldo:total}]);
  await concluir(2,2);
  expect(await ficha()).toMatchObject([{saldo:total-1}]);
});

test('chegada pela ficha exige vínculo e encaminha somente a sessão para a fila orto',async()=>{
  await venda(1,300);
  await concluir(1,2);
  db.sqlite.exec("INSERT INTO categorias(id,nome,slug) VALUES(2,'Ortodontia','orto')");
  const abrir=(raiz:number)=>callRoute(chegou,'/api/agendamentos/1/chegou',{method:'POST',body:{
    via_agenda:true,agendamento_ids:[1],plano_orto:raiz,cliente_id:1}},ctx(1));
  expect((await abrir(2)).status).toBe(409);
  expect((await abrir(1)).data).toMatchObject({categoria_id:2,status:'em_execucao'});
  expect((await abrir(1)).status).not.toBe(201);
  expect(one('SELECT count(*) n FROM pagamentos').n).toBe(1);
});

test('catálogo já instalado recebe montagem e benefícios, sem duplicar ou reescrever alterações posteriores',async()=>{
  db.sqlite.exec(`CREATE TABLE catalogo_sessoes_v1(id INTEGER PRIMARY KEY,aplicado INTEGER);
    INSERT INTO procedimentos(id,nome,valor) VALUES (4,'Pacote Anual Prime',840),(5,'plano semestral',300),(6,'Pacote Orto Semestral',300);
    INSERT INTO procedimento_etapas_modelo(id,procedimento_id,nome,ordem) VALUES (99,3,'Manutenção 1',0)`);
  const {preencherSessoes,tratamentoDoCadastro}=await import('@/lib/helpers/sessoesCatalogo');
  await preencherSessoes();
  const etapa=(proc:number,idx:number)=>one('SELECT nome FROM procedimento_etapas_modelo WHERE procedimento_id='+proc+' AND ordem='+idx).nome;
  expect(etapa(3,0)).toBe('Montagem do aparelho');
  expect(etapa(3,12)).toContain('Clareamento');
  expect(etapa(4,12)).toContain('Contenção inferior');
  expect(etapa(5,6)).toBe('Manutenção 6');
  expect(etapa(6,6)).toBe('Manutenção 6 · Profilaxia');
  db.sqlite.exec("UPDATE procedimento_etapas_modelo SET nome='Manutenção personalizada' WHERE id=99");
  await preencherSessoes();
  const modelo=await tratamentoDoCadastro({id:3,nome:'Pacote Orto Anual'});
  expect(modelo?.numero).toBe(0);
  expect(modelo?.etapas).toHaveLength(12);
  expect(modelo?.etapas[0]).toBe('Manutenção personalizada');
});

test('quitação programada permite continuar outra sessão sem lançar receita',async()=>{
  await callRoute(adicionar,'/api/atendimentos/1/itens',{method:'POST',body:{procedimento_id:2}},ctx(1));
  db.sqlite.exec("UPDATE atendimentos SET status='aguardando_pagamento' WHERE id=1");
  const res=await callRoute(receber,'/api/atendimentos/1/pagamentos',{method:'POST',body:{
    valor:0,alocacoes:[],programar_dinheiro:{item_id:1,dia:'2099-12-21'}}},ctx(1));
  expect(res.status).toBe(200);
  await concluir(1,2);
  await chegar();
  await concluir(2,3);
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(0);
});
