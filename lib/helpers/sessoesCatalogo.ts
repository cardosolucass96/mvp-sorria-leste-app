import { batch, query, queryOne } from '@/lib/db';
import { planosOrto, beneficiosDaSessao, modeloTratamento, nomesComSessoes, type Tratamento } from '@/lib/procedimentos/tratamentos';

// Uma única carga. Não recriar sessões que a equipe editar ou desativar.
export async function preencherSessoes() {
  const existe = await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE type='table' AND name='catalogo_sessoes_v1'");
  if (existe?.name === 'catalogo_sessoes_v1') return preencherPlanos();
  const modelos = nomesComSessoes.map(nome => {
    const t = modeloTratamento(nome)!;
    return { nome, etapas: t.etapas.map((e,i) => t.tipo === 'manutencao' ? e+' '+(i+1) : e) };
  });
  await batch([
    {sql:'CREATE TABLE IF NOT EXISTS catalogo_sessoes_v1 (id INTEGER PRIMARY KEY, aplicado INTEGER NOT NULL)'},
    {sql:'INSERT OR IGNORE INTO catalogo_sessoes_v1 VALUES (1,0)'},
    {sql:`INSERT INTO procedimento_etapas_modelo
        (procedimento_id,nome,valor,comissao_venda,comissao_acrescimo,comissao_execucao,ordem)
      SELECT p.id,e.value,NULL,p.comissao_venda,p.comissao_acrescimo,p.comissao_execucao,e.key
      FROM procedimentos p JOIN json_each(?) m ON p.nome=json_extract(m.value,'$.nome')
      CROSS JOIN json_each(m.value,'$.etapas') e
      WHERE p.ativo=1 AND (SELECT aplicado FROM catalogo_sessoes_v1 WHERE id=1)=0
        AND NOT EXISTS (SELECT 1 FROM procedimento_etapas_modelo s WHERE s.procedimento_id=p.id)`,
      params:[JSON.stringify(modelos)]},
    {sql:`UPDATE procedimentos SET tem_etapas=1 WHERE ativo=1 AND tem_etapas=0
      AND nome IN (SELECT value FROM json_each(?)) AND (SELECT aplicado FROM catalogo_sessoes_v1 WHERE id=1)=0
      AND EXISTS (SELECT 1 FROM procedimento_etapas_modelo s WHERE s.procedimento_id=procedimentos.id)`,
      params:[JSON.stringify(nomesComSessoes)]},
    {sql:'UPDATE catalogo_sessoes_v1 SET aplicado=1 WHERE id=1'},
  ]);
  await preencherPlanos();
}

// Atualização única por procedimento. Preserva IDs, taxas, valores e nomes personalizados.
async function preencherPlanos(){
  if((await queryOne<{name:string}>("SELECT name FROM sqlite_master WHERE name='catalogo_orto_v2'"))?.name==='catalogo_orto_v2') return;
  const procs=await query<{id:number;nome:string}>('SELECT id,nome FROM procedimentos WHERE ativo=1');
  const lote:Parameters<typeof batch>[0]=[
    {sql:'CREATE TABLE IF NOT EXISTS catalogo_orto_v2 (procedimento_id INTEGER PRIMARY KEY)'}
  ];
  for(const proc of procs){
    const plano=Object.keys(planosOrto).find(k=>k.toUpperCase()===proc.nome.trim().toUpperCase());
    if(!plano) continue;
    const t=modeloTratamento(plano)!;
    const antigas=await query<{id:number;nome:string}>('SELECT id,nome FROM procedimento_etapas_modelo WHERE procedimento_id=? ORDER BY ordem,id',[proc.id]);
    const montagem=antigas.find(e=>/^(montagem|instalação)/i.test(e.nome));
    const manutencoes=antigas.filter(e=>e!==montagem);
    const nomes=['Montagem do aparelho',...t.etapas.map((_,i)=>['Manutenção '+(i+1),
      ...beneficiosDaSessao(t,i+1).map(b=>b==='Limpeza'?'Profilaxia':b)].join(' · '))];
    const pendente='NOT EXISTS(SELECT 1 FROM catalogo_orto_v2 WHERE procedimento_id=?)';
    nomes.forEach((nome,idx)=>{
      const atual=idx===0?montagem:manutencoes[idx-1];
      if(atual){
        const padrao=/^Manutenção\s*\d*$/i.test(atual.nome.trim());
        lote.push({sql:`UPDATE procedimento_etapas_modelo SET nome=?,ordem=? WHERE id=? AND procedimento_id=? AND ${pendente}`,
          params:[padrao?nome:atual.nome,idx,atual.id,proc.id,proc.id]});
      } else {
        lote.push({sql:`INSERT INTO procedimento_etapas_modelo
          (procedimento_id,nome,valor,comissao_venda,comissao_acrescimo,comissao_execucao,ordem)
          SELECT id,?,NULL,comissao_venda,comissao_acrescimo,CASE WHEN ?=0 THEN 0 ELSE comissao_execucao END,?
          FROM procedimentos WHERE id=? AND ${pendente}`,params:[nome,idx,idx,proc.id,proc.id]});
      }
    });
    lote.push({sql:`UPDATE procedimentos SET tem_etapas=1 WHERE id=? AND ${pendente}`,params:[proc.id,proc.id]},
      {sql:'INSERT OR IGNORE INTO catalogo_orto_v2 VALUES(?)',params:[proc.id]});
  }
  await batch(lote);
}

// A compra preserva as sessões vigentes no momento da inclusão.
export async function tratamentoDoCadastro(proc: {id:number; nome:string}): Promise<Tratamento | null> {
  // O modelo só define as regras especiais de ortodontia e sessões variáveis.
  // A existência da sequência, a ordem e os nomes vêm do cadastro.
  const modelo = modeloTratamento(proc.nome);
  if (modelo) await preencherSessoes();
  const linhas = await query<{nome:string}>(`SELECT e.nome FROM procedimento_etapas_modelo e
    JOIN procedimentos p ON p.id=e.procedimento_id WHERE p.id=? AND p.tem_etapas=1 ORDER BY e.ordem,e.id`, [proc.id]);
  if (!linhas.length) {
    // Os nomes importados da tabela antiga não tinham sessões no catálogo.
    if (modelo?.tipo==='manutencao' && /^(plano |pacote anual prime)/i.test(proc.nome.trim())) {
      return {...modelo, etapas:modelo.etapas.map((e,i)=>e+' '+(i+1))};
    }
    return null;
  }

  const etapas = linhas.map(e => e.nome);
  if(modelo?.tipo==='manutencao' && etapas.length>1 &&
     (/^(montagem|instalação)/i.test(etapas[0]) || etapas.length===modelo.etapas.length+1)){
    const [montagem,...mensais]=etapas;
    return {...modelo,montagem,etapas:mensais};
  }
  if (modelo?.tipo === 'manutencao' || (modelo?.tipo === 'variavel' && etapas.length === 1)) {
    return { ...modelo, etapas };
  }
  return { tipo: 'entrega', numero: 1, etapas };
}
