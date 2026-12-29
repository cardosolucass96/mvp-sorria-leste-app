import { createSqliteDb } from '../helpers/sqlite-db.cjs';
import { __setMockDb, __resetMocks } from '../../__mocks__/opennextjs-cloudflare';
import { callRoute, createRouteContext } from '../helpers/api-test-helper';
import { POST as selecionar } from '@/app/api/atendimentos/[id]/selecionar-hoje/route';
import { PUT as mover } from '@/app/api/atendimentos/[id]/route';
import { POST as finalizar } from '@/app/api/atendimentos/[id]/finalizar/route';
import { POST as evoluir } from '@/app/api/execucao/evolucoes/route';
import { GET as fila } from '@/app/api/fila/[slug]/route';
import { GET as dashboard } from '@/app/api/dashboard/admin/route';
import { getClinicDateKey } from '@/lib/time';

let mockDentista = false;
jest.mock('@/lib/auth/jwt', () => ({
  extractToken: jest.fn().mockReturnValue('test'),
  verifyToken: jest.fn(async()=>({sub:mockDentista?2:1,role:mockDentista?'executor':'admin',unidade_ids:[1],unidade_atual:1})),
}));
let db: ReturnType<typeof createSqliteDb>;
const ctx = () => createRouteContext({id:'1'});
const one = (sql:string) => db.sqlite.prepare(sql).get();
const data='2020-11-07';
beforeEach(()=>{
  mockDentista=false;
  db=createSqliteDb();
  __setMockDb(db.binding);
  db.sqlite.exec(`
    INSERT INTO unidades(id,nome) VALUES (1,'Teste');
    INSERT INTO usuarios(id,nome,email,role) VALUES (1,'Adm','a@test.local','admin'),(2,'Dra. A','b@test.local','executor');
    INSERT INTO usuario_unidades(usuario_id,unidade_id) VALUES (2,1);
    INSERT INTO categorias(id,nome,slug) VALUES (1,'Execução','geral');
    INSERT INTO categoria_roles(categoria_id,role) VALUES (1,'executor');
    INSERT INTO clientes(id,nome) VALUES (1,'Teste');
    INSERT INTO procedimentos(id,nome,valor,categoria_id,comissao_execucao) VALUES(1,'Exemplo',100,1,10);
    INSERT INTO atendimentos(id,cliente_id,unidade_id,status,categoria_id,created_at)
      VALUES(1,1,1,'aguardando_pagamento',1,'2020-11-01T12:00:00Z');
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final,valor_pago,status)
      VALUES(1,1,1,1,100,100,100,'pago');
    INSERT INTO pagamentos(id,atendimento_id,recebido_por_id,valor,metodo,created_at) VALUES(1,1,1,100,'pix','2020-11-02T12:00:00Z');
    INSERT INTO pagamentos_alocacoes(id,pagamento_id,item_atendimento_id,valor_alocado) VALUES(1,1,1,100);
    INSERT INTO anexos_cliente(id,cliente_id,usuario_id,nome_arquivo,tipo_arquivo,caminho,tamanho)
      VALUES(1,1,1,'Termo','application/pdf','termo.pdf',200);
    INSERT INTO termos_atendimento(atendimento_id,documento,usuario_id) VALUES(1,'anexo:1',1);
  `);
});
afterEach(()=>{__resetMocks();db.sqlite.close()});
const enviar=(dia=data,executor=2)=>callRoute(selecionar,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{
  acao_final:'liberar_execucao',destinos:[{item_id:1,destino_status:'fazer_hoje',realizado_em:dia,executor_id:executor}]}},ctx());
const registrar=(descricao='Registro clínico de teste')=>callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[1],descricao}});
const painel=(dia:string)=>callRoute(dashboard,'/api/dashboard/admin',{searchParams:{data_inicio:dia,data_fim:dia}});
const fechar=()=>callRoute(mover,'/api/atendimentos/1',{method:'PUT',body:{status:'finalizado'}},ctx());

test('atendimento antigo quitado exige fila e prontuário do dentista, separa produção, caixa e auditoria',async()=>{
  expect((await enviar()).status).toBe(200);
  expect(one('SELECT status FROM atendimentos').status).toBe('em_execucao');
  expect((await fechar()).status).toBe(409);
  expect((await callRoute(finalizar,'/api/atendimentos/1/finalizar',{method:'POST',body:{motivo_saida:'sem_tratamento'}},ctx())).status).toBe(409);
  expect((await registrar()).status).toBe(403);
  expect((await painel(data)).data).toMatchObject({producaoClinica:[]});
  mockDentista=true;
  const lista=await callRoute(fila,'/api/fila/geral',{searchParams:{executor_id:'2'}},createRouteContext({slug:'geral'}));
  expect(lista.data).toMatchObject({meusProcedimentos:[{id:1,etapa_label:expect.stringContaining('07/11/2020')}]});
  expect((await registrar('')).status).toBe(400);
  expect((await registrar()).status).toBe(201);
  expect((await registrar()).status).toBeGreaterThanOrEqual(400);
  mockDentista=false;
  expect(one('SELECT status FROM atendimentos').status).toBe('finalizado');
  expect(one('SELECT COUNT(*) n, SUM(valor) valor FROM pagamentos')).toEqual({n:1,valor:100});
  expect(one("SELECT COUNT(*) n,SUM(valor_comissao) valor FROM comissoes WHERE tipo='execucao'")).toEqual({n:1,valor:10});
  expect(one('SELECT created_at FROM prontuario_evolucoes').created_at).not.toContain(data);
  expect((await painel(data)).data).toMatchObject({producaoClinica:[{dia:data,quantidade:1,dentista:'Dra. A'}],resumo_operacional:{faturamento_total:0}});
  expect((await painel(getClinicDateKey())).data).toMatchObject({producaoClinica:[]});
  expect((await painel('2020-11-02')).data).toMatchObject({producaoClinica:[],resumo_operacional:{faturamento_total:100}});
});
test('datas inválidas, falta de executor e quitação parcial não liberam',async()=>{
  for(const dia of ['2020-02-31','2099-01-01',getClinicDateKey(),'']) expect((await enviar(dia)).status).toBe(400);
  expect((await enviar(data,0)).status).toBe(400);
  db.sqlite.exec('UPDATE itens_atendimento SET valor_pago=50');
  expect((await enviar()).status).toBe(409);
  expect(one('SELECT status FROM atendimentos').status).toBe('aguardando_pagamento');
});
test('status legado de concluído sem evolução não libera a finalização',async()=>{
  db.sqlite.exec("UPDATE atendimentos SET status='em_execucao'; UPDATE itens_atendimento SET status='concluido'");
  expect((await fechar()).status).toBe(409);
});
test('data informada na fila quando o atendimento já estava em execução',async()=>{
  db.sqlite.exec("UPDATE atendimentos SET status='em_execucao'; UPDATE itens_atendimento SET executor_id=2");
  mockDentista=true;
  const concluir=(dia:string)=>callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[1],descricao:'Registro clínico de teste',realizado_em:dia}});
  expect((await concluir('2099-01-01')).status).toBe(400);
  expect((await concluir(data)).status).toBe(201);
  mockDentista=false;
  expect((await painel(data)).data).toMatchObject({producaoClinica:[{dia:data,quantidade:1}]});
});

