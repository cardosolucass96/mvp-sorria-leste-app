-- =====================================================
-- SCHEMA DO BANCO DE DADOS - SORRIA LESTE MVP
-- =====================================================

-- Tabela de Usuários (Atendente, Avaliador, Executor, Ortodontista)
-- NOTE: `role` é a role primária (display/badge). Autorização real lê de usuario_roles (M2M).
-- O CHECK abaixo NÃO inclui 'ortodontista' — SQLite não faz DROP CONSTRAINT.
-- Um ortodontista puro tem usuarios.role = 'executor' (ou outro válido) e usuario_roles traz 'ortodontista'.
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha TEXT NOT NULL DEFAULT 'Sorria@123',
  role TEXT NOT NULL CHECK (role IN ('atendente', 'avaliador', 'executor', 'admin')),
  ativo INTEGER NOT NULL DEFAULT 1,
  cro TEXT,
  cro_dispensado INTEGER NOT NULL DEFAULT 0 CHECK(cro_dispensado IN (0,1)),
  valor_diaria REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- M2M: roles efetivas do usuário (source of truth de autorização)
CREATE TABLE IF NOT EXISTS usuario_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (usuario_id, role)
);

-- Categorias (filas dinâmicas — ex: Geral, Ortodontia, ...)
CREATE TABLE IF NOT EXISTS categorias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  cor TEXT NOT NULL DEFAULT 'primary',
  icone TEXT NOT NULL DEFAULT 'Activity',
  ativo INTEGER NOT NULL DEFAULT 1,
  ordem INTEGER NOT NULL DEFAULT 0,
  pula_avaliacao INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Roles que atendem cada categoria
CREATE TABLE IF NOT EXISTS categoria_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  categoria_id INTEGER NOT NULL REFERENCES categorias(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (categoria_id, role)
);

-- Termos (templates HTML editáveis por admin)
CREATE TABLE IF NOT EXISTS termos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  titulo TEXT NOT NULL,
  conteudo_html TEXT NOT NULL,
  ativo INTEGER NOT NULL DEFAULT 1,
  permite_autentique INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  updated_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (created_by) REFERENCES usuarios(id),
  FOREIGN KEY (updated_by) REFERENCES usuarios(id)
);
CREATE INDEX IF NOT EXISTS idx_termos_ativo ON termos (ativo);
CREATE INDEX IF NOT EXISTS idx_termos_titulo ON termos (titulo);

