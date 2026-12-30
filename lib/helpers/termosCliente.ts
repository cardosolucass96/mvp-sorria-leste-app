import { nomePessoa } from '@/lib/utils/nomePessoa';
import { termoComDentista } from '@/lib/cro';
import { dentistasTermo } from './dentistasTermo';
import { idadeNoTermo, erroResponsavel, lerResponsavel, type ResponsavelTermo } from './responsavelTermo';
import { formatarCPF } from '@/lib/utils/formatters';
import { queryOne } from '@/lib/db';
import { garantirCamposEmpresaUnidades, UNIDADE_EMPRESA_SELECT } from '@/lib/helpers/unidadesEmpresa';
import { buildTermoContext, buildTermoDraft, normalizeLegacyTermoTemplateHtml, renderTermoTemplate } from '@/lib/helpers/termosPlaceholder';
import { garantirTermosSchema } from '@/lib/helpers/garantirTermosSchema';
import { Cliente, TermoDraft, TermoTemplate, Unidade } from '@/lib/types';

export interface TermoClienteRenderizado {
  cliente: Cliente;
  responsavel: ResponsavelTermo | null;
  erro: string;
  termo: TermoTemplate;
  unidade: Unidade | null;
  context: Record<string, string>;
  html: string;
  draft: TermoDraft;
  placeholdersNaoEncontrados: string[];
  templateNormalizado: string;
}

export async function carregarTermoRenderizadoParaCliente(params: {
  clienteId: string | number;
  slug: string;
  unidadeId: number;
  placeholders?: Record<string, unknown>;
  dentistaId?: unknown;
  responsavel?: unknown;
}): Promise<TermoClienteRenderizado | null> {
  const { clienteId, slug, unidadeId, placeholders } = params;

  const cliente = await queryOne<Cliente>(
    'SELECT * FROM clientes WHERE id = ?',
    [clienteId]
  );

  if (!cliente) return null;
  cliente.nome = nomePessoa(cliente.nome);

  await garantirTermosSchema();
  await garantirCamposEmpresaUnidades();

  const termo = await queryOne<TermoTemplate>(
    'SELECT id, slug, titulo, conteudo_html, ativo, permite_autentique, created_by, updated_by, created_at, updated_at FROM termos WHERE slug = ?',
    [slug]
  );

  if (!termo || termo.ativo !== 1) return null;

  const unidade = await queryOne<Unidade>(
    `SELECT ${UNIDADE_EMPRESA_SELECT} FROM unidades WHERE id = ?`,
    [unidadeId]
  );

  const idade = idadeNoTermo(cliente.data_nascimento);
  const dados = lerResponsavel(params.responsavel);
  let erro = erroResponsavel(idade, dados, cliente.cpf);
  const responsavel = idade !== null && idade < 18 ? dados : null;
  const context = buildTermoContext(cliente, placeholders, unidade);
  if (responsavel) {
    const cadastro = buildTermoContext(cliente, {}, unidade);
    for (const chave of ['cliente_nome','cliente_cpf','cliente_cpf_raw','cliente_data_nascimento','cliente_data_nascimento_iso']) {
      context[chave] = cadastro[chave];
    }
    context.responsavel_nome = dados.nome;
    context.responsavel_cpf = formatarCPF(dados.cpf);
    context.responsavel_relacao = dados.relacao;
  }
  const templateNormalizado = normalizeLegacyTermoTemplateHtml(termo.conteudo_html);
  if (termoComDentista(templateNormalizado)) {
    const id = params.dentistaId;
    const dentista = typeof id==='number' && Number.isSafeInteger(id) && id>0
      ? (await dentistasTermo(unidadeId,id))[0] : undefined;
    if (!dentista?.cro) erro ||= 'Selecione um dentista ativo da unidade com CRO cadastrado.';
    context.profissional_nome = nomePessoa(dentista?.nome ?? '');
    context.profissional_cro = dentista?.cro ?? '';
  }
  const modelo = responsavel ? modeloParaMenor(templateNormalizado) : templateNormalizado;
  const { html, placeholdersNaoEncontrados } = renderTermoTemplate(modelo, context);
  const draft = buildTermoDraft(templateNormalizado, context);

  return {
    cliente,
    responsavel,
    erro,
    termo,
    unidade,
    context,
    html,
    draft,
    placeholdersNaoEncontrados,
    templateNormalizado,
  };
}

// Adaptar apenas a identificação e a assinatura, preservando o conteúdo clínico.
function modeloParaMenor(modelo: string) {
  const cabecalho = '<p>Paciente menor de 18 anos — {{cliente_nome}} · Nascimento {{cliente_data_nascimento}}</p>'
    + '<p>Responsável legal — {{responsavel_nome}} · CPF {{responsavel_cpf}} · Relação com o paciente — {{responsavel_relacao}}</p>';
  let corpo = modelo
    .replace(/\beu,?\s*{{\s*cliente_nome\s*}},\s*na qualidade de paciente ou responsável legal \(pai, mãe ou tutor\) pelo paciente/gi,
      'eu, {{responsavel_nome}}, na qualidade de responsável legal pelo paciente')
    .replace(/\beu,?\s*{{\s*cliente_nome\s*}}(?:, paciente \(ou responsável legal, quando aplicável\))?(, (?:portador\(a\) do )?CPF (?:nº )?{{\s*cliente_cpf\s*}})?/gi,
      'Eu, {{responsavel_nome}}, CPF {{responsavel_cpf}}, representando o paciente {{cliente_nome}}')
    .replace(/(Assinatura(?: e CPF)? (?:do\(a\)|do|da) )paciente(?:\/responsável)?/gi,'$1responsável legal')
    .replace(/Assinatura do Requerente/gi,'Assinatura do responsável legal');
  if (!/Assinatura(?: e CPF)? (?:do\(a\)|do|da) responsável legal/i.test(corpo)) {
    corpo += '<p>________________________________</p><p>(Assinatura do responsável legal)</p>';
  }
  return cabecalho + corpo;
}