test.each([true,false])('procedimento antigo mantém item e pagamento, com etapas %s',async etapas=>{
  if(etapas) db.sqlite.exec(`UPDATE procedimentos SET tem_etapas=1;
    INSERT INTO procedimento_etapas_modelo(procedimento_id,nome,ordem) VALUES (1,'A',0),(1,'B',1);`);
  expect((await enviar()).status).toBe(200);
  expect(one('SELECT COUNT(*) n FROM itens_atendimento').n).toBe(1);
  expect(one('SELECT item_atendimento_id FROM pagamentos_alocacoes').item_atendimento_id).toBe(1);
  mockDentista=true;
  const {PUT}=await import('@/app/api/atendimentos/[id]/itens/[itemId]/route');
  const alterar=(status:string)=>callRoute(PUT,'/api/atendimentos/1/itens/1',{method:'PUT',body:{status}},createRouteContext({id:'1',itemId:'1'}));
  expect((await alterar('executando')).status).toBe(200);
  expect((await alterar('concluido')).status).toBe(400);
  const {POST}=await import('@/app/api/execucao/item/[id]/prontuario/route');
  const salvo=await callRoute(POST,'/api/execucao/item/1/prontuario',{method:'POST',body:{descricao:'Registro de teste anterior'}},ctx());
  expect(salvo.status).toBeLessThan(300);
  db.sqlite.exec("UPDATE prontuario_evolucoes SET created_at='2021-01-12T14:00:00Z'");
  expect((await alterar('concluido')).status).toBe(200);
  if(etapas){
    expect(one('SELECT COUNT(*) n FROM comissoes').n).toBe(0);
    expect(one("SELECT observacoes FROM agendamentos WHERE status='pendente'").observacoes).toContain('2/2 · B');
  } else expect(one("SELECT created_at FROM comissoes WHERE tipo='execucao'").created_at).toBe('2021-01-12T14:00:00Z');
  expect(one('SELECT concluido_at FROM itens_atendimento').concluido_at).toContain(data);
});

test('competência da execução segue o primeiro prontuário válido, inclusive nos relatórios antigos', async () => {
  const { GET } = await import('@/app/api/comissoes/route');
  const listar = (dia: string, resumo = false) => callRoute(GET, '/api/comissoes', {
    searchParams: { data_inicio: dia, data_fim: dia, resumo: String(resumo) },
  });
  await enviar();
  mockDentista = true;
  expect((await registrar()).status).toBe(201);
  mockDentista = false;
  expect(one("SELECT created_at FROM comissoes WHERE tipo='execucao'"))
    .toEqual(one('SELECT created_at FROM prontuario_evolucoes'));

  // Simula lançamento antigo com data clínica em novembro e registro em dezembro (Fortaleza).
  db.sqlite.exec(`UPDATE comissoes SET created_at='2020-11-07T12:00:00Z';
    UPDATE prontuario_evolucoes SET created_at='2021-01-01T02:30:00Z', updated_at='2021-02-01T15:00:00Z'`);
  const dia = '2020-12-31';
  expect((await listar(data)).data).toMatchObject({ totais: { execucao: 0 } });
  expect((await listar(dia)).data).toMatchObject({ totais: { execucao: 10 } });
  expect((await listar(dia, true)).data).toMatchObject([{ usuario_id: 2, total_execucao: 10 }]);
  expect((await painel(data)).data).toMatchObject({ topExecutores: [], producaoClinica: [{ dia: data }] });
  expect((await painel(dia)).data).toMatchObject({ topExecutores: [{ total: 10 }], producaoClinica: [] });
  db.sqlite.exec("UPDATE prontuario_evolucoes SET descricao = '   '");
  expect((await listar(dia, true)).data).toEqual([]);
  db.sqlite.exec('DELETE FROM prontuario_evolucao_itens');
  expect((await listar(dia)).data).toMatchObject({ comissoes: [] });
  expect((await painel(dia)).data).toMatchObject({ topExecutores: [] });
});