CREATE TABLE IF NOT EXISTS termos_digitais (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  unidade_id INTEGER NOT NULL REFERENCES unidades(id),
  termo_id INTEGER REFERENCES termos(id) ON DELETE SET NULL,
  termo_slug TEXT NOT NULL,
  termo_titulo TEXT NOT NULL,
  signatario_nome TEXT NOT NULL,
  signatario_cpf TEXT,
  signatario_email TEXT,
  signatario_telefone TEXT,
  placeholders_json TEXT NOT NULL,
  html_renderizado TEXT NOT NULL,
  autentique_document_id TEXT NOT NULL UNIQUE,
  autentique_signature_public_id TEXT NOT NULL UNIQUE,
  autentique_short_link TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'criado' CHECK (status IN ('criado', 'visualizado', 'assinado', 'recusado', 'concluido')),
  pdf_assinado_url TEXT,
  viewed_at TEXT,
  signed_at TEXT,
  rejected_at TEXT,
  finished_at TEXT,
  created_by INTEGER REFERENCES usuarios(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_termos_digitais_cliente ON termos_digitais (cliente_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_termos_digitais_status ON termos_digitais (status);
CREATE INDEX IF NOT EXISTS idx_termos_digitais_documento ON termos_digitais (autentique_document_id);
CREATE INDEX IF NOT EXISTS idx_termos_digitais_signature ON termos_digitais (autentique_signature_public_id);

CREATE TABLE IF NOT EXISTS autentique_webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  object_id TEXT,
  termo_digital_id INTEGER REFERENCES termos_digitais(id) ON DELETE SET NULL,
  payload_json TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_autentique_webhook_events_type ON autentique_webhook_events (event_type, received_at DESC);

-- Tabela de Clientes (Pacientes)
CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  cpf TEXT UNIQUE,
  telefone TEXT,
  email TEXT,
  data_nascimento TEXT,
  endereco TEXT,
  origem TEXT NOT NULL DEFAULT 'fachada' CHECK (origem IN ('fachada', 'trafego_meta', 'trafego_google', 'organico', 'indicacao')),
  sexo TEXT CHECK (sexo IN ('masculino', 'feminino', 'outro')),
  plano_odontologico TEXT CHECK (plano_odontologico IN ('Clin', 'Prime', 'OdontoArt')),
  observacoes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Catálogo de Procedimentos Odontológicos
CREATE TABLE IF NOT EXISTS procedimentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  descricao TEXT,
  valor REAL NOT NULL DEFAULT 0,
  comissao_venda REAL NOT NULL DEFAULT 4,  -- % comissão da avaliação
  comissao_acrescimo REAL NOT NULL DEFAULT 10, -- % comissão quando item é adicionado durante a execução
  comissao_execucao REAL NOT NULL DEFAULT 0, -- % comissão do executor
  por_dente INTEGER NOT NULL DEFAULT 0, -- 1 se o valor é cobrado por dente
  tem_etapas INTEGER NOT NULL DEFAULT 0, -- 1 se o procedimento tem etapas/sessões distintas
  tem_face INTEGER NOT NULL DEFAULT 0, -- 1 se a seleção de faces do dente é obrigatória (apenas para por_dente)
  categoria_id INTEGER REFERENCES categorias(id),
  categoria_catalogo TEXT,
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Modelo de etapas/sessões de um procedimento
CREATE TABLE IF NOT EXISTS procedimento_etapas_modelo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  procedimento_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  valor REAL,                           -- null = proporcional ao valor total do procedimento
  comissao_venda REAL NOT NULL DEFAULT 4,
  comissao_acrescimo REAL NOT NULL DEFAULT 10,
  comissao_execucao REAL NOT NULL DEFAULT 0,
  ordem INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (procedimento_id) REFERENCES procedimentos(id)
);
CREATE INDEX IF NOT EXISTS idx_proc_etapas_modelo ON procedimento_etapas_modelo(procedimento_id);

-- Atendimentos (Jornada do cliente)
CREATE TABLE IF NOT EXISTS atendimentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL,
  avaliador_id INTEGER, -- Pode ser null até ser atribuído
  liberado_por_id INTEGER, -- Quem liberou para execução
  status TEXT NOT NULL DEFAULT 'triagem'
    CHECK (status IN ('triagem', 'avaliacao', 'aguardando_pagamento', 'em_execucao', 'finalizado', 'encerrado')),
  agendamento_id INTEGER,
  unidade_id INTEGER,
  tipo TEXT NOT NULL DEFAULT 'normal'
    CHECK (tipo IN ('normal','sessao','orto')), -- LEGADO: categoria_id é o novo discriminador de fila
  categoria_id INTEGER REFERENCES categorias(id),
  motivo_saida TEXT,
  observacoes TEXT,
  observacoes_encerramento TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  liberado_em TEXT, -- Data/hora da liberação para execução
  finalizado_at TEXT,
  FOREIGN KEY (cliente_id) REFERENCES clientes(id),
  FOREIGN KEY (avaliador_id) REFERENCES usuarios(id),
  FOREIGN KEY (liberado_por_id) REFERENCES usuarios(id),
  FOREIGN KEY (agendamento_id) REFERENCES agendamentos(id),
  FOREIGN KEY (unidade_id) REFERENCES unidades(id)
);

-- Itens do Atendimento (Procedimentos vinculados)
CREATE TABLE IF NOT EXISTS itens_atendimento (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  atendimento_id INTEGER NOT NULL,
  procedimento_id INTEGER NOT NULL,
  executor_id INTEGER, -- Dentista que vai executar
  criado_por_id INTEGER NOT NULL, -- Quem criou (avaliador ou executor)
  valor REAL NOT NULL, -- Valor efetivo do procedimento (pode ter sido editado pelo atendente)
  valor_original REAL, -- Valor de tabela/orçamento no momento da criação (snapshot); desconto = valor_original - valor
  valor_final REAL, -- Valor final cobrado após desconto; mantemos `valor` espelhado por compatibilidade
  desconto_valor REAL NOT NULL DEFAULT 0,
  desconto_motivo TEXT,
  desconto_aplicado_por_id INTEGER,
  desconto_aplicado_em TEXT,
  valor_pago REAL NOT NULL DEFAULT 0, -- Quanto já foi pago deste procedimento
  dentes TEXT, -- Dentes selecionados (JSON array: ["11", "21", "31"])
  quantidade INTEGER NOT NULL DEFAULT 1, -- Quantidade de dentes (para cálculo do valor)
  group_id TEXT, -- UUID compartilhado entre itens do mesmo procedimento por_dente
  dente_unico TEXT, -- Número do dente individual (ex: "11") quando group_id presente
  origem_agendamento_id INTEGER, -- Qual agendamento originou este item
  etapa_modelo_id INTEGER, -- Etapa específica do procedimento (quando tem_etapas=1 e é uma sessão)
  etapa_label TEXT,        -- Label da(s) etapa(s) desta sessão ex: "Etapa 1" ou "Etapa 1, Etapa 2"
  etapas_valores TEXT,     -- JSON com overrides de valor por etapa_modelo_id
  status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status IN ('pendente', 'pago', 'executando', 'concluido')),
  adicionado_em_execucao INTEGER NOT NULL DEFAULT 0, -- 1 se foi adicionado pelo executor durante a execução (pode ser concluído antes do pagamento)
  observacoes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  concluido_at TEXT,
  FOREIGN KEY (atendimento_id) REFERENCES atendimentos(id),
  FOREIGN KEY (procedimento_id) REFERENCES procedimentos(id),
  FOREIGN KEY (executor_id) REFERENCES usuarios(id),
  FOREIGN KEY (criado_por_id) REFERENCES usuarios(id),
  FOREIGN KEY (desconto_aplicado_por_id) REFERENCES usuarios(id),
  FOREIGN KEY (origem_agendamento_id) REFERENCES agendamentos(id),
  FOREIGN KEY (etapa_modelo_id) REFERENCES procedimento_etapas_modelo(id)
);

