// Tipos do banco de dados

export type UserRole = 'admin' | 'atendente' | 'avaliador' | 'executor' | 'ortodontista';

export type AtendimentoStatus =
  | 'triagem'
  | 'avaliacao'
  | 'aguardando_pagamento'
  | 'em_execucao'
  | 'finalizado'
  | 'encerrado';

export type AtendimentoTipo = 'normal' | 'sessao' | 'orto';

export type ItemStatus = 'pendente' | 'pago' | 'executando' | 'concluido';
export type DestinoOperacionalStatus =
  | 'indefinido'
  | 'fazer_hoje'
  | 'agendar'
  | 'pago_sem_data'
  | 'nao_pago_sem_data';

export type MetodoPagamento =
  | 'dinheiro'
  | 'pix'
  | 'cartao_debito'
  | 'cartao_credito'
  | 'crediario'
  | 'afins_sorria';

export interface PagamentoFormaSnapshot {
  forma_pagamento_id: number | null;
  forma_pagamento_grupo_snapshot: string | null;
  forma_pagamento_subgrupo_snapshot: string | null;
  taxa_percentual_snapshot: number | null;
  taxa_fixa_snapshot: number | null;
  valor_taxa: number | null;
  valor_liquido: number | null;
}

export type AgendamentoStatus =
  | 'pendente'    // gerado, sem data definida
  | 'agendado'    // tem data_agendada
  | 'realizado'   // cliente chegou, atendimento_sessao_id preenchido
  | 'faltou'      // não compareceu
  | 'cancelado';

export type FollowupTipo =
  | 'orcamento'
  | 'sem_posicao'
  | 'retorno'
  | 'cobranca'
  | 'outro';

export type FollowupStatus = 'aberta' | 'concluida';

export type MotivoSaida = 'sem_tratamento' | 'tratamento_completo' | 'continuacao';
export type ComissaoOrigem = 'avaliacao' | 'acrescimo' | 'execucao';

export type OrigemCliente = 
  | 'fachada'
  | 'trafego_meta'
  | 'trafego_google'
  | 'organico'
  | 'indicacao';

export interface Usuario {
  cro_dispensado?: number;
  cro?: string | null;
  id: number;
  nome: string;
  email: string;
  role: UserRole;           // Role primária (display/badge). Autorização usa `roles`.
  roles?: UserRole[];       // Todas as roles do usuário (source of truth em usuario_roles)
  valor_diaria?: number;
  ativo: number; // 0 ou 1
  created_at: string;
}

export interface Categoria {
  id: number;
  nome: string;
  slug: string;
  cor: string;
  icone: string;
  ativo: number;
  ordem: number;
  pula_avaliacao: number;
  created_at: string;
}

export interface CategoriaComRoles extends Categoria {
  roles: UserRole[];
}

export interface UsuarioRole {
  id: number;
  usuario_id: number;
  role: UserRole;
  created_at: string;
}

export interface CategoriaRole {
  id: number;
  categoria_id: number;
  role: UserRole;
  created_at: string;
}

export interface Cliente {
  id: number;
  nome: string;
  cpf: string | null;
  telefone: string | null;
  email: string | null;
  data_nascimento: string | null;
  endereco: string | null;
  origem: OrigemCliente;
  sexo: 'masculino' | 'feminino' | 'outro' | null;
  plano_odontologico: 'Clin' | 'Prime' | 'OdontoArt' | null;
  observacoes: string | null;
  created_at: string;
}

export interface Procedimento {
  id: number;
  nome: string;
  descricao: string | null;
  valor: number;
  comissao_venda: number;
  comissao_acrescimo: number;
  comissao_execucao: number;
  por_dente: number; // 0 ou 1 - indica se o valor é cobrado por dente
  tem_etapas: number; // 0 ou 1 - indica se o procedimento tem etapas/sessões distintas
  tem_face: number; // 0 ou 1 - indica se a seleção de faces do dente é obrigatória (apenas para por_dente)
  categoria_id: number | null;
  ativo: number;
  created_at: string;
}

export interface Unidade {
  id: number;
  nome: string;
  razao_social: string | null;
  cnpj: string | null;
  endereco: string | null;
  telefone: string | null;
  email: string | null;
  responsavel: string | null;
  recibo_rodape: string | null;
  ativo: number;
  created_at: string;
}

export interface UsuarioUnidade {
  id: number;
  usuario_id: number;
  unidade_id: number;
  created_at: string;
}