test('caixa desconta execução somente no dia do registro e preserva o saldo ao recalcular', async () => {
  const { obterFechamentoCaixaResponse, fecharFechamentoCaixa } = await import('@/lib/helpers/fechamentoCaixa');
  const caixa = async (dia: string) => (await obterFechamentoCaixaResponse(1, dia, { incluirRecentes: false })).resultado;
  await enviar();
  mockDentista = true;
  expect((await registrar()).status).toBe(201);
  db.sqlite.exec("UPDATE prontuario_evolucoes SET created_at='2021-01-01T02:30:00Z'");
  const clinico = await caixa(data);
  expect(clinico.resumo).toMatchObject({ procedimentos_executados: 1, total_comissao_execucao: 0, total_final: 0 });
  const dia = '2020-12-31';
  const registro = await caixa(dia);
  expect(registro.resumo).toMatchObject({ procedimentos_executados: 0, total_comissao_execucao: 10, total_final: -10 });
  expect(registro.dentistas.find(d => d.usuario_id === 2)).toMatchObject({
    total_dia: 10, comissao_execucao: 10, comissoes_execucao_dia: [{item_id: 1, valor: 10}],
  });
  expect((await caixa(dia)).resumo.total_final).toBe(-10);
  db.sqlite.exec("UPDATE prontuario_evolucoes SET descricao=' '");
  expect((await caixa(dia)).resumo.total_final).toBe(0);
  db.sqlite.exec("UPDATE prontuario_evolucoes SET descricao='Registro válido de teste'");
  const fechado = await fecharFechamentoCaixa({ unidadeId: 1, dataReferencia: dia, usuarioId: 1 });
  expect(fechado.resultado.resumo.total_final).toBe(-10);
  db.sqlite.exec("UPDATE comissoes SET valor_comissao=20 WHERE tipo='execucao'");
  expect((await caixa(dia)).resumo.total_final).toBe(-10);
});

test('busca parcial por nome, telefone e CPF ignora máscaras e respeita a privacidade', async () => {
  const { GET } = await import('@/app/api/clientes/route');
  const buscar = async (busca: string, page = 1) => (await callRoute(GET, '/api/clientes', {
    searchParams: { busca, page: String(page), limit: '1' },
  })).data;
  db.sqlite.exec(`UPDATE clientes SET nome='Marina', telefone='(85) 90000-1111';
    INSERT INTO clientes(id,nome,cpf) VALUES(2,'Zeca','008.500.000-00'), (3,'José',NULL)`);
  expect(await buscar('85')).toMatchObject({total: 2, totalPages: 2, clientes: [{id: 1}]});
  expect(await buscar('85', 2)).toMatchObject({clientes: [{id: 2}]});
  expect(await buscar('85900')).toMatchObject({total: 1, clientes: [{id: 1}]});
  expect(await buscar('8.50')).toMatchObject({total: 1, clientes: [{id: 2}]});
  expect(await buscar('OSE')).toMatchObject({total: 1, clientes: [{id: 3}]});
  expect(await buscar(' arI ')).toMatchObject({total: 1, clientes: [{id: 1}]});
  mockDentista = true;
  expect(await buscar('85')).toMatchObject({total: 0});
});

test('Clientes encontra nomes sem estourar o limite de 50 bytes dos padrões do D1', async () => {
  const { GET } = await import('@/app/api/clientes/route');
  const { buscaCliente } = await import('@/lib/helpers/buscaCliente');
  const completo = 'ÁNA MARÍA DA CONCEIÇÃO DE SOUZA E SILVA DOS SANTOS JUNIOR';
  db.sqlite.prepare('UPDATE clientes SET nome = ?').run(completo);
  for (const termo of ['Ana', 'Maria', 'Conceicao', 'ANA MARIA', completo, 'Ana Maria da Conceicao de Souza e Silva dos Santos Junior']) {
    for (const prefixo of ['', 'c.'] as const) {
      const { sql, params } = buscaCliente(termo, false, prefixo);
      const partes = sql.split('?');
      params.forEach((valor, i) => {
        if (/\b(LIKE|GLOB)\s*$/i.test(partes[i])) expect(Buffer.byteLength(valor)).toBeLessThanOrEqual(50);
      });
      expect(db.sqlite.prepare('SELECT id FROM clientes c WHERE (' + sql + ')').all(...params)).toHaveLength(1);
    }
    const resposta = await callRoute(GET, '/api/clientes', { searchParams: { busca: termo } });
    expect(resposta.data).toMatchObject({ total: 1, clientes: [{ id: 1 }] });
  }
});

const liberarHoje=()=>callRoute(selecionar,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{
  acao_final:'liberar_execucao',destinos:[{item_id:1,destino_status:'fazer_hoje'}]}},ctx());

function abrirHojeSemTermo() {
  db.sqlite.exec("DELETE FROM termos_atendimento; UPDATE atendimentos SET created_at='2026-12-28T03:00:00Z'");
}

test('atendimento novo exige termo mesmo se tudo foi realizado antes do corte',async()=>{
  abrirHojeSemTermo();
  expect((await enviar()).status).toBe(409);
  expect(one('SELECT status FROM atendimentos')).toEqual({status:'aguardando_pagamento'});
});

test('atendimento antigo permite seleção e entrada hoje sem termo ou prontuário fictício',async()=>{
  db.sqlite.exec("DELETE FROM termos_atendimento; UPDATE itens_atendimento SET created_at='2026-12-28T12:00:00Z'");
  expect((await liberarHoje()).status).toBe(200);
  expect((await callRoute(mover,'/api/atendimentos/1',{method:'PUT',body:{status:'em_execucao'}},ctx())).status).toBe(200);
  expect((await fechar()).status).toBe(409);
});