-- Grupos de cobrança (1 cobrança operacional pode ter várias formas de pagamento)
CREATE TABLE IF NOT EXISTS pagamentos_grupos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  atendimento_id INTEGER NOT NULL,
  recebido_por_id INTEGER NOT NULL,
  valor_total REAL NOT NULL,
  observacoes TEXT,
  cancelado INTEGER NOT NULL DEFAULT 0,
  motivo_cancelamento TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (atendimento_id) REFERENCES atendimentos(id),
  FOREIGN KEY (recebido_por_id) REFERENCES usuarios(id)
);

CREATE TABLE IF NOT EXISTS formas_pagamento (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unidade_id INTEGER NOT NULL,
  grupo TEXT NOT NULL,
  subgrupo TEXT NOT NULL DEFAULT '',
  metodo_base TEXT NOT NULL CHECK (metodo_base IN ('dinheiro', 'pix', 'cartao_debito', 'cartao_credito', 'crediario', 'afins_sorria')),
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (unidade_id) REFERENCES unidades(id),
  UNIQUE (unidade_id, grupo, subgrupo)
);

CREATE TABLE IF NOT EXISTS formas_pagamento_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  forma_pagamento_id INTEGER NOT NULL,
  taxa_percentual REAL NOT NULL DEFAULT 0,
  taxa_fixa REAL NOT NULL DEFAULT 0,
  vigente_de TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  vigente_ate TEXT,
  alterado_por_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (forma_pagamento_id) REFERENCES formas_pagamento(id) ON DELETE CASCADE,
  FOREIGN KEY (alterado_por_id) REFERENCES usuarios(id)
);

-- Pagamentos
CREATE TABLE IF NOT EXISTS pagamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  atendimento_id INTEGER NOT NULL,
  pagamento_grupo_id INTEGER REFERENCES pagamentos_grupos(id),
  forma_pagamento_id INTEGER REFERENCES formas_pagamento(id),
  recebido_por_id INTEGER NOT NULL,
  valor REAL NOT NULL,
  metodo TEXT NOT NULL CHECK (metodo IN ('dinheiro', 'pix', 'cartao_debito', 'cartao_credito', 'crediario', 'afins_sorria')),
  forma_pagamento_grupo_snapshot TEXT,
  forma_pagamento_subgrupo_snapshot TEXT NOT NULL DEFAULT '',
  taxa_percentual_snapshot REAL,
  taxa_fixa_snapshot REAL,
  valor_taxa REAL,
  valor_liquido REAL,
  observacoes TEXT,
  cancelado INTEGER DEFAULT 0,
  motivo_cancelamento TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (atendimento_id) REFERENCES atendimentos(id),
  FOREIGN KEY (recebido_por_id) REFERENCES usuarios(id)
);

CREATE TABLE IF NOT EXISTS pagamentos_alocacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pagamento_id INTEGER NOT NULL,
  item_atendimento_id INTEGER,
  agendamento_id INTEGER,
  etapa_modelo_id INTEGER,
  valor_alocado REAL NOT NULL,
  criado_por_id INTEGER,
  origem_comissao TEXT CHECK (origem_comissao IN ('avaliacao', 'acrescimo')),
  percentual_comissao REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (pagamento_id) REFERENCES pagamentos(id),
  FOREIGN KEY (item_atendimento_id) REFERENCES itens_atendimento(id),
  FOREIGN KEY (agendamento_id) REFERENCES agendamentos(id),
  FOREIGN KEY (etapa_modelo_id) REFERENCES procedimento_etapas_modelo(id),
  FOREIGN KEY (criado_por_id) REFERENCES usuarios(id)
);

CREATE INDEX IF NOT EXISTS idx_pagamentos_grupos_atendimento ON pagamentos_grupos(atendimento_id);
CREATE INDEX IF NOT EXISTS idx_pagamentos_pagamento_grupo ON pagamentos(pagamento_grupo_id);
CREATE INDEX IF NOT EXISTS idx_formas_pagamento_unidade ON formas_pagamento(unidade_id);
CREATE INDEX IF NOT EXISTS idx_formas_pagamento_ativo ON formas_pagamento(unidade_id, ativo);
CREATE INDEX IF NOT EXISTS idx_formas_pagamento_historico_forma ON formas_pagamento_historico(forma_pagamento_id, vigente_ate, vigente_de);
CREATE INDEX IF NOT EXISTS idx_pagamentos_forma_pagamento_id ON pagamentos(forma_pagamento_id);

