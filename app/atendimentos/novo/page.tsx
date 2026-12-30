'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';
import RetornosPagos from '@/components/domain/RetornosPagos';

import FalhaConsulta from '@/components/ui/FalhaConsulta';

import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import { useRouter, useSearchParams } from 'next/navigation';
import { ClipboardList, Search, Calendar, Plus, Trash2 } from 'lucide-react';
import { Alert, LoadingState, PageHeader, Card, Button, Input, Select, SearchInput, Modal } from '@/components/ui';
import { ClienteForm, ClienteFormData } from '@/components/domain';
import usePageTitle from '@/lib/utils/usePageTitle';
import { formatarDataAgendada } from '@/lib/utils/formatters';
import { apiFetch } from '@/lib/utils/apiFetch';
import type { CategoriaComRoles } from '@/lib/types';
import SearchableSelect from '@/components/ui/SearchableSelect';
import { opcoesProcedimentos, type ProcedimentoCatalogo } from '@/lib/procedimentos/catalogo';
import SeletorDentes, { type DenteFaceInput } from '@/components/SeletorDentes';
import { getClinicCalendarDayDifferenceFromStoredUtcInstant } from '@/lib/time';

interface Agendamento {
  id: number;
  procedimento_nome: string;
  etapa_modelo_nome: string | null;
  data_agendada: string | null;
  created_at: string;
  item_atendimento_origem_id: number | null;
  procedimento_por_dente: number;
  procedimento_tem_face: number;
  item_origem_dentes: string | null;
  item_origem_dente_unico: string | null;
}

interface Cliente {
  id: number;
  nome: string;
  cpf: string | null;
  telefone: string | null;
}

interface Usuario {
  id: number;
  nome: string;
  role: string;
  roles?: string[];
  ativo?: number;
}

interface ProcedimentoLite extends ProcedimentoCatalogo {
  valor: number;
  categoria_id: number | null;
  ativo: number;
  por_dente: number;
  tem_face: number;
}

interface ProcedimentoSelecionado {
  procedimentoId: string;
  executorId: string;
  valor: string;
  dentes: DenteFaceInput[];
}

type TipoAtendimento = 'normal' | 'sessao';