test('misturar retroativo antigo com execução de hoje não dispensa o termo do conjunto',async()=>{
  abrirHojeSemTermo();
  db.sqlite.exec(`
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final,valor_pago,status)
    VALUES(2,1,1,1,100,100,100,'pago')`);
  const resposta=await callRoute(selecionar,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{
    acao_final:'liberar_execucao',destinos:[
      {item_id:1,destino_status:'fazer_hoje',realizado_em:data,executor_id:2},
      {item_id:2,destino_status:'fazer_hoje'}
    ]}},ctx());
  expect(resposta.status).toBe(409);
  expect(resposta.data).toMatchObject({error:expect.stringMatching(/termo/)});
  expect(one('SELECT status FROM atendimentos')).toEqual({status:'aguardando_pagamento'});
});

test('retroativo antes do corte dispensa o termo mas exige fila e prontuário',async()=>{
  db.sqlite.exec('DELETE FROM termos_atendimento');
  expect((await enviar()).status).toBe(200);
  expect((await fechar()).status).toBe(409);
  mockDentista=true;
  expect((await registrar()).status).toBe(201);
  expect(one('SELECT count(*) n FROM termos_atendimento')).toEqual({n:0});
});

test.each([
  ['2026-12-28T02:59:59Z',201],
  ['2026-12-28T03:00:00Z',409],
  ['2026-12-27',201],
  ['2026-12-28',409],
  ['sem-data',409],
] as const)('abertura %s com entrada e procedimento novos',async(abertura,status)=>{
  db.sqlite.exec("DELETE FROM termos_atendimento; UPDATE itens_atendimento SET executor_id=2,status='executando',created_at='2026-12-28T11:00:00Z'");
  db.sqlite.prepare("UPDATE atendimentos SET status='em_execucao',liberado_em='2026-12-28T12:00:00Z',created_at=?").run(abertura);
  mockDentista=true;
  expect((await registrar()).status).toBe(status);
});

describe('Termo por atendimento', () => {
  const vincular = async (chave:string) => {
    const { PUT } = await import('@/app/api/atendimentos/[id]/termo/route');
    return callRoute(PUT,'/api/atendimentos/1/termo',{method:'PUT',body:{chave}},ctx());
  };
  beforeEach(abrirHojeSemTermo);
  test('bloqueia as duas entradas sem modificar pagamento ou destinos',async()=>{
    const normal=await callRoute(mover,'/api/atendimentos/1',{method:'PUT',body:{status:'em_execucao'}},ctx());
    expect(normal.data).toMatchObject({error:expect.stringMatching(/termo/)});
    expect((await liberarHoje()).status).toBe(409);
    expect(one('SELECT status FROM atendimentos')).toEqual({status:'aguardando_pagamento'});
    expect(one('SELECT valor_pago FROM itens_atendimento')).toEqual({valor_pago:100});
    expect(one('SELECT count(*) n FROM itens_atendimento_destinos')).toEqual({n:0});
    expect((await vincular('anexo:1')).status).toBe(200);
    expect((await liberarHoje()).status).toBe(200);
  });
  test('atendimento novo em andamento exige vínculo para evolução',async()=>{
    db.sqlite.exec("UPDATE atendimentos SET status='em_execucao'; UPDATE itens_atendimento SET executor_id=2,status='executando'");
    mockDentista=true;
    expect((await registrar()).status).toBe(409);
    expect((await vincular('anexo:1')).status).toBe(403);
    mockDentista=false;
    expect((await vincular('anexo:1')).status).toBe(200);
    mockDentista=true;
    expect((await registrar()).status).toBe(201);
  });
  test('não aceita anexo de outro cliente e revalida o documento na liberação',async()=>{
    db.sqlite.exec("INSERT INTO clientes(id,nome) VALUES(2,'Outro'); UPDATE anexos_cliente SET cliente_id=2");
    expect((await vincular('anexo:1')).status).toBe(409);
    db.sqlite.exec("UPDATE anexos_cliente SET cliente_id=1");
    expect((await vincular('anexo:1')).status).toBe(200);
    db.sqlite.exec('DELETE FROM anexos_cliente');
    expect((await liberarHoje()).status).toBe(409);
  });
  test('só aceita documentos digitais assinados ou concluídos sem recusa', async()=>{
    db.sqlite.exec(`INSERT INTO termos_digitais(id,cliente_id,unidade_id,termo_slug,termo_titulo,signatario_nome,
      placeholders_json,html_renderizado,autentique_document_id,autentique_signature_public_id,autentique_short_link)
      VALUES(1,1,1,'teste','Termo','Teste','{}','texto','a','b','c')`);
    for(const estado of ['criado','visualizado','recusado','assinado','concluido']) {
      db.sqlite.prepare('UPDATE termos_digitais SET status=?').run(estado);
      expect((await vincular('digital:1')).status).toBe(['assinado','concluido'].includes(estado)?200:409);
    }
    const {GET} = await import('@/app/api/atendimentos/[id]/termo/route');
    expect((await callRoute(GET,'/api/atendimentos/1/termo',{},ctx())).data).toMatchObject({
      documentos:expect.arrayContaining([expect.objectContaining({chave:'digital:1',vinculado:1})])
    });
    db.sqlite.exec('UPDATE termos_digitais SET rejected_at=CURRENT_TIMESTAMP');
    expect((await liberarHoje()).status).toBe(409);
  });
});