CREATE TABLE IF NOT EXISTS itens_atendimento_destinos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  atendimento_id INTEGER NOT NULL,
  item_atendimento_id INTEGER NOT NULL,
  etapa_modelo_id INTEGER,
  destino_status TEXT NOT NULL
    CHECK (destino_status IN ('indefinido', 'fazer_hoje', 'agendar', 'pago_sem_data', 'nao_pago_sem_data')),
  data_agendada TEXT,
  executor_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (item_atendimento_id, etapa_modelo_id),
  FOREIGN KEY (atendimento_id) REFERENCES atendimentos(id),
  FOREIGN KEY (item_atendimento_id) REFERENCES itens_atendimento(id),
  FOREIGN KEY (etapa_modelo_id) REFERENCES procedimento_etapas_modelo(id),
  FOREIGN KEY (executor_id) REFERENCES usuarios(id)
);

-- Comissões (venda nasce no pagamento; execução nasce na conclusão)
CREATE TABLE IF NOT EXISTS comissoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  atendimento_id INTEGER NOT NULL,
  item_atendimento_id INTEGER NOT NULL,
  pagamento_alocacao_id INTEGER,
  usuario_id INTEGER NOT NULL, -- Quem recebe a comissão
  tipo TEXT NOT NULL CHECK (tipo IN ('venda', 'execucao')), -- Tipo de comissão
  origem TEXT NOT NULL DEFAULT 'avaliacao' CHECK (origem IN ('avaliacao', 'acrescimo', 'execucao')), -- Contexto da comissão
  percentual REAL NOT NULL, -- % da comissão aplicada
  valor_base REAL NOT NULL, -- Valor do procedimento
  valor_comissao REAL NOT NULL, -- Valor calculado da comissão
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (atendimento_id) REFERENCES atendimentos(id),
  FOREIGN KEY (item_atendimento_id) REFERENCES itens_atendimento(id),
  FOREIGN KEY (pagamento_alocacao_id) REFERENCES pagamentos_alocacoes(id),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_comissoes_pagamento_alocacao_unq
  ON comissoes(pagamento_alocacao_id)
  WHERE pagamento_alocacao_id IS NOT NULL;

-- Notas de Execução (anotações durante a execução do procedimento)
CREATE TABLE IF NOT EXISTS notas_execucao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_atendimento_id INTEGER NOT NULL,
  usuario_id INTEGER NOT NULL, -- Quem escreveu a nota
  texto TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (item_atendimento_id) REFERENCES itens_atendimento(id),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

-- Anexos de Execução (arquivos/imagens de exames)
CREATE TABLE IF NOT EXISTS anexos_execucao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_atendimento_id INTEGER NOT NULL,
  usuario_id INTEGER NOT NULL, -- Quem fez upload
  nome_arquivo TEXT NOT NULL,
  tipo_arquivo TEXT NOT NULL, -- ex: image/jpeg, application/pdf
  caminho TEXT NOT NULL, -- Caminho no R2 ou local
  tamanho INTEGER NOT NULL, -- Tamanho em bytes
  descricao TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (item_atendimento_id) REFERENCES itens_atendimento(id),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

-- Anexos do Cliente (arquivos vinculados diretamente ao cliente — exames, prontuários externos, etc.)
CREATE TABLE IF NOT EXISTS anexos_cliente (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL,
  usuario_id INTEGER NOT NULL, -- Quem fez upload
  nome_arquivo TEXT NOT NULL,
  tipo_arquivo TEXT NOT NULL, -- ex: image/jpeg, application/pdf
  caminho TEXT NOT NULL, -- Chave no R2
  tamanho INTEGER NOT NULL, -- Tamanho em bytes
  descricao TEXT, -- Observação do atendente sobre o arquivo
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE CASCADE,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

-- Prontuário de Execução legado por item (usado em procedimentos por etapas)
CREATE TABLE IF NOT EXISTS prontuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_atendimento_id INTEGER NOT NULL UNIQUE, -- Um prontuário por item
  usuario_id INTEGER NOT NULL, -- Executor que preencheu
  descricao TEXT NOT NULL, -- Descrição detalhada do procedimento realizado (mínimo 10 caracteres)
  observacoes TEXT, -- Observações adicionais opcionais
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (item_atendimento_id) REFERENCES itens_atendimento(id),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

-- Evoluções clínicas flexíveis.
-- Compatível com prontuarios legado: um texto clínico pode agrupar N itens.
CREATE TABLE IF NOT EXISTS prontuario_evolucoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  atendimento_id INTEGER NOT NULL,
  usuario_id INTEGER NOT NULL,
  descricao TEXT NOT NULL,
  observacoes TEXT,
  legacy_prontuario_id INTEGER UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (atendimento_id) REFERENCES atendimentos(id),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  FOREIGN KEY (legacy_prontuario_id) REFERENCES prontuarios(id)
);
CREATE INDEX IF NOT EXISTS idx_prontuario_evolucoes_atendimento
  ON prontuario_evolucoes(atendimento_id, created_at DESC);

