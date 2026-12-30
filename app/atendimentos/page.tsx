'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';

import { useAuth } from '@/contexts/AuthContext';
import FalhaConsulta from '@/components/ui/FalhaConsulta';

import { useRef, useState, useEffect, useCallback } from 'react';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import Link from 'next/link';
import { ClipboardList, Clock } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import LoadingState from '@/components/ui/LoadingState';
import Table, { TableColumn } from '@/components/ui/Table';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import ElapsedTime from '@/components/ui/ElapsedTime';
import { StatusBadge, ViewModeToggle } from '@/components/domain';
import { STATUS_CONFIG, STATUS_ORDER } from '@/lib/constants/status';
import { formatarDataHora } from '@/lib/utils/formatters';
import type { AtendimentoStatus } from '@/lib/types';
import usePageTitle from '@/lib/utils/usePageTitle';

interface Atendimento {
  id: number;
  cliente_nome: string;
  cliente_telefone?: string;
  avaliador_nome?: string | null;
  status: AtendimentoStatus;
  created_at: string;
  liberado_em?: string | null;
  total?: number;
  qtd_itens?: number;
  total_coluna?: number;
  procedimentos_resumo?: string | null;
  executores_resumo?: string | null;
}

const OPCOES_PERIODO = [
  { value: 'hoje_ou_fluxo', label: 'Hoje + em fluxo' },
  { value: 'hoje', label: 'Hoje' },
  { value: '7dias', label: 'Últimos 7 dias' },
  { value: '30dias', label: 'Últimos 30 dias' },
];