test('consulta pontual confirma somente a assinatura do paciente e ainda exige o vínculo', async()=>{
  const {POST} = await import('@/app/api/clientes/[id]/termos-digitais/route');
  const {PUT} = await import('@/app/api/atendimentos/[id]/termo/route');
  const {__setMockEnv} = await import('../../__mocks__/opennextjs-cloudflare');
  __setMockEnv({AUTENTIQUE_API_TOKEN:'teste'});
  abrirHojeSemTermo();
  db.sqlite.exec(`
    INSERT INTO termos_digitais(id,cliente_id,unidade_id,termo_slug,termo_titulo,signatario_nome,
      placeholders_json,html_renderizado,autentique_document_id,autentique_signature_public_id,autentique_short_link)
      VALUES(1,1,1,'teste','Termo','Teste','{}','texto','doc','paciente','link')`);
  const consultar = () => callRoute(POST,'/api/clientes/1/termos-digitais',{method:'POST',body:{termo_id:1}},ctx());
  const vincular = () => callRoute(PUT,'/api/atendimentos/1/termo',{method:'PUT',body:{chave:'digital:1'}},ctx());
  const api = jest.spyOn(global,'fetch');
  const assinado = {created_at:'2026-01-01T12:00:00Z'};
  const resposta = (signed:typeof assinado|null) => Response.json({data:{document:{id:'doc',signatures:[
    {public_id:'outro',signed:assinado},{public_id:'paciente',signed,rejected:null},
  ]}}});
  try {
    api.mockResolvedValueOnce(resposta(null)).mockRejectedValueOnce(new Error('indisponível')).mockResolvedValueOnce(resposta(assinado));
    expect((await consultar()).data).toMatchObject({status:'criado'});
    expect((await consultar()).status).toBe(502);
    expect((await vincular()).status).toBe(409);
    expect((await consultar()).data).toMatchObject({status:'assinado'});
    expect((await liberarHoje()).status).toBe(409);
    expect((await vincular()).status).toBe(200);
    expect((await liberarHoje()).status).toBe(200);
  } finally { api.mockRestore(); }
});

describe('Sincronização automática de assinatura',()=>{
  beforeEach(async()=>{
    const {__setMockEnv} = await import('../../__mocks__/opennextjs-cloudflare');
    __setMockEnv({AUTENTIQUE_API_TOKEN:'teste',AUTENTIQUE_WEBHOOK_SECRET:'teste-webhook'});
    abrirHojeSemTermo();
    db.sqlite.exec(`
      INSERT INTO termos_digitais(id,cliente_id,unidade_id,termo_slug,termo_titulo,signatario_nome,
        placeholders_json,html_renderizado,autentique_document_id,autentique_signature_public_id,autentique_short_link)
        VALUES(1,1,1,'teste','Termo','Teste','{}','texto','doc','paciente','link')`);
  });
  test('notificação plana da Autentique atualiza a ficha uma vez e mantém o vínculo manual', async()=>{
    const {POST} = await import('@/app/api/webhooks/autentique/route');
    const {NextRequest} = await import('next/server');
    const {createHmac} = await import('node:crypto');
    const assinatura = '2026-12-28T14:07:15.000Z';
    const notificar = async (public_id:string) => {
      const body = JSON.stringify({event:{id:'evt-'+public_id,type:'signature.accepted',
        data:{object:'signature',public_id,document:'doc',signed:assinatura}}});
      const hmac = createHmac('sha256','teste-webhook').update(body).digest('hex');
      return POST(new NextRequest('https://example.test/api/webhooks/autentique',{
        method:'POST',headers:{'x-autentique-signature':hmac},body,
      }));
    };
    expect((await notificar('outro')).status).toBe(200);
    expect(one('SELECT status FROM termos_digitais').status).toBe('criado');
    expect((await notificar('paciente')).status).toBe(200);
    expect(one('SELECT status, signed_at FROM termos_digitais')).toEqual({status:'assinado',signed_at:assinatura});
    expect(await (await notificar('paciente')).json()).toMatchObject({duplicate:true});
    expect((await liberarHoje()).status).toBe(409);
  });
  test('sem notificação, sincroniza o registro correto e evita repetir consultas entre abas',async()=>{
    const {POST} = await import('@/app/api/clientes/[id]/termos-digitais/route');
    const consultar=()=>callRoute(POST,'/api/clientes/1/termos-digitais',{method:'POST',body:{automatico:true}},ctx());
    const api=jest.spyOn(global,'fetch');
    const resposta=(signed:unknown)=>Response.json({data:{document:{id:'doc',signatures:[{public_id:'paciente',signed,rejected:null}]}}});
    try {
      api.mockResolvedValueOnce(resposta(null)).mockResolvedValueOnce(resposta({created_at:'2026-12-28T14:07:00Z'}));
      await Promise.all([consultar(),consultar()]);
      expect(api).toHaveBeenCalledTimes(1);
      expect(one('SELECT status FROM termos_digitais').status).toBe('criado');
      db.sqlite.exec('UPDATE consultas_assinatura SET proxima=0');
      expect((await consultar()).data).toMatchObject({status:'assinado'});
      await consultar();
      expect(api).toHaveBeenCalledTimes(2);
      expect((await liberarHoje()).status).toBe(409);
    } finally { api.mockRestore(); }
  });
});