CREATE TABLE IF NOT EXISTS prontuario_evolucao_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evolucao_id INTEGER NOT NULL,
  item_atendimento_id INTEGER NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (evolucao_id) REFERENCES prontuario_evolucoes(id) ON DELETE CASCADE,
  FOREIGN KEY (item_atendimento_id) REFERENCES itens_atendimento(id)
);
CREATE INDEX IF NOT EXISTS idx_prontuario_evolucao_itens_evolucao
  ON prontuario_evolucao_itens(evolucao_id);

-- Sessões futuras agendadas
CREATE TABLE IF NOT EXISTS agendamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL,
  atendimento_origem_id INTEGER,            -- Null para agendamentos avulsos (avaliação)
  item_atendimento_origem_id INTEGER,
  atendimento_sessao_id INTEGER,
  procedimento_id INTEGER,                  -- Null para agendamento de avaliação
  executor_id INTEGER,
  criado_por_id INTEGER,
  tipo TEXT NOT NULL DEFAULT 'procedimento'
    CHECK (tipo IN ('avaliacao','procedimento')),
  status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status IN ('pendente','agendado','realizado','faltou','cancelado')),
  data_agendada TEXT,
  duracao_minutos INTEGER CHECK(duracao_minutos BETWEEN 5 AND 480),
  observacoes TEXT,
  motivo_cancelamento TEXT,
  reagendado_de_id INTEGER,
  etapa_modelo_id INTEGER, -- Etapa específica do procedimento (quando tem_etapas=1)
  pago INTEGER NOT NULL DEFAULT 0, -- 1 se o item já foi pago antes de ser adiado
  valor REAL,
  valor_pago REAL NOT NULL DEFAULT 0,
  unidade_id INTEGER,
  legado_fonte TEXT,
  legado_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (cliente_id) REFERENCES clientes(id),
  FOREIGN KEY (atendimento_origem_id) REFERENCES atendimentos(id),
  FOREIGN KEY (item_atendimento_origem_id) REFERENCES itens_atendimento(id),
  FOREIGN KEY (atendimento_sessao_id) REFERENCES atendimentos(id),
  FOREIGN KEY (procedimento_id) REFERENCES procedimentos(id),
  FOREIGN KEY (executor_id) REFERENCES usuarios(id),
  FOREIGN KEY (criado_por_id) REFERENCES usuarios(id),
  FOREIGN KEY (reagendado_de_id) REFERENCES agendamentos(id),
  FOREIGN KEY (etapa_modelo_id) REFERENCES procedimento_etapas_modelo(id),
  FOREIGN KEY (unidade_id) REFERENCES unidades(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agendamentos_legado_unique
  ON agendamentos(legado_fonte, legado_id)
  WHERE legado_fonte IS NOT NULL AND legado_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_agendamentos_criado_por
  ON agendamentos(criado_por_id);

-- Follow-up operacional da recepção
CREATE TABLE IF NOT EXISTS followup_tarefas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL,
  unidade_id INTEGER NOT NULL,
  responsavel_usuario_id INTEGER NOT NULL,
  criado_por_id INTEGER NOT NULL,
  concluida_por_id INTEGER,
  excluida_por_id INTEGER,
  tipo TEXT NOT NULL CHECK (tipo IN ('orcamento', 'sem_posicao', 'retorno', 'cobranca', 'outro')),
  titulo TEXT NOT NULL,
  descricao TEXT,
  status TEXT NOT NULL DEFAULT 'aberta'
    CHECK (status IN ('aberta', 'concluida')),
  vencimento_em TEXT NOT NULL, -- YYYY-MM-DD HH:MM:SS (horário local)
  nota_conclusao TEXT,
  concluida_em TEXT,
  excluida_em TEXT,
  legado_fonte TEXT,
  legado_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (cliente_id) REFERENCES clientes(id),
  FOREIGN KEY (unidade_id) REFERENCES unidades(id),
  FOREIGN KEY (responsavel_usuario_id) REFERENCES usuarios(id),
  FOREIGN KEY (criado_por_id) REFERENCES usuarios(id),
  FOREIGN KEY (concluida_por_id) REFERENCES usuarios(id),
  FOREIGN KEY (excluida_por_id) REFERENCES usuarios(id)
);

-- Saldo disponível por cliente
CREATE TABLE IF NOT EXISTS saldo_clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL UNIQUE,
  saldo REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (cliente_id) REFERENCES clientes(id)
);

-- Ledger de movimentações do saldo
CREATE TABLE IF NOT EXISTS movimentacoes_saldo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN (
    'credito', 'debito', 'estorno',
    'transferencia_saida', 'transferencia_entrada'
  )),
  valor REAL NOT NULL,
  saldo_anterior REAL NOT NULL,
  saldo_novo REAL NOT NULL,
  pagamento_id INTEGER,
  item_atendimento_id INTEGER,
  atendimento_id INTEGER,
  cliente_destino_id INTEGER,
  observacoes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (cliente_id) REFERENCES clientes(id),
  FOREIGN KEY (pagamento_id) REFERENCES pagamentos(id),
  FOREIGN KEY (item_atendimento_id) REFERENCES itens_atendimento(id),
  FOREIGN KEY (atendimento_id) REFERENCES atendimentos(id),
  FOREIGN KEY (cliente_destino_id) REFERENCES clientes(id)
);