export interface Atendimento {
  id: number;
  cliente_id: number;
  avaliador_id: number | null;
  liberado_por_id: number | null;
  agendamento_id: number | null;
  unidade_id: number;
  status: AtendimentoStatus;
  tipo: AtendimentoTipo;
  categoria_id: number | null;
  motivo_saida: MotivoSaida | null;
  observacoes: string | null;
  created_at: string;
  liberado_em: string | null;
  finalizado_at: string | null;
}

export interface ItemAtendimento {
  id: number;
  atendimento_id: number;
  procedimento_id: number;
  executor_id: number | null;
  criado_por_id: number;
  valor: number;
  valor_original: number | null; // Valor de tabela/orçamento (snapshot); desconto = valor_original - valor
  valor_final: number | null;
  desconto_valor: number;
  desconto_motivo: string | null;
  desconto_aplicado_por_id: number | null;
  desconto_aplicado_em: string | null;
  etapas_valores: string | null; // JSON override por etapa: {"<etapa_modelo_id>": valor}; soma = item.valor
  valor_pago: number;
  dentes: string | null; // JSON array com números dos dentes
  quantidade: number; // Quantidade de dentes
  group_id: string | null; // UUID compartilhado entre itens do mesmo procedimento por_dente
  dente_unico: string | null; // Número do dente individual quando group_id presente
  origem_agendamento_id: number | null;
  etapa_modelo_id: number | null;
  etapa_label: string | null;
  status: ItemStatus;
  adicionado_em_execucao: number; // 1 se foi adicionado pelo executor durante a execução
  observacoes: string | null;
  created_at: string;
  concluido_at: string | null;
  /** 1 quando existe agendamento pendente/agendado originado deste item. */
  possui_agendamento_ativo?: number;
}

export interface Pagamento {
  id: number;
  atendimento_id: number;
  pagamento_grupo_id: number | null;
  recebido_por_id: number;
  valor: number;
  metodo: MetodoPagamento;
  observacoes: string | null;
  cancelado?: number;
  motivo_cancelamento?: string | null;
  created_at: string;
}

export interface PagamentoComSnapshot extends Pagamento, PagamentoFormaSnapshot {}

export interface PagamentoAlocacao {
  id: number;
  pagamento_id: number;
  item_atendimento_id: number | null;
  agendamento_id: number | null;
  etapa_modelo_id: number | null;
  valor_alocado: number;
  created_at: string;
}