test.each([false,true])('etapas anteriores exigem uma evolução por data e preservam a entrega futura, roteiro salvo %s',async salvo=>{
  db.sqlite.exec(`UPDATE procedimentos SET tem_etapas=1;
    INSERT INTO procedimento_etapas_modelo(procedimento_id,nome,ordem) VALUES(1,'Moldagem',1),(1,'Prova',2),(1,'Entrega',3);`);
  if(salvo) db.sqlite.prepare('UPDATE itens_atendimento SET etapas_valores=?').run(JSON.stringify({tratamento:{tipo:'entrega',numero:1,etapas:['Moldagem','Prova','Entrega']}}));
  const liberar=(dia:string,executor_id=2)=>callRoute(selecionar,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{acao_final:'liberar_execucao',destinos:[{
    item_id:1,destino_status:'fazer_hoje',realizado_em:data,executor_id:2,etapa_atual:'Moldagem',seguintes:[{nome:'Prova',dia,executor_id}]}]}},ctx());
  for(const dia of ['','2020-11-01','2020-02-31',getClinicDateKey()]) expect((await liberar(dia)).status).toBe(400);
  expect((await liberar('2020-11-10',999)).status).toBe(400);
  expect((await liberar('2020-11-10')).status).toBe(200);
  mockDentista=true;
  expect((await registrar()).status).toBe(201);
  expect(one('SELECT status FROM atendimentos').status).toBe('em_execucao');
  expect(one('SELECT dia FROM execucoes_anteriores WHERE item_id=2').dia).toBe('2020-11-10');
  expect((await callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[2],descricao:'Prova realizada',avancos:{2:3}}})).status).toBe(400);
  expect((await callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[2],descricao:'Prova realizada'}})).status).toBe(201);
  expect(one("SELECT observacoes FROM agendamentos WHERE status='pendente'").observacoes).toContain('Entrega');
  expect(one('SELECT count(*) n FROM comissoes').n).toBe(0);
  expect(one('SELECT SUM(valor_pago) total FROM itens_atendimento').total).toBe(100);
});

function preverSemData() {
  db.sqlite.exec(`INSERT INTO agendamentos(cliente_id,unidade_id,atendimento_origem_id,item_atendimento_origem_id,procedimento_id,status,pago,valor,valor_pago)
    VALUES(1,1,1,1,1,'pendente',1,100,100),(1,1,1,1,1,'pendente',1,100,100),(1,1,1,NULL,1,'pendente',1,100,100);`);
}
test('execução anterior substitui apenas previsões sem data do mesmo item e mantém etapas futuras',async()=>{
  preverSemData();
  db.sqlite.exec(`UPDATE procedimentos SET tem_etapas=1;
    INSERT INTO procedimento_etapas_modelo(id,procedimento_id,nome,ordem) VALUES(1,1,'Moldagem',1),(2,1,'Entrega',2);
    UPDATE agendamentos SET etapa_modelo_id=id WHERE id<=2;`);
  const result=await enviar();
  expect(result.status).toBe(200);
  expect(one("SELECT count(*) n FROM agendamentos WHERE status='cancelado' AND item_atendimento_origem_id=1").n).toBe(2);
  expect(one('SELECT status FROM agendamentos WHERE id=3').status).toBe('pendente');
  expect(one("SELECT count(*) n FROM prontuario_evolucoes").n).toBe(0);
  expect(one("SELECT count(*) n FROM pagamentos").n).toBe(1);
  mockDentista=true;
  expect((await registrar()).status).toBe(201);
  expect(one("SELECT observacoes FROM agendamentos WHERE id>3 AND status='pendente'").observacoes).toContain('Entrega');
  expect(one('SELECT count(*) n FROM comissoes').n).toBe(0);
});
test.each(["status='agendado',data_agendada='2030-05-01T12:00:00Z'","atendimento_sessao_id=1","unidade_id=NULL"])('impede conflito de agenda sem alterar nenhuma previsão (%s)',async alteracao=>{
  preverSemData();
  db.sqlite.exec('UPDATE agendamentos SET '+alteracao+' WHERE id=2');
  expect((await enviar()).status).toBe(409);
  expect(one('SELECT status FROM agendamentos WHERE id=1').status).toBe('pendente');
  expect(one('SELECT status FROM atendimentos WHERE id=1').status).toBe('aguardando_pagamento');
});

test('um menu por etapa preserva histórico, hoje, agendamento e entrega sem data',async()=>{
  const {retornos}=await import('@/lib/helpers/retornosTratamento');
  db.sqlite.prepare('UPDATE itens_atendimento SET etapas_valores=?').run(JSON.stringify({tratamento:{
    tipo:'entrega',numero:1,etapas:['Moldagem','Prova','Ajuste','Entrega']}}));
  const fases=[
    {nome:'Prova',acao:'fazer_hoje',dia:null,executor_id:2},
    {nome:'Ajuste',acao:'agendar',dia:'2099-02-12T09:30',executor_id:2},
    {nome:'Entrega',acao:'deixar_data_em_aberto',dia:null,executor_id:null}];
  const liberar=()=>callRoute(selecionar,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{acao_final:'liberar_execucao',destinos:[{
    item_id:1,destino_status:'fazer_hoje',realizado_em:data,executor_id:2,etapa_atual:'Moldagem',fases}]}},ctx());
  fases[2].acao='fazer_hoje';
  expect((await liberar()).status).toBe(400);
  fases[2].acao='deixar_data_em_aberto';
  expect((await liberar()).status).toBe(200);
  expect(one('SELECT data_agendada FROM agendamentos').data_agendada).toContain('2099-02-12T12:30');
  mockDentista=true;
  expect((await registrar()).status).toBe(201);
  expect(one('SELECT count(*) n FROM execucoes_anteriores').n).toBe(1);
  expect((await retornos([1])).get(1)?.valido).toBe(0);
  expect((await callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[2],descricao:'Prova realizada hoje'}})).status).toBe(201);
  expect((await retornos([1])).get(1)?.valido).toBe(1);
  expect(one("SELECT count(*) n FROM agendamentos WHERE status='agendado'").n).toBe(1);
  expect(one("SELECT count(*) n FROM comissoes").n).toBe(0);
  expect(JSON.parse(one('SELECT roteiro FROM tratamento_retornos WHERE numero=3').roteiro).tratamento.etapas[3]).toBe('Entrega');
});