-- Fechamento oficial de caixa por dia/unidade
CREATE TABLE IF NOT EXISTS fechamentos_caixa (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unidade_id INTEGER NOT NULL,
  data_referencia TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberto'
    CHECK (status IN ('aberto', 'fechado')),
  base_json TEXT,
  draft_json TEXT,
  snapshot_json TEXT,
  editado_manual INTEGER NOT NULL DEFAULT 0,
  ajustes_count INTEGER NOT NULL DEFAULT 0,
  fechado_por_id INTEGER,
  fechado_em TEXT,
  updated_by_id INTEGER,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (unidade_id) REFERENCES unidades(id),
  FOREIGN KEY (fechado_por_id) REFERENCES usuarios(id),
  FOREIGN KEY (updated_by_id) REFERENCES usuarios(id)
);

-- Auditoria de ajustes/reaberturas/fechamento do caixa
CREATE TABLE IF NOT EXISTS fechamento_caixa_eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unidade_id INTEGER NOT NULL,
  data_referencia TEXT NOT NULL,
  tipo_evento TEXT NOT NULL
    CHECK (tipo_evento IN ('ajuste', 'fechado', 'reaberto')),
  entidade_tipo TEXT NOT NULL,
  entidade_chave TEXT NOT NULL,
  antes_json TEXT,
  depois_json TEXT,
  motivo TEXT,
  usuario_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (unidade_id) REFERENCES unidades(id),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

-- Vínculos entre clientes
CREATE TABLE IF NOT EXISTS vinculos_clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  cliente_vinculado_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  observacao TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (cliente_id != cliente_vinculado_id)
);

-- Unidades (clínicas)
CREATE TABLE IF NOT EXISTS unidades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  razao_social TEXT,
  cnpj TEXT,
  endereco TEXT,
  telefone TEXT,
  email TEXT,
  responsavel TEXT,
  recibo_rodape TEXT,
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Tabela ponte: usuários <-> unidades (N:N)
CREATE TABLE IF NOT EXISTS usuario_unidades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL,
  unidade_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  FOREIGN KEY (unidade_id) REFERENCES unidades(id),
  UNIQUE(usuario_id, unidade_id)
);

-- Índices para melhor performance
CREATE INDEX IF NOT EXISTS idx_clientes_cpf ON clientes(cpf);
CREATE INDEX IF NOT EXISTS idx_clientes_nome ON clientes(nome);
CREATE INDEX IF NOT EXISTS idx_atendimentos_cliente ON atendimentos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_atendimentos_status ON atendimentos(status);
CREATE INDEX IF NOT EXISTS idx_itens_atendimento ON itens_atendimento(atendimento_id);
CREATE INDEX IF NOT EXISTS idx_itens_executor ON itens_atendimento(executor_id);
CREATE INDEX IF NOT EXISTS idx_itens_group_id ON itens_atendimento(group_id);
CREATE INDEX IF NOT EXISTS idx_pagamentos_atendimento ON pagamentos(atendimento_id);
CREATE INDEX IF NOT EXISTS idx_comissoes_atendimento ON comissoes(atendimento_id);
CREATE INDEX IF NOT EXISTS idx_comissoes_usuario ON comissoes(usuario_id);
CREATE INDEX IF NOT EXISTS idx_comissoes_tipo ON comissoes(tipo);
CREATE INDEX IF NOT EXISTS idx_notas_item ON notas_execucao(item_atendimento_id);
CREATE INDEX IF NOT EXISTS idx_anexos_item ON anexos_execucao(item_atendimento_id);
CREATE INDEX IF NOT EXISTS idx_anexos_cliente ON anexos_cliente(cliente_id);
CREATE INDEX IF NOT EXISTS idx_agendamentos_cliente ON agendamentos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_agendamentos_atendimento ON agendamentos(atendimento_origem_id);
CREATE INDEX IF NOT EXISTS idx_agendamentos_status ON agendamentos(status);
CREATE INDEX IF NOT EXISTS idx_agendamentos_data ON agendamentos(data_agendada);
CREATE INDEX IF NOT EXISTS idx_followup_unidade_status_vencimento
  ON followup_tarefas(unidade_id, status, vencimento_em);
CREATE INDEX IF NOT EXISTS idx_followup_cliente ON followup_tarefas(cliente_id);
CREATE INDEX IF NOT EXISTS idx_followup_responsavel ON followup_tarefas(responsavel_usuario_id);
CREATE INDEX IF NOT EXISTS idx_followup_excluida_em ON followup_tarefas(excluida_em);
CREATE UNIQUE INDEX IF NOT EXISTS idx_followup_legado_unique
  ON followup_tarefas(legado_fonte, legado_id)
  WHERE legado_fonte IS NOT NULL AND legado_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_movimentacoes_cliente ON movimentacoes_saldo(cliente_id);