function NovoAtendimentoForm() {
  usePageTitle('Novo Atendimento');
  const router = useRouter();
  const searchParams = useSearchParams();
  const unitFetch = useUnitFetch();
  const { user, currentUnidade, hasRole } = useAuth();
  const clienteIdParam = searchParams.get('cliente');

  // Clientes (busca via API)
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [buscaCliente, setBuscaCliente] = useState('');
  const [loadingClientes, setLoadingClientes] = useState(true);

  // Seleções
  const [clienteId, setClienteId] = useState(clienteIdParam || '');
  const [clienteSelecionado, setClienteSelecionado] = useState<Cliente | null>(null);
  const [tipoAtendimento, setTipoAtendimento] = useState<TipoAtendimento>('normal');
  const [categoriaId, setCategoriaId] = useState<string>('');
  const [avaliadorId, setAvaliadorId] = useState('');

  // Campos do fluxo pula_avaliacao (orto-like)
  const [procedimentosSelecionados, setProcedimentosSelecionados] = useState<ProcedimentoSelecionado[]>([
    { procedimentoId: '', executorId: '', valor: '', dentes: [] },
  ]);

  // Dados estáticos
  const [categorias, setCategorias] = useState<CategoriaComRoles[]>([]);
  const [avaliadores, setAvaliadores] = useState<Usuario[]>([]);
  const [procedimentosCategoria, setProcedimentosCategoria] = useState<ProcedimentoLite[]>([]);
  const [executoresCategoria, setExecutoresCategoria] = useState<Usuario[]>([]);
  const [loadingDados, setLoadingDados] = useState(true);

  const categoriaSelecionada = categorias.find(c => String(c.id) === categoriaId) || null;
  const pulaAvaliacao = categoriaSelecionada?.pula_avaliacao === 1;
  // Modal novo cliente
  const [modalNovoCliente, setModalNovoCliente] = useState(false);
  const [savingNovoCliente, setSavingNovoCliente] = useState(false);
  const [erroNovoCliente, setErroNovoCliente] = useState('');

  // Sessão agendada
  const [agendamentos, setAgendamentos] = useState<Agendamento[]>([]);
  const [loadingAgendamentos, setLoadingAgendamentos] = useState(false);
  const [agendamentosSelecionados, setAgendamentosSelecionados] = useState<Agendamento[]>([]);
  const [dentesSessaoPorAgendamento, setDentesSessaoPorAgendamento] = useState<Record<number, DenteFaceInput[]>>({});
  const [confirmandoSessao, setConfirmandoSessao] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [errorSequence, setErrorSequence] = useState(0);
  const errorRef = useRef<HTMLDivElement>(null);

  const mostrarError = useCallback((message: string) => {
    setError(message);
    setErrorSequence((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!error || !errorRef.current) return;

    errorRef.current.scrollIntoView?.({
      behavior: 'smooth',
      block: 'start',
    });
    errorRef.current.focus({ preventScroll: true });
  }, [error, errorSequence]);

  const buscaAtual = useRef(0);
  const [falhaClientes, setFalhaClientes] = useState(false);
  const buscarClientes = useCallback(async (termo: string) => {
    const pedido = ++buscaAtual.current;
    setLoadingClientes(true);
    try {
      const params = new URLSearchParams({ limit: '10', ordem: 'recente' });
      if (termo) params.set('busca', termo);
      const res = await apiFetch(`/api/clientes?${params}`);
      const data = await res.json();
      if (pedido !== buscaAtual.current) return;
      if (!res.ok || !Array.isArray(data?.clientes)) throw new Error('Resposta inválida');
      setFalhaClientes(false);
      setClientes(data.clientes);
    } catch {
      if (pedido === buscaAtual.current) setFalhaClientes(true);
    } finally {
      if (pedido === buscaAtual.current) setLoadingClientes(false);
    }
  }, []);

  // Carga inicial
  useEffect(() => {
    buscarClientes('');

    const carregarDados = async () => {
      try {
        const [resUsuarios, resCategorias] = await Promise.all([
          apiFetch(currentUnidade ? `/api/usuarios?unidade_id=${currentUnidade}` : '/api/usuarios'),
          apiFetch('/api/categorias?ativo=1'),
        ]);

        if (!resUsuarios.ok) {
          throw new Error('Não foi possível carregar os avaliadores');
        }
        if (!resCategorias.ok) {
          throw new Error('Não foi possível carregar as categorias');
        }

        const usuariosData: Usuario[] = await resUsuarios.json();
        setAvaliadores(
          usuariosData.filter((u: Usuario & { roles?: string[] }) => {
            const roles = Array.isArray(u.roles) && u.roles.length > 0 ? u.roles : [u.role];
            return roles.includes('avaliador') && u.ativo !== 0;
          })
        );
        const avaliadoresPrimarios = usuariosData.filter((u) => u.ativo !== 0 && u.role === 'avaliador');
        if (avaliadoresPrimarios.length === 1) {
          setAvaliadorId(String(avaliadoresPrimarios[0].id));
        } else {
          setAvaliadorId('');
        }

        const cats: CategoriaComRoles[] = await resCategorias.json();
        setCategorias(cats);

        const categoriaPadrao = cats.find(c => c.slug === 'geral') ?? cats[0] ?? null;
        if (categoriaPadrao) {
          setCategoriaId(String(categoriaPadrao.id));
        }
      } catch (err) {
        mostrarError(err instanceof Error ? err.message : 'Erro ao carregar dados do formulário');
      } finally {
        setLoadingDados(false);
      }
    };
    carregarDados();
  }, [currentUnidade, buscarClientes, mostrarError]);

  // Na entrada direta, cada procedimento pode ter sua própria categoria.
  useEffect(() => {
    if (!categoriaId || !pulaAvaliacao) {
      setProcedimentosCategoria([]);
      setExecutoresCategoria([]);
      setProcedimentosSelecionados([{ procedimentoId: '', executorId: '', valor: '', dentes: [] }]);
      return;
    }
    (async () => {
      const [resProcs, resExecs] = await Promise.all([
        fetch('/api/procedimentos'),
        fetch('/api/usuarios?roles=executor,ortodontista'),
      ]);
      const procsData: ProcedimentoLite[] = await resProcs.json();
      setProcedimentosCategoria(procsData);
      if (resExecs.ok) {
        const execsData: Usuario[] = await resExecs.json();
        setExecutoresCategoria(
          execsData.filter((u: Usuario & { roles?: string[] }) => {
            const roles = Array.isArray(u.roles) && u.roles.length > 0 ? u.roles : [u.role];
            return roles.includes('executor') || roles.includes('ortodontista');
          })
        );
      }
    })();
  }, [categoriaId, pulaAvaliacao]);

  // Pré-selecionar cliente vindo de ?cliente=
  useEffect(() => {
    if (!clienteIdParam) return;
    fetch(`/api/clientes/${clienteIdParam}`)
      .then((r) => r.json())
      .then((c: Cliente) => { setClienteSelecionado(c); setClienteId(String(c.id)); })
      .catch(() => {});
  }, [clienteIdParam]);

  const handleSelecionarCliente = (c: Cliente) => {
    setClienteId(String(c.id));
    setClienteSelecionado(c);
    setAgendamentosSelecionados([]);
    setDentesSessaoPorAgendamento({});
    if (tipoAtendimento === 'sessao') {
      buscarAgendamentos(c.id);
    }
  };

  const buscarAgendamentos = async (cId: number) => {
    setLoadingAgendamentos(true);
    try {
      const res = await unitFetch(`/api/agendamentos?cliente_id=${cId}&status=pendente,agendado`);
      const data = await res.json();
      setAgendamentos(data.agendamentos ?? data ?? []);
    } finally {
      setLoadingAgendamentos(false);
    }
  };

  const alternarAgendamentoSelecionado = (agendamento: Agendamento) => {
    setAgendamentosSelecionados((current) => {
      const jaSelecionado = current.some((item) => item.id === agendamento.id);
      return jaSelecionado
        ? current.filter((item) => item.id !== agendamento.id)
        : [...current, agendamento];
    });

    if (agendamentosSelecionados.some((item) => item.id === agendamento.id)) {
      setDentesSessaoPorAgendamento((current) => {
        const proximo = { ...current };
        delete proximo[agendamento.id];
        return proximo;
      });
    }
  };

  const atualizarDentesSessao = (agendamentoId: number, dentes: DenteFaceInput[]) => {
    setDentesSessaoPorAgendamento((current) => ({
      ...current,
      [agendamentoId]: dentes,
    }));
  };

  const precisaSelecionarDentesSessao = (agendamento: Agendamento) => (
    agendamento.procedimento_por_dente === 1
    && (
      agendamento.item_atendimento_origem_id == null
      || (!agendamento.item_origem_dentes && !agendamento.item_origem_dente_unico)
    )
  );

  const handleConfirmarSessao = async () => {
    if (agendamentosSelecionados.length === 0) return;

    const dentesPorAgendamento: Record<string, DenteFaceInput[]> = {};
    for (const agendamento of agendamentosSelecionados) {
      if (!precisaSelecionarDentesSessao(agendamento)) continue;

      const dentes = dentesSessaoPorAgendamento[agendamento.id] ?? [];
      if (dentes.length === 0) {
        mostrarError(`Selecione ao menos um dente para ${agendamento.procedimento_nome}`);
        return;
      }
      if (agendamento.item_atendimento_origem_id != null && dentes.length !== 1) {
        mostrarError(`Selecione exatamente um dente para ${agendamento.procedimento_nome}`);
        return;
      }
      if (agendamento.procedimento_tem_face === 1 && dentes.some((item) => item.faces.length === 0)) {
        mostrarError(`Selecione ao menos uma face para cada dente de ${agendamento.procedimento_nome}`);
        return;
      }
      dentesPorAgendamento[String(agendamento.id)] = dentes;
    }

    setConfirmandoSessao(true);
    setError('');
    try {
      const res = await unitFetch(`/api/agendamentos/${agendamentosSelecionados[0].id}/chegou`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          via_agenda:true,
          agendamento_ids: agendamentosSelecionados.map((agendamento) => agendamento.id),
          dentes_por_agendamento: dentesPorAgendamento,
        }),
      });
      const data = await res.json();
      if(res.status===428) throw new Error('Selecione o procedimento em Retornos já pagos e vincule o termo para liberar a execução.');
      if (!res.ok) throw new Error(data.error || 'Erro ao confirmar chegada');
      router.push(`/atendimentos/${data.atendimento_id ?? data.id}`);
    } catch (err) {
      mostrarError(err instanceof Error ? err.message : 'Erro ao confirmar sessão');
      setConfirmandoSessao(false);
    }
  };

  const diasAtras = (dataStr: string) => {
    const diff = getClinicCalendarDayDifferenceFromStoredUtcInstant(dataStr);
    if (diff === null || diff <= 0) return 'Criado hoje';
    if (diff === 1) return 'Criado há 1 dia';
    return `Criado há ${diff} dias`;
  };

  // Criar novo cliente via modal e auto-selecionar
  const handleCriarNovoCliente = async (formData: ClienteFormData) => {
    setErroNovoCliente('');
    setSavingNovoCliente(true);
    try {
      const res = await fetch('/api/clientes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });
      const data = await res.json();
      if (!res.ok) { setErroNovoCliente(data.error || 'Erro ao cadastrar'); return; }
      handleSelecionarCliente(data);
      setModalNovoCliente(false);
    } finally {
      setSavingNovoCliente(false);
    }
  };

  const atualizarProcedimentoSelecionado = (
    index: number,
    changes: Partial<ProcedimentoSelecionado>,
  ) => {
    setProcedimentosSelecionados((current) => current.map((item, itemIndex) => (
      itemIndex === index ? { ...item, ...changes } : item
    )));
  };

  const adicionarProcedimento = () => {
    setProcedimentosSelecionados((current) => [
      ...current,
      { procedimentoId: '', executorId: '', valor: '', dentes: [] },
    ]);
  };

  const removerProcedimento = (index: number) => {
    setProcedimentosSelecionados((current) => (
      current.length > 1 ? current.filter((_, itemIndex) => itemIndex !== index) : current
    ));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clienteId) return;
    if (categorias.length === 0) {
      mostrarError('Nenhuma fila ativa disponível para criar o atendimento');
      return;
    }
    if (!categoriaId) {
      mostrarError('Selecione uma fila');
      return;
    }
    setSaving(true);
    setError('');

    try {
      const payload: Record<string, unknown> = {
        cliente_id: parseInt(clienteId),
        categoria_id: categoriaId ? parseInt(categoriaId) : null,
      };

      if (pulaAvaliacao) {
        const procedimentosValidos = procedimentosSelecionados.filter((item) => item.procedimentoId);
        if (procedimentosValidos.length === 0) {
          mostrarError('Selecione ao menos um procedimento');
          setSaving(false);
          return;
        }

        for (const item of procedimentosValidos) {
          const procedimento = procedimentosCategoria.find((proc) => String(proc.id) === item.procedimentoId);
          if (!procedimento) {
            mostrarError('Selecione um procedimento válido');
            setSaving(false);
            return;
          }
          if (procedimento.por_dente && item.dentes.length === 0) {
            mostrarError(`Selecione ao menos um dente para ${procedimento.nome}`);
            setSaving(false);
            return;
          }
          if (procedimento.por_dente && procedimento.tem_face && item.dentes.some((dente) => dente.faces.length === 0)) {
            mostrarError(`Selecione ao menos uma face para cada dente de ${procedimento.nome}`);
            setSaving(false);
            return;
          }
        }

        payload.procedimentos = procedimentosValidos.map((item) => ({
          procedimento_id: parseInt(item.procedimentoId),
          ...(item.executorId ? { executor_id: parseInt(item.executorId) } : {}),
          ...(item.valor ? { valor: parseFloat(item.valor) } : {}),
          ...(item.dentes.length > 0 ? { dentes: JSON.stringify(item.dentes) } : {}),
        }));
        payload.criado_por_id = user?.id;
      } else {
        payload.avaliador_id = avaliadorId ? parseInt(avaliadorId) : null;
      }

      const res = await unitFetch('/api/atendimentos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao criar atendimento');

      router.push(`/atendimentos/${data.id}`);
    } catch (err) {
      mostrarError(err instanceof Error ? err.message : 'Erro ao criar');
      setSaving(false);
    }
  };

  if (loadingDados) return <LoadingState text="Carregando dados..." />;

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title="Novo Atendimento"
        icon={<ClipboardList className="w-7 h-7" />}
        description="Cadastre um novo atendimento na fila de execução"
        breadcrumb={[
          { label: 'Atendimentos', href: '/atendimentos' },
          { label: 'Novo Atendimento' },
        ]}
      />

      {error && (
        <div ref={errorRef} tabIndex={-1} className="outline-none">
          <Alert type="error" dismissible onDismiss={() => setError('')}>{error}</Alert>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">

        {/* 1 — Cliente */}
        <Card>
          <h2 className="text-lg font-semibold mb-3">1. Cliente</h2>

          {clienteSelecionado ? (
            <div className="flex items-center justify-between rounded-lg border border-primary/35 bg-primary/10 p-3">
              <div>
                <p className="font-medium">{nomePessoa(clienteSelecionado.nome)}</p>
                <p className="text-sm text-muted">{clienteSelecionado.telefone || 'Sem telefone'}</p>
              </div>
              <Button type="button" variant="ghost" size="sm"
                onClick={() => { setClienteSelecionado(null); setClienteId(''); }}>
                Trocar
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <SearchInput
                value={buscaCliente}
                onChange={setBuscaCliente}
                onSearch={buscarClientes}
                placeholder="Buscar por nome, CPF, telefone ou email..."
              />
              <div className="border rounded-lg divide-y max-h-60 overflow-y-auto">
                {loadingClientes ? (
                  <div className="p-4 text-center text-sm text-muted">Buscando...</div>
                ) : falhaClientes ? (
                  <FalhaConsulta dados="os clientes" repetir={() => buscarClientes(buscaCliente)} />
                ) : clientes.length === 0 ? (
                  <div className="p-4 text-center text-sm text-muted">Nenhum cliente encontrado</div>
                ) : (
                  clientes.map((c) => (
                    <button key={c.id} type="button"
                      onClick={() => handleSelecionarCliente(c)}
                      className="w-full flex items-center gap-3 p-3 text-left hover:bg-surface-secondary transition-colors">
                      <div className="flex-1">
                        <p className="font-medium text-sm">{nomePessoa(c.nome)}</p>
                        <p className="text-xs text-muted">
                          {[c.cpf && `CPF: ${c.cpf}`, c.telefone && `Tel: ${c.telefone}`].filter(Boolean).join(' • ')}
                        </p>
                      </div>
                    </button>
                  ))
                )}
              </div>
              <button type="button" onClick={() => setModalNovoCliente(true)}
                className="text-info-600 hover:text-info-800 text-sm">
                + Cadastrar novo cliente
              </button>
            </div>
          )}
        </Card>

        {clienteSelecionado && hasRole?.(['admin','atendente']) &&
          <RetornosPagos key={currentUnidade+'-'+clienteId} cliente={clienteSelecionado.id} nome={nomePessoa(clienteSelecionado.nome)} planos/>}
        {/* 2 — Categoria (fila) */}
        {categorias.length > 0 && (
          <Card>
            <h2 className="text-lg font-semibold mb-3">2. Fila</h2>
            <p className="text-sm text-muted mb-3">Escolha a fila onde o procedimento será executado.</p>
            <Select
              label="Fila"
              name="categoria_id"
              value={categoriaId}
              onChange={setCategoriaId}
              options={categorias.map(c => ({
                value: String(c.id),
                 label: c.nome,
              }))}
              placeholder="-- Selecionar --"
            />
          </Card>
        )}

        {/* 3 — Tipo (apenas se NÃO pula avaliação) */}
        {!pulaAvaliacao && (
        <Card>
          <h2 className="text-lg font-semibold mb-3">3. Tipo de Atendimento</h2>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setTipoAtendimento('normal')}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                tipoAtendimento === 'normal'
                  ? 'border-primary/70 bg-primary/12 shadow-[0_0_0_1px_rgba(234,88,12,0.08)]'
                  : 'border-border hover:border-border/80 hover:bg-surface-secondary/45'
              }`}>
              <Search className="w-5 h-5 mb-1 text-primary-500" aria-hidden="true" />
              <div className="font-semibold text-sm">Avaliação sem agendamento</div>
              <p className="text-xs text-muted mt-1">Cliente chegou sem agendamento</p>
            </button>
            <button type="button" onClick={() => {
              setTipoAtendimento('sessao');
              if (clienteSelecionado) buscarAgendamentos(clienteSelecionado.id);
            }}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                tipoAtendimento === 'sessao'
                  ? 'border-warning-400/80 bg-warning-500/10 shadow-[0_0_0_1px_rgba(245,158,11,0.08)]'
                  : 'border-border hover:border-border/80 hover:bg-surface-secondary/45'
              }`}>
              <Calendar className="w-5 h-5 mb-1 text-warning-500" aria-hidden="true" />
              <div className="font-semibold text-sm">Já agendado</div>
              <p className="text-xs text-muted mt-1">Cliente tem sessão agendada e veio fazer</p>
            </button>
          </div>
        </Card>
        )}

        {/* 4 — Fluxo */}
        {pulaAvaliacao ? (
          <Card>
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <h2 className="text-lg font-semibold">3. Procedimentos e Execução</h2>
                <p className="text-sm text-muted mt-1">Esta fila vai direto para pagamento, sem necessidade de avaliação. Adicione todos os procedimentos que serão feitos hoje.</p>
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={adicionarProcedimento}>
                <Plus className="w-4 h-4" aria-hidden="true" />
                Adicionar
              </Button>
            </div>
            <div className="space-y-4">
              {procedimentosSelecionados.map((item, index) => {
                const procedimento = procedimentosCategoria.find((proc) => String(proc.id) === item.procedimentoId) || null;
                const categoriaProcedimento = categorias.find(c => c.id === (procedimento?.categoria_id ?? Number(categoriaId)));
                const executoresCompativeis = executoresCategoria.filter(usuario => {
                  const roles = [usuario.role, ...(usuario.roles ?? [])];
                  return !categoriaProcedimento?.roles.length || categoriaProcedimento.roles.some(role => roles.includes(role));
                });

                return (
                  <div key={index} className="rounded-lg border border-border p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-semibold">Procedimento {index + 1}</p>
                      {procedimentosSelecionados.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => removerProcedimento(index)}
                          aria-label={`Remover procedimento ${index + 1}`}
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                          Remover
                        </Button>
                      )}
                    </div>
                    <SearchableSelect
                      label="Procedimento"
                      name={`procedimento_id_${index}`}
                      value={item.procedimentoId}
                      onChange={(value) => {
                        const selected = procedimentosCategoria.find((proc) => String(proc.id) === value);
                        atualizarProcedimentoSelecionado(index, {
                          procedimentoId: value,
                          executorId: '',
                          valor: selected ? String(selected.valor) : '',
                          dentes: [],
                        });
                      }}
                      options={opcoesProcedimentos(procedimentosCategoria, (p) => `${p.nome}${categorias.find(c => c.id === p.categoria_id)?.nome ? ` — ${categorias.find(c => c.id === p.categoria_id)?.nome}` : ''}`)}
                      placeholder="-- Selecionar --"
                      searchPlaceholder="Buscar procedimento..."
                      emptyMessage="Nenhum procedimento encontrado"
                      required={procedimentosSelecionados.length === 1 && index === 0}
                    />
                    {item.procedimentoId && (
                      <Input
                        label="Valor (R$)"
                        name={`valor_${index}`}
                        type="number"
                        value={item.valor}
                        onChange={(value) => atualizarProcedimentoSelecionado(index, { valor: value })}
                        placeholder="0,00"
                      />
                    )}
                    {procedimento?.por_dente === 1 && (
                      <div className="rounded-lg border border-border p-3">
                        <p className="mb-2 text-sm font-medium">Dente(s) do procedimento</p>
                        <SeletorDentes
                          valor={item.dentes}
                          onChange={(dentes) => atualizarProcedimentoSelecionado(index, { dentes })}
                          mostrarFaces={procedimento.tem_face === 1}
                          expandidoInicial
                        />
                      </div>
                    )}
                    <Select
                      label="Executor (opcional)"
                      name={`executor_id_${index}`}
                      value={item.executorId}
                      onChange={(value) => atualizarProcedimentoSelecionado(index, { executorId: value })}
                      options={executoresCompativeis.map(u => ({ value: String(u.id), label: nomePessoa(u.nome) }))}
                      placeholder="-- Deixar disponível para qualquer executor --"
                    />
                  </div>
                );
              })}
            </div>
          </Card>
        ) : tipoAtendimento === 'normal' ? (
          <Card>
            <h2 className="text-lg font-semibold mb-1">4. Avaliador</h2>
            <p className="text-sm text-muted mb-3">Pode ser definido depois na fila de avaliação</p>
            <Select label="Avaliador" name="avaliador" value={avaliadorId} onChange={setAvaliadorId}
              options={avaliadores.map((a) => ({ value: String(a.id), label: nomePessoa(a.nome) }))}
              placeholder="-- Definir depois --"
              hint="Se existir um único avaliador com role primária 'avaliador' na unidade, ele entra como padrão. Caso contrário, o sistema usa quem estiver criando."
            />
          </Card>
        ) : (
          <Card className="border-l-4 border-l-warning-500">
            <h2 className="text-lg font-semibold mb-3">4. Agendamento</h2>
            {!clienteSelecionado ? (
              <p className="text-sm text-muted">Selecione o cliente acima para ver os agendamentos pendentes.</p>
            ) : loadingAgendamentos ? (
              <div className="py-4 text-center text-sm text-muted">Buscando agendamentos...</div>
            ) : agendamentos.length === 0 ? (
              <div className="py-4 text-center text-sm text-muted">
                Nenhum agendamento pendente para {nomePessoa(clienteSelecionado.nome)}.
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-muted mb-2">Selecione as sessões que o cliente veio fazer hoje. Você pode selecionar mais de uma:</p>
                <div className="border rounded-lg divide-y max-h-60 overflow-y-auto">
                  {agendamentos.map((ag) => (
                    <button key={ag.id} type="button"
                      onClick={() => alternarAgendamentoSelecionado(ag)}
                      aria-pressed={agendamentosSelecionados.some((item) => item.id === ag.id)}
                      className={`w-full flex items-center justify-between p-3 text-left transition-colors ${
                        agendamentosSelecionados.some((item) => item.id === ag.id)
                          ? 'border-l-4 border-l-warning-500 bg-warning-500/10'
                          : 'hover:bg-surface-secondary/45'
                      }`}>
                      <div>
                        <p className="font-medium text-sm">
                          {ag.procedimento_nome}{ag.etapa_modelo_nome ? <span className="text-muted font-normal"> — {ag.etapa_modelo_nome}</span> : null}
                        </p>
                        <p className="text-xs text-muted">
                          {ag.data_agendada
                            ? formatarDataAgendada(ag.data_agendada)
                            : 'Sem data'}
                          {' • '}{diasAtras(ag.created_at)}
                        </p>
                      </div>
                      {agendamentosSelecionados.some((item) => item.id === ag.id) && (
                        <span className="text-warning-600 text-xs font-medium">Selecionado</span>
                      )}
                    </button>
                  ))}
                </div>
                {agendamentosSelecionados
                  .filter(precisaSelecionarDentesSessao)
                  .map((agendamento) => (
                    <div key={agendamento.id} className="rounded-lg border border-border p-3">
                      <p className="mb-2 text-sm font-medium">
                        Dente(s) de {agendamento.procedimento_nome}
                      </p>
                      <SeletorDentes
                        valor={dentesSessaoPorAgendamento[agendamento.id] ?? []}
                        onChange={(dentes) => atualizarDentesSessao(agendamento.id, dentes)}
                        mostrarFaces={agendamento.procedimento_tem_face === 1}
                        expandidoInicial
                      />
                    </div>
                  ))}
                {agendamentosSelecionados.length > 0 && (
                  <p className="text-sm text-muted">
                    {agendamentosSelecionados.length} procedimento(s) selecionado(s)
                  </p>
                )}
              </div>
            )}
          </Card>
        )}

        {/* Botões */}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" type="button" onClick={() => router.push('/atendimentos')}>
            Cancelar
          </Button>
          {tipoAtendimento === 'sessao' ? (
            <Button type="button"
              onClick={handleConfirmarSessao}
              disabled={agendamentosSelecionados.length === 0 || confirmandoSessao}
              loading={confirmandoSessao}>
              Confirmar Chegada
            </Button>
          ) : (
            <Button type="submit" disabled={!clienteId || saving} loading={saving}>
              Criar Atendimento
            </Button>
          )}
        </div>
      </form>

      {/* Modal: novo cliente */}
      <Modal isOpen={modalNovoCliente} onClose={() => setModalNovoCliente(false)}
        title="Cadastrar Novo Cliente" size="lg">
        <ClienteForm
          onSubmit={handleCriarNovoCliente}
          onCancel={() => setModalNovoCliente(false)}
          loading={savingNovoCliente}
          error={erroNovoCliente}
          submitLabel="Cadastrar e Selecionar"
        />
      </Modal>
    </div>
  );
}

export default function NovoAtendimentoPage() {
  return (
    <Suspense fallback={<LoadingState text="Carregando..." />}>
      <NovoAtendimentoForm />
    </Suspense>
  );
}