test('agendar a primeira etapa e manter a segunda sem data conserva a compra original',async()=>{
  db.sqlite.prepare('UPDATE itens_atendimento SET etapas_valores=?').run(JSON.stringify({tratamento:{
    tipo:'entrega',numero:1,etapas:['Moldagem','Entrega']}}));
  const result=await callRoute(selecionar,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{
    acao_final:'finalizar_continuacao',destinos:[{item_id:1,destino_status:'agendar',data_agendada:'2099-05-02T12:00',etapa_atual:'Moldagem',
      fases:[{nome:'Entrega',acao:'deixar_data_em_aberto',dia:null,executor_id:null}]}]}},ctx());
  expect(result.status).toBe(200);
  expect(one('SELECT count(*) n FROM agendamentos').n).toBe(1);
  expect(one('SELECT item_atendimento_origem_id,status FROM agendamentos')).toEqual({item_atendimento_origem_id:1,status:'agendado'});
  expect(one('SELECT valor_pago FROM itens_atendimento WHERE id=1').valor_pago).toBe(100);
});

test.each([true,false])('dentista salva data ao iniciar e corrige na evolução, com data anterior %s',async (anterior)=>{
  if (anterior) expect((await enviar()).status).toBe(200);
  else db.sqlite.exec("UPDATE atendimentos SET status='em_execucao'; UPDATE itens_atendimento SET executor_id=2");
  const {PUT}=await import('@/app/api/atendimentos/[id]/itens/[itemId]/route');
  const {GET}=await import('@/app/api/execucao/item/[id]/route');
  const iniciar=(dia:string)=>callRoute(PUT,'/api/atendimentos/1/itens/1',
    {method:'PUT',body:{status:'executando',realizado_em:dia}},createRouteContext({id:'1',itemId:'1'}));
  expect((await iniciar(data)).status).toBeGreaterThanOrEqual(400);
  mockDentista=true;
  for (const dia of ['2099-11-07','2020-02-30','']) expect((await iniciar(dia)).status).toBe(400);
  expect((await iniciar('2020-11-08')).status).toBe(200);
  expect((await callRoute(GET,'/api/execucao/item/1',{},ctx())).data).toMatchObject({data_execucao:'2020-11-08',status:'executando'});
  const salvar=()=>callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[1],descricao:'Evolução de teste',realizado_em:'2020-11-09'}});
  expect((await salvar()).status).toBe(201);
  expect((await iniciar(data)).status).toBeGreaterThanOrEqual(400);
  expect(one('SELECT concluido_at FROM itens_atendimento').concluido_at).toContain('2020-11-09');
  if(anterior) expect(one('SELECT dia FROM execucoes_anteriores').dia).toBe(data);
  expect(one('SELECT created_at FROM comissoes').created_at).toBe(one('SELECT created_at FROM prontuario_evolucoes').created_at);
  mockDentista=false;
  expect((await painel('2020-11-09')).data).toMatchObject({producaoClinica:[{dia:'2020-11-09',quantidade:1}]});
});
test('executor pode corrigir a data da recepção para hoje',async()=>{
  await enviar();
  mockDentista=true;
  const hoje=getClinicDateKey();
  const res=await callRoute(evoluir,'/api/execucao/evolucoes',{method:'POST',body:{item_ids:[1],descricao:'Registro clínico de teste',realizado_em:hoje}});
  expect(res.status).toBe(201);
  expect(getClinicDateKey(new Date(one('SELECT concluido_at FROM itens_atendimento').concluido_at))).toBe(hoje);
});

test('conclusão individual mantém a data escolhida no início após recarregar', async()=>{
  await enviar();
  mockDentista=true;
  const {PUT}=await import('@/app/api/atendimentos/[id]/itens/[itemId]/route');
  const alterar=(body:Record<string,string>)=>callRoute(PUT,'/api/atendimentos/1/itens/1',{method:'PUT',body},createRouteContext({id:'1',itemId:'1'}));
  expect((await alterar({status:'executando',realizado_em:'2020-11-08'})).status).toBe(200);
  expect((await alterar({status:'concluido'})).status).toBe(400);
  const {POST}=await import('@/app/api/execucao/item/[id]/prontuario/route');
  const salvo=await callRoute(POST,'/api/execucao/item/1/prontuario',{method:'POST',body:{descricao:'Evolução clínica de teste'}},ctx());
  expect(salvo.status).toBeLessThan(300);
  expect((await alterar({status:'concluido'})).status).toBe(200);
  expect(one('SELECT concluido_at FROM itens_atendimento').concluido_at).toContain('2020-11-08');
});

test.each(['Remoção de Aparelho','REMOÇÃO DE APARELHO AVULSA','LIMPEZA COMPLETA','Limpeza Supra','Manutenção 1','MANUTENÇÃO BÁSICA','Manutenção Autoligado'])('libera avulso %s sem termo e preserva prontuário',async nome=>{
  abrirHojeSemTermo();
  db.sqlite.prepare('UPDATE procedimentos SET nome=?').run(nome);
  expect((await liberarHoje()).status).toBe(200);
  expect((await callRoute(mover,'/api/atendimentos/1',{method:'PUT',body:{status:'em_execucao'}},ctx())).status).toBe(200);
  expect((await fechar()).status).toBe(409);
});