export interface ItemAtendimentoDestino {
  id: number;
  atendimento_id: number;
  item_atendimento_id: number;
  etapa_modelo_id: number | null;
  destino_status: DestinoOperacionalStatus;
  data_agendada: string | null;
  executor_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface PagamentoCompleto extends Pagamento {
  recebido_por_nome: string;
}

export interface PagamentoFormaInput {
  metodo?: MetodoPagamento;
  forma_pagamento_id?: number;
  valor: number;
}

export interface FormaPagamento {
  id: number;
  unidade_id: number;
  grupo: string;
  subgrupo: string;
  metodo_base: MetodoPagamento;
  ativo: number;
  created_at: string;
  updated_at: string;
}

export interface FormaPagamentoHistorico {
  id: number;
  forma_pagamento_id: number;
  taxa_percentual: number;
  taxa_fixa: number;
  vigente_de: string; // UTC instant ISO 8601
  vigente_ate: string | null; // UTC instant ISO 8601
  alterado_por_id: number | null;
  created_at: string; // UTC instant ISO 8601
}

export interface FormaPagamentoComTaxa extends FormaPagamento {
  taxa_percentual: number;
  taxa_fixa: number;
  vigente_de: string | null;
  vigente_ate: string | null;
}

export interface FormaPagamentoOption {
  value: string;
  label: string;
  forma_pagamento_id: number;
  grupo: string;
  subgrupo: string;
  metodo_base: MetodoPagamento;
  taxa_percentual: number;
  taxa_fixa: number;
  ativo: number;
}

export interface PagamentoGrupo {
  id: number;
  atendimento_id: number;
  recebido_por_id: number;
  valor_total: number;
  observacoes: string | null;
  cancelado: number;
  motivo_cancelamento: string | null;
  created_at: string;
}

export interface TermoTemplate {
  id: number;
  slug: string;
  titulo: string;
  conteudo_html: string;
  ativo: number;
  permite_autentique?: number | null;
  created_by: number | null;
  updated_by: number | null;
  created_at: string; // UTC instant ISO 8601
  updated_at: string; // UTC instant ISO 8601
}

export type TermoCampoTipo = 'text' | 'textarea' | 'email' | 'tel' | 'cpf' | 'date';
export type TermoCampoSource = 'cliente' | 'unidade' | 'manual';

export interface TermoCampoDraft {
  key: string;
  label: string;
  tipo: TermoCampoTipo;
  value: string;
  required: boolean;
  source: TermoCampoSource;
}

export interface TermoDraft {
  campos: TermoCampoDraft[];
  pendentes: string[];
  placeholdersUsados: string[];
}

export type TermoDigitalStatus = 'criado' | 'visualizado' | 'assinado' | 'recusado' | 'concluido';

export interface TermoDigital {
  id: number;
  cliente_id: number;
  unidade_id: number;
  termo_id: number | null;
  termo_slug: string;
  termo_titulo: string;
  signatario_nome: string;
  signatario_cpf: string | null;
  signatario_email: string | null;
  signatario_telefone: string | null;
  placeholders_json: string;
  html_renderizado: string;
  autentique_document_id: string;
  autentique_signature_public_id: string;
  autentique_short_link: string;
  status: TermoDigitalStatus;
  pdf_assinado_url: string | null;
  viewed_at: string | null;
  signed_at: string | null;
  rejected_at: string | null;
  finished_at: string | null;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

// Tipos com joins para exibição
export interface AtendimentoCompleto extends Atendimento {
  cliente_nome: string;
  avaliador_nome: string | null;
  liberado_por_nome: string | null;
  unidade_nome?: string;
}

export interface ItemAtendimentoCompleto extends ItemAtendimento {
  procedimento_nome: string;
  executor_nome: string | null;
  criado_por_nome: string;
}

export interface Agendamento {
  duracao_minutos?: number | null;
  id: number;
  cliente_id: number;
  atendimento_origem_id: number;
  item_atendimento_origem_id: number | null;
  atendimento_sessao_id: number | null;
  procedimento_id: number | null;
  executor_id: number | null;
  tipo?: 'avaliacao' | 'procedimento';
  status: AgendamentoStatus;
  data_agendada: string | null; // UTC instant ISO 8601; inputs continuam sendo datetime-local da clínica
  observacoes: string | null;
  motivo_cancelamento: string | null;
  reagendado_de_id: number | null;
  etapa_modelo_id: number | null;
  unidade_id: number;
  legado_fonte?: string | null;
  legado_id?: string | null;
  created_at: string; // UTC instant ISO 8601
  updated_at: string; // UTC instant ISO 8601
}

export interface AgendamentoCompleto extends Agendamento {
  cliente_nome: string;
  cliente_telefone: string | null;
  procedimento_nome: string;
  etapa_modelo_nome: string | null;
  executor_nome: string | null;
  dias_desde_criacao: number;
  unidade_nome?: string;
}

export interface FollowupTarefa {
  id: number;
  cliente_id: number;
  unidade_id: number;
  responsavel_usuario_id: number;
  criado_por_id: number;
  concluida_por_id: number | null;
  excluida_por_id: number | null;
  tipo: FollowupTipo;
  titulo: string;
  descricao: string | null;
  status: FollowupStatus;
  vencimento_em: string; // UTC instant ISO 8601; inputs continuam sendo datetime-local da clínica
  nota_conclusao: string | null;
  concluida_em: string | null; // UTC instant ISO 8601
  excluida_em: string | null; // UTC instant ISO 8601
  legado_fonte?: string | null;
  legado_id?: string | null;
  created_at: string; // UTC instant ISO 8601
  updated_at: string; // UTC instant ISO 8601
}

export interface FollowupTarefaCompleta extends FollowupTarefa {
  cliente_nome: string;
  cliente_telefone: string | null;
  responsavel_usuario_nome: string;
  criado_por_nome: string;
  concluida_por_nome: string | null;
}

export interface SaldoCliente {
  id: number;
  cliente_id: number;
  saldo: number;
  updated_at: string;
}

export interface VinculoCliente {
  id: number;
  cliente_id: number;
  cliente_vinculado_id: number;
  observacao: string | null;
  created_at: string;
  // campos do outro cliente (join)
  outro_cliente_id: number;
  outro_cliente_nome: string;
  outro_cliente_cpf: string | null;
  outro_cliente_telefone: string | null;
}

export interface MovimentacaoSaldo {
  id: number;
  cliente_id: number;
  tipo: 'credito' | 'debito' | 'estorno' | 'transferencia_saida' | 'transferencia_entrada';
  valor: number;
  pagamento_id: number | null;
  item_atendimento_id: number | null;
  atendimento_id: number | null;
  cliente_destino_id: number | null;
  observacoes: string | null;
  created_at: string;
}