export default function AtendimentosPage() {
  usePageTitle('Atendimentos');
  const {hasRole} = useAuth();
  const unitFetch = useUnitFetch();
  const [atendimentos, setAtendimentos] = useState<Atendimento[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [viewMode, setViewMode] = useState<'kanban' | 'lista'>('kanban');
  const [busca, setBusca] = useState('');
  const [termo, setTermo] = useState('');
  const requisicao = useRef<AbortController | null>(null);
  useEffect(() => {
    if (busca === termo) return;
    const timer = setTimeout(() => setTermo(busca), 250);
    return () => clearTimeout(timer);
  }, [busca, termo]);
  const [filtroPeriodo, setFiltroPeriodo] = useState('hoje_ou_fluxo');
  const [filtroStatus, setFiltroStatus] = useState<string>('');
  const [ampliando, setAmpliando] = useState<AtendimentoStatus | null>(null);
  const [falhaMais, setFalhaMais] = useState<AtendimentoStatus | null>(null);
  const [consultando, setConsultando] = useState(false);
  const limites = useRef<Partial<Record<AtendimentoStatus, number>>>({});
  const carregarAtendimentos = useCallback(async (coluna?: AtendimentoStatus) => {
    if (!coluna) limites.current = {};
    const proximos = { ...limites.current };
    if (coluna) proximos[coluna] = (proximos[coluna] ?? 16) + 32;
    setConsultando(true);
    setAmpliando(coluna ?? null);
    setFalhaMais(null);
    requisicao.current?.abort();
    const ctrl = new AbortController();
    requisicao.current = ctrl;
    try {
      const params = new URLSearchParams();
      if (filtroPeriodo) params.append('periodo', filtroPeriodo);
      if (termo) params.append('busca', termo);
      if (viewMode === 'kanban') {
        params.set('kanban', '1');
        for (const [status, limite] of Object.entries(proximos)) {
          params.set('mais.' + status, String(limite));
        }
      } else if (filtroStatus) params.append('status', filtroStatus);
      
      const res = await unitFetch(`/api/atendimentos?${params}`, { signal: ctrl.signal });
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (!res.ok || !(Array.isArray(data))) throw new Error('Resposta inválida');
      limites.current = proximos;
      setError('');
      setAtendimentos(data);
    } catch (error) {
      if (ctrl.signal.aborted) return;
      console.error('Erro ao carregar atendimentos:', error);
      if (coluna) setFalhaMais(coluna);
      else setError('Erro ao carregar atendimentos');
    } finally {
      if (!ctrl.signal.aborted) {
        setLoading(false);
        setConsultando(false);
        setAmpliando(null);
      }
    }
  }, [termo, filtroPeriodo, filtroStatus, unitFetch, viewMode]);

  useEffect(() => {
    carregarAtendimentos();
    return () => {
      requisicao.current?.abort();
    };
  }, [carregarAtendimentos]);

  const handleBuscar = (e: React.FormEvent) => {
    e.preventDefault();
    if (termo !== busca) setTermo(busca);
    else carregarAtendimentos();
  };

  const atendimentosPorStatus = STATUS_ORDER.reduce((acc, status) => {
    acc[status] = atendimentos.filter((a) => a.status === status);
    return acc;
  }, {} as Record<AtendimentoStatus, Atendimento[]>);
  const kanbanStatuses = STATUS_ORDER.filter((status) => status !== 'encerrado');

  const totalColuna = (status: AtendimentoStatus) =>
    atendimentosPorStatus[status][0]?.total_coluna ?? atendimentosPorStatus[status].length;
  const total = STATUS_ORDER.reduce((n, status) => n + totalColuna(status), 0);

  const listaColumns: TableColumn<Atendimento>[] = [
    { key: 'id', label: 'ID', render: (a) => `#${a.id}` },
    {
      key: 'cliente', label: 'Cliente',
      render: (a) => (
        <div>
          <div className="font-medium text-foreground">{nomePessoa(a.cliente_nome)}</div>
          <div className="text-sm text-muted">{a.cliente_telefone}</div>
        </div>
      ),
    },
    { key: 'avaliador_nome', label: 'Avaliador', render: (a) => nomePessoa(a.avaliador_nome) || '-' },
    { key: 'status', label: 'Status', align: 'center', render: (a) => <StatusBadge status={a.status} type="atendimento" /> },
    { key: 'created_at', label: 'Criado em', render: (a) => formatarDataHora(a.created_at) },
    { key: 'acoes', label: 'Ações', align: 'right', render: (a) => <Link prefetch={false} href={`/atendimentos/${a.id}`} className="text-info-600 hover:text-info-800 text-sm">Ver detalhes</Link> },
  ];

  if (loading) return <LoadingState />;

  return (
    <div className="space-y-6">

      <PageHeader
        title="Atendimentos"
        icon={<ClipboardList className="w-7 h-7" />}
        description="Pipeline de atendimentos"
        actions={
          <div className="flex flex-wrap gap-2">
            <ViewModeToggle
              options={[
                { key: 'kanban', label: 'Kanban' },
                { key: 'lista', label: 'Lista' },
              ]}
              active={viewMode}
              onChange={(key) => {
                if (key === viewMode) return;
                setLoading(true);
                setViewMode(key as 'kanban' | 'lista');
              }}
            />
            {hasRole(['admin','atendente']) && (
              <Link href="/atendimentos/ortodontia" className="btn btn-secondary">Planos de Ortodontia</Link>
            )}
            <Link href="/atendimentos/novo" className="btn btn-primary">
              + Novo Atendimento
            </Link>
          </div>
        }
      />

      {/* Busca e Filtros */}
      <div className="card">
        <form onSubmit={handleBuscar} className="flex gap-4 items-end flex-wrap">
          <div className="flex-1 min-w-[200px]">
            <Input
              label="Buscar cliente"
              name="busca"
              value={busca}
              onChange={(value) => setBusca(value)}
              placeholder="Nome, CPF ou telefone..."
            />
          </div>
          <div className="min-w-[220px]">
            <Select
              label="Período"
              name="filtroPeriodo"
              value={filtroPeriodo}
              onChange={(value) => setFiltroPeriodo(value)}
              options={OPCOES_PERIODO}
              placeholder="Todos"
            />
          </div>
          {viewMode === 'lista' && (
            <div className="min-w-[180px]">
              <Select
                label="Status"
                name="filtroStatus"
                value={filtroStatus}
                onChange={(value) => setFiltroStatus(value)}
                options={STATUS_ORDER.map((s) => ({ value: s, label: STATUS_CONFIG[s].label }))}
                placeholder="Todos"
              />
            </div>
          )}
          <Button type="submit" variant="secondary">Buscar</Button>
        </form>
      </div>

      {error ? <FalhaConsulta dados="os atendimentos" repetir={() => carregarAtendimentos()} /> : (<>
        {/* Kanban */}
        {viewMode === 'kanban' && (
          <div className="flex gap-4 overflow-x-auto pb-4">
            {kanbanStatuses.map((status) => {
              const cfg = STATUS_CONFIG[status];
              return (
                <div key={status} className="flex-shrink-0 w-72 bg-surface-muted rounded-lg">
                  <div className={`p-3 rounded-t-lg ${cfg.bgCor}`}>
                    <div className="flex justify-between items-center">
                      <h3 className={`font-semibold ${cfg.cor}`}>{cfg.label}</h3>
                      <span className={`text-sm px-2 py-0.5 rounded-full ${cfg.bgCor} ${cfg.cor}`}>
                        {totalColuna(status)}
                      </span>
                    </div>
                  </div>
                  <div className="p-2 space-y-2 max-h-[60vh] overflow-y-auto">
                    {atendimentosPorStatus[status].length === 0 ? (
                      <div className="p-4 text-center text-sm text-muted-foreground">Nenhum atendimento</div>
                    ) : (
                      atendimentosPorStatus[status].map((atendimento) => {
                        const inicioEtapa = atendimento.status === 'em_execucao' && atendimento.liberado_em
                          ? atendimento.liberado_em
                          : atendimento.created_at;
                        return (
                          <Link prefetch={false} key={atendimento.id} href={`/atendimentos/${atendimento.id}`}
                            className="block rounded-lg border border-border bg-card p-3 shadow-sm transition-all hover:bg-accent/35 hover:shadow-md">
                            <div className="font-medium text-foreground mb-1">{nomePessoa(atendimento.cliente_nome)}</div>
                            {atendimento.procedimentos_resumo && (
                              <div className="mb-1 truncate text-xs text-muted-foreground" title={atendimento.procedimentos_resumo}>
                                🦷 {atendimento.procedimentos_resumo}
                              </div>
                            )}
                            {atendimento.executores_resumo && (
                              <div className="text-xs text-muted mb-1 truncate" title={atendimento.executores_resumo}>
                                👤 {atendimento.executores_resumo}
                              </div>
                            )}
                            <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                              <span>#{atendimento.id}</span>
                              <span className="flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                <ElapsedTime inicio={inicioEtapa} />
                              </span>
                            </div>
                          </Link>
                        );
                      })
                    )}
                    {atendimentosPorStatus[status].length < totalColuna(status) && (
                      <div className="py-2 text-center text-sm">
                        {falhaMais === status && <p role="alert">Falha ao carregar. Tente novamente.</p>}
                        <button type="button" className="btn btn-secondary w-full"
                          disabled={consultando || termo !== busca}
                          aria-label={`Carregar mais em ${cfg.label}`}
                          onClick={() => carregarAtendimentos(status)}>
                          {ampliando === status ? 'Carregando…' : 'Carregar mais'}
                          {' '}({atendimentosPorStatus[status].length} de {totalColuna(status)})
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Lista */}
        {viewMode === 'lista' && (
          <Table
            columns={listaColumns}
            data={atendimentos}
            keyExtractor={(a) => a.id}
            emptyMessage="Nenhum atendimento encontrado"
            caption="Atendimentos"
          />
        )}

        <div className="text-sm text-muted">
          Total: {total} atendimento(s)
        </div>
      </>)}
    </div>
  );
}