test.each(['Manutenção Semestral','Plano Anual Prime','Pacote Orto Anual','Limpeza + Clareamento'])('mantém termo para %s',async nome=>{
  abrirHojeSemTermo();
  db.sqlite.prepare('UPDATE procedimentos SET nome=?').run(nome);
  expect((await enviar()).status).toBe(409);
});

test('limpeza junto de outro procedimento ativo não libera o conjunto',async()=>{
  abrirHojeSemTermo();
  db.sqlite.exec(`INSERT INTO procedimentos(id,nome,valor,categoria_id) VALUES(2,'Limpeza',100,1);
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final,valor_pago,status)
    VALUES(2,1,2,1,100,100,100,'pago')`);
  const {temTermoOuDispensa}=await import('@/lib/helpers/termoExecucao');
  expect(await temTermoOuDispensa(1)).toBe(false);
  db.sqlite.exec("UPDATE procedimentos SET nome='Manutenção Básica' WHERE id=1");
  expect(await temTermoOuDispensa(1)).toBe(true);
  db.sqlite.prepare('UPDATE itens_atendimento SET etapas_valores=? WHERE id=1')
    .run(JSON.stringify({tratamento:{tipo:'manutencao',raiz:10}}));
  expect(await temTermoOuDispensa(1)).toBe(false);
});

test('remoção avulsa e limpeza completa quitadas passam juntas sem termo, mas a remoção de plano não',async()=>{
  abrirHojeSemTermo();
  const {somenteAvulsos}=await import('@/lib/helpers/avulsosTermo');
  const {temTermoOuDispensa}=await import('@/lib/helpers/termoExecucao');
  const itens=[{procedimento_nome:'Remoção de Aparelho'},{procedimento_nome:'Limpeza Completa'}];
  db.sqlite.exec(`UPDATE procedimentos SET nome='Remoção de Aparelho' WHERE id=1;
    INSERT INTO procedimentos(id,nome,valor,categoria_id) VALUES(2,'Limpeza Completa',100,1);
    INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final,valor_pago,status)
      VALUES(2,1,2,1,100,100,100,'pago')`);
  const plano=JSON.stringify({tratamento:{tipo:'manutencao',raiz:10}});
  db.sqlite.prepare('UPDATE itens_atendimento SET etapas_valores=? WHERE id=1').run(plano);
  expect(somenteAvulsos([{...itens[0],etapas_valores:plano},itens[1]])).toBe(false);
  expect(await temTermoOuDispensa(1)).toBe(false);
  db.sqlite.exec('UPDATE itens_atendimento SET etapas_valores=NULL WHERE id=1');
  expect(somenteAvulsos(itens)).toBe(true);
  expect(await temTermoOuDispensa(1)).toBe(true);
  expect((await callRoute(mover,'/api/atendimentos/1',{method:'PUT',body:{status:'em_execucao'}},ctx())).status).toBe(200);
});

function reservaAntiga() {
  db.sqlite.exec(`INSERT INTO agendamentos(cliente_id,unidade_id,atendimento_origem_id,item_atendimento_origem_id,procedimento_id,status,data_agendada,pago,valor,valor_pago)
    VALUES(1,1,1,1,1,'agendado','2020-09-03T03:00:00Z',1,100,100);
    INSERT INTO itens_atendimento_destinos(atendimento_id,item_atendimento_id,destino_status,data_agendada)
      VALUES(1,1,'agendar','2020-09-03T03:00:00Z');`);
}

test('realização anterior substitui a reserva vencida do próprio item sem lançar evolução ou pagamento',async()=>{
  reservaAntiga();
  expect((await enviar()).status).toBe(200);
  expect(one('SELECT status FROM agendamentos').status).toBe('cancelado');
  expect(one('SELECT dia FROM execucoes_anteriores').dia).toBe(data);
  expect(one('SELECT status FROM atendimentos').status).toBe('em_execucao');
  expect(one('SELECT count(*) n FROM prontuario_evolucoes').n).toBe(0);
  expect(one('SELECT count(*) n FROM pagamentos').n).toBe(1);
  expect((await fechar()).status).toBe(409);
});

test('agenda vencida com sessão já aberta não pode ser substituída',async()=>{
  reservaAntiga();
  db.sqlite.exec('UPDATE agendamentos SET atendimento_sessao_id=1');
  expect((await enviar()).status).toBe(409);
  expect(one('SELECT status FROM agendamentos').status).toBe('agendado');
});

test('mantém agenda antiga e destino concluído enquanto outro item segue à fila',async()=>{
  reservaAntiga();
  db.sqlite.exec(`INSERT INTO itens_atendimento(id,atendimento_id,procedimento_id,criado_por_id,valor,valor_final,valor_pago,status)
    VALUES(2,1,1,1,70,70,70,'pago'),(3,1,1,1,50,50,50,'concluido');
    INSERT INTO itens_atendimento_destinos(atendimento_id,item_atendimento_id,destino_status) VALUES(1,3,'fazer_hoje');`);
  const executar=(ids:number[])=>callRoute(selecionar,'/api/atendimentos/1/selecionar-hoje',{method:'POST',body:{
    acao_final:'liberar_execucao',manter_agendamentos:ids,destinos:[{item_id:2,destino_status:'fazer_hoje',realizado_em:data,executor_id:2}]}},ctx());
  expect((await executar([3])).status).toBe(409);
  expect((await executar([1])).status).toBe(200);
  expect(one('SELECT count(*) n FROM agendamentos').n).toBe(1);
  expect(one('SELECT status FROM agendamentos').status).toBe('agendado');
  expect(one('SELECT count(*) n FROM itens_atendimento_destinos').n).toBe(3);
  expect(one('SELECT item_id FROM execucoes_anteriores').item_id).toBe(2);
});