CREATE INDEX IF NOT EXISTS idx_movimentacoes_tipo ON movimentacoes_saldo(tipo);
CREATE INDEX IF NOT EXISTS idx_movimentacoes_data ON movimentacoes_saldo(created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fechamentos_caixa_unidade_data ON fechamentos_caixa(unidade_id, data_referencia);
CREATE INDEX IF NOT EXISTS idx_fechamentos_caixa_status ON fechamentos_caixa(status);
CREATE INDEX IF NOT EXISTS idx_fechamento_caixa_eventos_unidade_data ON fechamento_caixa_eventos(unidade_id, data_referencia);
CREATE INDEX IF NOT EXISTS idx_fechamento_caixa_eventos_tipo ON fechamento_caixa_eventos(tipo_evento);
CREATE INDEX IF NOT EXISTS idx_vinculos_cliente_id ON vinculos_clientes(cliente_id);
CREATE INDEX IF NOT EXISTS idx_vinculos_cliente_vinculado_id ON vinculos_clientes(cliente_vinculado_id);
CREATE INDEX IF NOT EXISTS idx_usu_unid_usuario ON usuario_unidades(usuario_id);
CREATE INDEX IF NOT EXISTS idx_usu_unid_unidade ON usuario_unidades(unidade_id);
CREATE INDEX IF NOT EXISTS idx_atendimentos_unidade ON atendimentos(unidade_id);
CREATE INDEX IF NOT EXISTS idx_agendamentos_unidade ON agendamentos(unidade_id);
CREATE INDEX IF NOT EXISTS idx_categorias_slug ON categorias(slug);
CREATE INDEX IF NOT EXISTS idx_categorias_ativo ON categorias(ativo);
CREATE INDEX IF NOT EXISTS idx_categoria_roles_cat ON categoria_roles(categoria_id);
CREATE INDEX IF NOT EXISTS idx_categoria_roles_role ON categoria_roles(role);
CREATE INDEX IF NOT EXISTS idx_usuario_roles_usuario ON usuario_roles(usuario_id);
CREATE INDEX IF NOT EXISTS idx_usuario_roles_role ON usuario_roles(role);
CREATE INDEX IF NOT EXISTS idx_procedimentos_categoria ON procedimentos(categoria_id);
CREATE INDEX IF NOT EXISTS idx_atendimentos_categoria ON atendimentos(categoria_id);

CREATE TABLE IF NOT EXISTS google_user_calendar_connections (
  visible_calendar_ids TEXT,
  id TEXT PRIMARY KEY,
  unidade_id INTEGER NOT NULL REFERENCES unidades(id),
  usuario_id INTEGER NOT NULL UNIQUE REFERENCES usuarios(id),
  connected_by INTEGER NOT NULL REFERENCES usuarios(id),
  google_subject TEXT NOT NULL,
  email TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  calendar_name TEXT NOT NULL DEFAULT 'Agenda principal',
  refresh_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected','error','reconnect','disconnecting')),
  default_duration INTEGER NOT NULL DEFAULT 30 CHECK(default_duration BETWEEN 5 AND 480),
  sync_token TEXT,
  sync_page_token TEXT,
  sync_requested INTEGER NOT NULL DEFAULT 1,
  last_sync_at TEXT,
  last_error TEXT,
  lease_owner TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(google_subject,calendar_id)
);
CREATE TABLE IF NOT EXISTS google_user_calendar_oauth_states (
  state_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  unidade_id INTEGER NOT NULL REFERENCES unidades(id),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  owner_id INTEGER NOT NULL REFERENCES usuarios(id),
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS google_user_calendar_channels (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES google_user_calendar_connections(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  resource_id TEXT,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS google_user_channels_connection ON google_user_calendar_channels(connection_id);
CREATE TABLE IF NOT EXISTS google_user_calendar_events (
  connection_id TEXT NOT NULL REFERENCES google_user_calendar_connections(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  start_at TEXT,
  end_at TEXT,
  all_day INTEGER NOT NULL DEFAULT 0,
  recurring INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  etag TEXT,
  payload TEXT NOT NULL,
  PRIMARY KEY(connection_id,event_id)
);
CREATE TABLE IF NOT EXISTS google_user_calendar_links (
  connection_id TEXT NOT NULL REFERENCES google_user_calendar_connections(id) ON DELETE CASCADE,
  agendamento_id INTEGER NOT NULL,
  event_id TEXT NOT NULL,
  etag TEXT,
  pending_write TEXT,
  remote_snapshot TEXT,
  local_snapshot TEXT,
  conflict TEXT,
  PRIMARY KEY(connection_id,agendamento_id),
  UNIQUE(agendamento_id),
  UNIQUE(connection_id,event_id)
);
CREATE TABLE IF NOT EXISTS google_user_calendar_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  connection_id TEXT NOT NULL REFERENCES google_user_calendar_connections(id) ON DELETE CASCADE,
  agendamento_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS google_user_outbox_pending ON google_user_calendar_outbox(connection_id,agendamento_id,id);
CREATE TABLE IF NOT EXISTS google_user_calendar_suppressions (
  agendamento_id INTEGER PRIMARY KEY
);
CREATE TRIGGER IF NOT EXISTS google_user_calendar_agendamento_insert AFTER INSERT ON agendamentos
WHEN NOT EXISTS(SELECT 1 FROM google_user_calendar_suppressions WHERE agendamento_id=NEW.id)
BEGIN
  INSERT INTO google_user_calendar_outbox(connection_id,agendamento_id)
  SELECT id,NEW.id FROM google_user_calendar_connections WHERE usuario_id=NEW.executor_id AND status!='disconnecting';
END;
CREATE TRIGGER IF NOT EXISTS google_user_calendar_agendamento_update AFTER UPDATE OF data_agendada,status,executor_id,cliente_id,duracao_minutos,unidade_id,procedimento_id,observacoes ON agendamentos
WHEN (NEW.data_agendada IS NOT OLD.data_agendada OR NEW.status IS NOT OLD.status
  OR NEW.executor_id IS NOT OLD.executor_id OR NEW.cliente_id IS NOT OLD.cliente_id
  OR NEW.duracao_minutos IS NOT OLD.duracao_minutos OR NEW.unidade_id IS NOT OLD.unidade_id
  OR NEW.procedimento_id IS NOT OLD.procedimento_id OR NEW.observacoes IS NOT OLD.observacoes)
  AND NOT EXISTS(SELECT 1 FROM google_user_calendar_suppressions WHERE agendamento_id=NEW.id)
BEGIN
  INSERT INTO google_user_calendar_outbox(connection_id,agendamento_id)
  SELECT id,NEW.id FROM google_user_calendar_connections WHERE (usuario_id IN (OLD.executor_id,NEW.executor_id) OR id IN (SELECT connection_id FROM google_user_calendar_links WHERE agendamento_id=NEW.id)) AND status!='disconnecting';
END;
CREATE TRIGGER IF NOT EXISTS google_user_calendar_agendamento_delete AFTER DELETE ON agendamentos
BEGIN
  INSERT INTO google_user_calendar_outbox(connection_id,agendamento_id)
  SELECT id,OLD.id FROM google_user_calendar_connections WHERE (usuario_id=OLD.executor_id OR id IN (SELECT connection_id FROM google_user_calendar_links WHERE agendamento_id=OLD.id)) AND status!='disconnecting';
END;

CREATE TABLE IF NOT EXISTS google_user_calendar_archives (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  google_subject TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  calendar_name TEXT NOT NULL DEFAULT 'Agenda principal',
  default_duration INTEGER NOT NULL,
  links TEXT NOT NULL,
  PRIMARY KEY(usuario_id,google_subject)
);

CREATE TRIGGER IF NOT EXISTS google_user_calendar_unidade_update AFTER UPDATE OF nome ON unidades
WHEN NEW.nome IS NOT OLD.nome
BEGIN
  INSERT INTO google_user_calendar_outbox(connection_id,agendamento_id)
  SELECT l.connection_id,l.agendamento_id FROM google_user_calendar_links l
  JOIN google_user_calendar_connections c ON c.id=l.connection_id
  JOIN agendamentos a ON a.id=l.agendamento_id WHERE a.unidade_id=NEW.id AND c.status!='disconnecting';
END;

CREATE TABLE IF NOT EXISTS google_user_calendar_saved_calendars (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  google_subject TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  links TEXT NOT NULL,
  PRIMARY KEY(usuario_id,google_subject,calendar_id)
);
CREATE TRIGGER IF NOT EXISTS google_user_calendar_switch_pending BEFORE UPDATE OF calendar_id ON google_user_calendar_connections
WHEN NEW.calendar_id!=OLD.calendar_id AND EXISTS(SELECT 1 FROM google_user_calendar_outbox WHERE connection_id=OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'calendar_sync_pending');
END;

CREATE TRIGGER IF NOT EXISTS google_user_calendar_procedimento_update AFTER UPDATE OF nome ON procedimentos
WHEN NEW.nome IS NOT OLD.nome
BEGIN
  INSERT INTO google_user_calendar_outbox(connection_id,agendamento_id)
  SELECT l.connection_id,l.agendamento_id FROM google_user_calendar_links l
  JOIN google_user_calendar_connections c ON c.id=l.connection_id
  JOIN agendamentos a ON a.id=l.agendamento_id AND a.executor_id=c.usuario_id
  WHERE a.procedimento_id=NEW.id AND c.status!='disconnecting';
END;
CREATE TABLE IF NOT EXISTS termos_atendimento (
    atendimento_id INTEGER PRIMARY KEY REFERENCES atendimentos(id) ON DELETE CASCADE,
    documento TEXT NOT NULL,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    vinculado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
