'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';
import { somenteAvulsos } from '@/lib/helpers/avulsosTermo';
import { antesDaObrigatoriedade } from '@/lib/helpers/vigenciaTermo';
import TermoExecucao from '@/components/domain/TermoExecucao';
import { addDaysToClinicDateKey, getClinicDateKey, toClinicDateTimeLocalInput } from '@/lib/time';
import { lerTratamento } from '@/lib/procedimentos/tratamentos';

import TrocarProcedimento from '@/components/domain/TrocarProcedimento';

import { podeOrcar, useOrcamentoAberto } from '@/components/domain/useOrcamentoAberto';

import React, { useEffect, useMemo, useState, use, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import { formatarDataHora, formatarMoeda, nomeProcedimentoItem } from '@/lib/utils/formatters';
import { cn } from '@/lib/utils';
import usePageTitle from '@/lib/utils/usePageTitle';
import { apiFetch } from '@/lib/utils/apiFetch';
import { getExecutorDestinoInicial } from '@/lib/utils/destinoExecutor';
import { getUsuarioRoles, isExecutorDisponivel } from '@/lib/utils/usuariosProfissionais';
import { roundMoney, criarChavesOperacao } from '@/modules/financeiro/public';
import { CORTESIA, nomeCortesia, type FormaDisponivel } from '@/lib/utils/cortesia';
import { buildFormaPagamentoSelectOptions, getFormaPagamentoSnapshotLabel } from '@/lib/utils/formasPagamento';
import type { FormaPagamentoComTaxa, Usuario } from '@/lib/types';
import { useAuth } from '@/contexts/AuthContext';
import CancelarPagamentoDialog, { type PagamentoParaCancelar } from '@/components/domain/CancelarPagamentoDialog';
import Alert from '@/components/ui/Alert';
import LoadingState from '@/components/ui/LoadingState';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  Divider,
  Input,
  Select,
  Textarea,
  useToast,
} from '@/components/ui';

type DestinoStatus = 'fazer_hoje' | 'agendar' | 'pago_sem_data' | 'nao_pago_sem_data';
type DestinoAcao = 'fazer_hoje' | 'agendar' | 'deixar_data_em_aberto';

interface Etapa {
  id: number;
  item_atendimento_id: number;
  nome?: string;
  valor?: number | null;
  valor_pago?: number;
  saldo?: number;
  financeiro_status?: 'nao_pago' | 'parcial' | 'pago';
  destino_status?: string | null;
  data_agendada?: string | null;
  executor_destino_id?: number | null;
}

type Escolha={manter?:boolean;nome:string;acao:DestinoAcao|'anterior';dia:string;dentista:string;hora:string};
function erroEtapas(lista:Escolha[]){
  if(lista[0]?.manter) return '';
  let anterior=true, futuro=false, ultima='';
  for(const e of lista){
    if(e.acao==='anterior'){
      if(!anterior || !e.dia || e.dia<ultima || e.dia>=getClinicDateKey() || !e.dentista) return 'Informe a data anterior a hoje e o dentista de cada etapa realizada, em ordem.';
      ultima=e.dia;
    }else{
      anterior=false;
      if(e.acao==='fazer_hoje' && futuro) return 'Uma etapa de hoje não pode vir depois de uma etapa futura ou sem data.';
      if(e.acao!=='fazer_hoje') futuro=true;
      if(e.acao==='agendar'){
        const quando=e.dia+'T'+(e.hora||'00:00');
        if(!e.dia || e.dia<getClinicDateKey() || quando<ultima) return 'Escolha a data do agendamento respeitando a ordem das etapas.';
        ultima=quando;
      }
    }
  }
  return '';
}
function etapasPendentes(item:ItemAtendimento){
  const t=lerTratamento(item.etapas_valores);
  if(!t) return item.etapa_modelo_id ? [] : (item.etapas??[]).map(e=>e.nome||'Sessão');
  if(t.legado) return [t.etapas[t.numero-1]];
  return t.numero===0 ? [t.montagem||'Montagem do aparelho',...t.etapas] : t.etapas.slice(t.numero-1);
}
interface ItemAtendimento {
  possui_agendamento_ativo?: number;
  quitacao_dinheiro?: string;
  bonus?: {avaliador_id:number;nome:string;valor:number};
  etapa_modelo_id?:number|null;
  etapas_valores?: string | null;
  id: number;
  em_orcamento?: number;
  orcamento_retomavel?: number;
  procedimento_id: number;
  procedimento_nome: string;
  valor: number;
  valor_original: number | null;
  valor_final: number | null;
  valor_pago: number;
  desconto_valor: number;
  desconto_motivo: string | null;
  status: string;
  executor_id: number | null;
  dente_unico: string | null;
  etapas?: Etapa[];
  financeiro_status?: 'nao_pago' | 'parcial' | 'pago';
  saldo?: number;
  destino_status?: string | null;
  destino_data_agendada?: string | null;
  destino_executor_id?: number | null;
}

function getValorBaseDesconto(item: Pick<ItemAtendimento, 'valor' | 'valor_original' | 'valor_final'>): number {
  return Math.max(
    Number(item.valor_original ?? 0),
    Number(item.valor_final ?? 0),
    Number(item.valor ?? 0)
  );
}

interface Pagamento {
  id: number;
  pagamento_grupo_id: number | null;
  valor: number;
  metodo: string;
  forma_pagamento_id: number | null;
  forma_pagamento_grupo_snapshot: string | null;
  forma_pagamento_subgrupo_snapshot: string | null;
  taxa_percentual_snapshot: number | null;
  taxa_fixa_snapshot: number | null;
  valor_taxa: number | null;
  valor_liquido: number | null;
  observacoes: string | null;
  recebido_por_nome?: string;
  cancelado: number;
  motivo_cancelamento: string | null;
  created_at: string;
}

interface PagamentoGrupo {
  id: string;
  pagamento_grupo_id: number | null;
  pagamento_representante_id: number;
  valor_total: number;
  valor_taxa_total: number;
  valor_liquido_total: number;
  observacoes: string | null;
  recebido_por_nome?: string | null;
  cancelado: number;
  motivo_cancelamento: string | null;
  created_at: string;
  formas: Pagamento[];
}

interface FormaPagamentoState {
  id: string;
  forma_pagamento_id: string;
  valor: string;
}

interface Atendimento {
  created_at: string;
  id: number;
  cliente_id: number;
  cliente_nome: string;
  status: string;
  motivo_saida: string | null;
  itens: ItemAtendimento[];
  total: number;
  total_pago: number;
}

interface SelecionarHojeResponse {
  agendamentos_criados: number;
  itens_hoje: number;
  status_final: string;
}

interface ApiErrorResponse {
  error?: string;
}

interface LinhaCobranca {
  marcadoPago: boolean;
  key: string;
  itemId: number;
  etapaModeloId: number | null;
  groupLabel: string;
  label: string;
  valor: number;
  valorPago: number;
  saldo: number;
  financeiroStatus: 'nao_pago' | 'parcial' | 'pago';
  destinoStatus: DestinoAcao;
  dataAgendada: string;
  executorId: string;
}

const DESTINO_OPTIONS = [
  { value: 'deixar_data_em_aberto', label: 'Sem data' },
  { value: 'fazer_hoje', label: 'Fazer hoje' },
  { value: 'agendar', label: 'Agendar para' },
] as const;

function linhaKey(itemId: number, etapaModeloId: number | null) {
  return `${itemId}:${etapaModeloId ?? 'item'}`;
}

function getEtapaModeloId(etapaVirtualId: number, itemId: number) {
  return etapaVirtualId - itemId * 100000;
}

function parseValor(value: string) {
  return Number(value.replace(',', '.'));
}

function criarFormaPagamento(idSuffix: number, formaPagamentoId = ''): FormaPagamentoState {
  return {
    id: `forma-${idSuffix}`,
    forma_pagamento_id: formaPagamentoId,
    valor: '',
  };
}

function getFinanceiroBadge(status: LinhaCobranca['financeiroStatus'], saldo: number) {
  if (saldo <= 0 || status === 'pago') {
    return { color: 'green' as const, label: 'Pago' };
  }
  if (status === 'parcial') {
    return { color: 'amber' as const, label: 'Parcial' };
  }
  return { color: 'gray' as const, label: 'Pendente' };
}

function getOperacaoBadge(status: ItemAtendimento['status']) {
  if (status === 'pendente' || status === 'pago') {
    return null;
  }

  if (status === 'concluido') {
    return { color: 'blue' as const, label: 'Concluído' };
  }

  if (status === 'executando') {
    return { color: 'purple' as const, label: 'Em execução' };
  }

  return null;
}

function calcularValorTaxaPreview(valor: number, forma: FormaPagamentoComTaxa | null | undefined) {
  if (!forma) return 0;
  return roundMoney((valor * Number(forma.taxa_percentual ?? 0)) / 100 + Number(forma.taxa_fixa ?? 0));
}

function calcularValorLiquidoPreview(valor: number, forma: FormaPagamentoComTaxa | null | undefined) {
  return roundMoney(valor - calcularValorTaxaPreview(valor, forma));
}

function getPagamentoLabel(pagamento: {
  metodo: string;
  forma_pagamento_grupo_snapshot?: string | null;
  forma_pagamento_subgrupo_snapshot?: string | null;
}) {
  return getFormaPagamentoSnapshotLabel(pagamento) || pagamento.metodo;
}

function getResumoFinanceiroPartes(pago: number, pendente: number, pendenteLabel = 'Pendente') {
  const partes: string[] = [];
  if (pago > 0) {
    partes.push(`Pago ${formatarMoeda(pago)}`);
  }
  if (pendente > 0) {
    partes.push(`${pendenteLabel} ${formatarMoeda(pendente)}`);
  }
  return partes;
}

function getDestinoOptionsByLinha(linha: LinhaCobranca) {
  if (linha.saldo > 0) {
    return DESTINO_OPTIONS
      .filter((option) => option.value !== 'fazer_hoje'
        && !(linha.marcadoPago && option.value === 'deixar_data_em_aberto'))
      .map((option) => ({ value: option.value, label: option.label }));
  }

  return DESTINO_OPTIONS.map((option) => ({ value: option.value, label: option.label }));
}

function mapDestinoStatusParaAcao(destinoStatus: string | null | undefined, financeiroStatus: LinhaCobranca['financeiroStatus'], saldo: number): DestinoAcao {
  if (destinoStatus === 'fazer_hoje' || destinoStatus === 'agendar') return destinoStatus;
  if (destinoStatus === 'pago_sem_data' || destinoStatus === 'nao_pago_sem_data') {
    return 'deixar_data_em_aberto';
  }
  return saldo > 0 || financeiroStatus === 'nao_pago' || financeiroStatus === 'parcial' ? 'agendar' : 'fazer_hoje';
}

function getDestinoStatusSeguro(linha: LinhaCobranca, status: DestinoAcao): DestinoAcao {
  const options = getDestinoOptionsByLinha(linha);
  if (options.some((option) => option.value === status)) {
    return status;
  }
  return linha.saldo > 0 ? 'agendar' : 'fazer_hoje';
}

function mapAcaoParaDestinoStatus(linha: LinhaCobranca, acao: DestinoAcao): DestinoStatus {
  if (acao === 'deixar_data_em_aberto') {
    return linha.saldo > 0 ? 'nao_pago_sem_data' : 'pago_sem_data';
  }
  if (acao === 'agendar') return 'agendar';
  return 'fazer_hoje';
}

export default function PagamentoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  usePageTitle('Pagamento do Atendimento');
  const { id } = use(params);
  const router = useRouter();
  const unitFetch = useUnitFetch();
  const [chavesFinanceiras] = useState(criarChavesOperacao);
  const { currentUnidade, hasRole } = useAuth();
  const { toast } = useToast();

  const [atendimento, setAtendimento] = useState<Atendimento | null>(null);
  const [pagamentos, setPagamentos] = useState<PagamentoGrupo[]>([]);
  const [formasPagamentoDisponiveis, setFormasPagamentoDisponiveis] = useState<FormaPagamentoComTaxa[]>([]);
  const [planos, setPlanos] = useState<Record<number,Escolha[]>>({});
  const [bonusAberto, setBonusAberto]=useState<number|null>(null);
  const [avaliadorBonus, setAvaliadorBonus]=useState('');
  const [salvandoBonus,setSalvandoBonus]=useState(false);
  const [avaliadores, setAvaliadores] = useState<Usuario[]>([]);
  const [executores, setExecutores] = useState<Usuario[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [acordo, setAcordo] = useState<number | null>(null);
  const [entrada, setEntrada] = useState('0');
  const [diaQuitacao, setDiaQuitacao] = useState('');
  const [formaEntrada, setFormaEntrada] = useState('');
  const [registrando, setRegistrando] = useState(false);
  const [termoOk, setTermoOk] = useState(false);
  const [salvandoDestinos, setSalvandoDestinos] = useState(false);
  const [pagamentoParaCancelar, setPagamentoParaCancelar] = useState<PagamentoParaCancelar | null>(null);
  const [carteira,setCarteira]=useState<{cliente_id:number;saldo:number;pendencias?:{pagamento:number;cliente:number;centavos:number}[];usos:{id:number;nome:string;valor:number;created_at:string}[]} | null>(null);
  const [valorCredito,setValorCredito]=useState('');
  const [formaPagamentoId, setFormaPagamentoId] = useState('');
  const [observacoesPagamento, setObservacoesPagamento] = useState('');
  const [multiplasFormas, setMultiplasFormas] = useState(false);
  const [formasPagamento, setFormasPagamento] = useState<FormaPagamentoState[]>([
    criarFormaPagamento(1),
    criarFormaPagamento(2),
  ]);
  const [selecoesPagamento, setSelecoesPagamento] = useState<Record<string, { selected: boolean }>>({});
  const [destinos, setDestinos] = useState<Record<string, { status: DestinoAcao; data: string; executorId: string }>>({});
  const [descontoEditando, setDescontoEditando] = useState<Record<number, { valor: string; motivo: string }>>({});
  const [descontosAbertos, setDescontosAbertos] = useState<Record<number, boolean>>({});
  const [valorSessaoEditando, setValorSessaoEditando] = useState<Record<string, string>>({});
  const [salvandoSessaoId, setSalvandoSessaoId] = useState<string | null>(null);
  const [errosSessao, setErrosSessao] = useState<Record<string, string>>({});

  const carregarExecutores = useCallback(async () => {
    setAvaliadores([]);
    try {
      const params = new URLSearchParams();
      if (currentUnidade) {
        params.set('unidade_id', String(currentUnidade));
      }

      const res = await apiFetch(`/api/usuarios${params.toString() ? `?${params}` : ''}`);
      if (!res.ok) return;
      const data: Usuario[] = await res.json();
      setExecutores(data.filter(isExecutorDisponivel));
      if (currentUnidade) setAvaliadores(data.filter(u=>u.ativo===1 && getUsuarioRoles(u).includes('avaliador')));
    } catch {
      setExecutores([]);
    }
  }, [currentUnidade]);

  const carregarDados = useCallback(async () => {
    try {
      setLoading(true);
      const [resAtendimento, resPagamentos, resFormas, saldoVisita] = await Promise.all([
        unitFetch(`/api/atendimentos/${id}`),
        unitFetch(`/api/atendimentos/${id}/pagamentos?grouped=1`),
        unitFetch('/api/formas-pagamento'),
        Promise.resolve().then(()=>unitFetch('/api/atendimentos/'+id+'/saldo')).then(r=>r.ok?r.json():null).catch(()=>null),
      ]);
      if (!resAtendimento.ok) throw new Error('Atendimento não encontrado');
      const atendimentoData: Atendimento = await resAtendimento.json();
      const pagamentosData: PagamentoGrupo[] = await resPagamentos.json();
      const lista: FormaDisponivel[] = resFormas.ok ? await resFormas.json() : [];
      const formasData = lista.filter((f): f is FormaPagamentoComTaxa =>
        f.metodo_base !== 'cortesia' && !nomeCortesia(f.grupo) && !nomeCortesia(f.subgrupo || ''));
      setCarteira(saldoVisita?.cliente_id===atendimentoData.cliente_id && Array.isArray(saldoVisita?.usos) ? saldoVisita : null);
      setValorCredito('');
      setAtendimento(atendimentoData);
      const iniciais:Record<number,Escolha[]>={};
      setPagamentos(Array.isArray(pagamentosData) ? pagamentosData : []);
      setFormasPagamentoDisponiveis(Array.isArray(formasData) ? formasData : []);

      const novasSelecoes: Record<string, { selected: boolean }> = {};
      const novosDestinos: Record<string, { status: DestinoAcao; data: string; executorId: string }> = {};
      const novosDescontos: Record<number, { valor: string; motivo: string }> = {};
      const primeiraFormaId = formasData[0] ? String(formasData[0].id) : '';

      for (const item of atendimentoData.itens) {
        if (item.em_orcamento) continue;
        const baseline = getValorBaseDesconto(item);
        novosDescontos[item.id] = {
          valor: String((item.desconto_valor ?? Math.max(0, baseline - (item.valor_final ?? item.valor))).toFixed(2)),
          motivo: item.desconto_motivo ?? '',
        };

        if ((item.etapas ?? []).length > 0) {
          for (const etapa of item.etapas ?? []) {
            const etapaModeloId = getEtapaModeloId(etapa.id, item.id);
            const key = linhaKey(item.id, etapaModeloId);
            const saldo = item.valor_pago + 0.001 >= (item.valor_final ?? item.valor)
            ? 0 : etapa.saldo ?? Math.max(0, (etapa.valor ?? 0) - (etapa.valor_pago ?? 0));
            novasSelecoes[key] = {
              selected: saldo > 0 && !item.quitacao_dinheiro,
            };
            novosDestinos[key] = {
              status: mapDestinoStatusParaAcao(
                etapa.destino_status,
                etapa.financeiro_status ?? 'nao_pago',
                saldo
              ),
              data: toClinicDateTimeLocalInput(etapa.data_agendada),
              executorId: getExecutorDestinoInicial(
                etapa.destino_status,
                etapa.executor_destino_id,
                item.executor_id
              ),
            };
          }
          continue;
        }

        const key = linhaKey(item.id, null);
        const saldo = item.saldo ?? Math.max(0, (item.valor_final ?? item.valor) - item.valor_pago);
        novasSelecoes[key] = {
          selected: saldo > 0 && !item.quitacao_dinheiro,
        };
        novosDestinos[key] = {
          status: mapDestinoStatusParaAcao(
            item.destino_status,
            item.financeiro_status ?? 'nao_pago',
            saldo
          ),
          data: toClinicDateTimeLocalInput(item.destino_data_agendada),
          executorId: getExecutorDestinoInicial(
            item.destino_status,
            item.destino_executor_id,
            item.executor_id
          ),
        };
      }

      setSelecoesPagamento(novasSelecoes);
      for(const item of atendimentoData.itens){
        if(item.em_orcamento || !['pago','pendente'].includes(item.status) || (!item.quitacao_dinheiro && item.valor_pago+0.001<(item.valor_final??item.valor))) continue;
        const nomes=etapasPendentes(item);
        iniciais[item.id]=(nomes.length?nomes:['']).map((nome,idx)=>{
          const etapa=item.etapas?.[idx];
          const destino=etapa?.destino_status??(idx===0?item.destino_status:null);
          const data=toClinicDateTimeLocalInput(etapa?.data_agendada??(idx===0?item.destino_data_agendada:null));
          const executor=etapa?.executor_destino_id??(idx===0?item.destino_executor_id??item.executor_id:null);
          return {nome,manter:idx===0 && !!item.possui_agendamento_ativo && destino==='agendar' && !!data && !item.quitacao_dinheiro,
            acao:item.quitacao_dinheiro && idx===0?'fazer_hoje':destino?mapDestinoStatusParaAcao(destino,'pago',0):idx===0?'fazer_hoje':'deixar_data_em_aberto',
            dia:data.slice(0,10),hora:data.slice(11,16),dentista:executor?String(executor):''};
        });
      }
      setPlanos(iniciais);
      setDestinos(novosDestinos);
      setDescontoEditando(novosDescontos);
      setValorSessaoEditando({});
      setErrosSessao({});
      setFormaPagamentoId((prev) => (
        prev && formasData.some((forma) => String(forma.id) === prev)
          ? prev
          : primeiraFormaId
      ));
      setFormasPagamento((prev) => prev.map((forma, index) => ({
        ...forma,
        forma_pagamento_id: forma.forma_pagamento_id && formasData.some((config) => String(config.id) === forma.forma_pagamento_id)
          ? forma.forma_pagamento_id
          : (index === 0 ? primeiraFormaId : forma.forma_pagamento_id),
      })));
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : 'Erro ao carregar pagamento');
    } finally {
      setLoading(false);
    }
  }, [id, unitFetch]);

  useEffect(() => {
    void carregarDados();
  }, [carregarDados]);

  useEffect(() => {
    void carregarExecutores();
  }, [carregarExecutores]);

  const linhas = useMemo<LinhaCobranca[]>(() => {
    if (!atendimento) return [];
    const resultado: LinhaCobranca[] = [];
    for (const item of atendimento.itens) {
      if (item.em_orcamento) continue;
      if ((item.etapas ?? []).length > 0) {
        for (const etapa of item.etapas ?? []) {
          const etapaModeloId = getEtapaModeloId(etapa.id, item.id);
          const key = linhaKey(item.id, etapaModeloId);
          const saldo = item.valor_pago + 0.001 >= (item.valor_final ?? item.valor)
            ? 0 : etapa.saldo ?? Math.max(0, (etapa.valor ?? 0) - (etapa.valor_pago ?? 0));
          resultado.push({
            key,
            marcadoPago: item.status === 'pago' && !item.valor_pago,
            itemId: item.id,
            etapaModeloId,
            groupLabel: nomeProcedimentoItem(item),
            label: etapa.nome ?? 'Sessão',
            valor: etapa.valor ?? 0,
            valorPago: etapa.valor_pago ?? 0,
            saldo,
            financeiroStatus: etapa.financeiro_status ?? 'nao_pago',
            destinoStatus: destinos[key]?.status ?? (saldo > 0 ? 'agendar' : 'fazer_hoje'),
            dataAgendada: destinos[key]?.data ?? '',
            executorId: destinos[key]?.executorId ?? '',
          });
        }
        continue;
      }

      const key = linhaKey(item.id, null);
      const saldo = item.saldo ?? Math.max(0, (item.valor_final ?? item.valor) - item.valor_pago);
      resultado.push({
        key,
        marcadoPago: item.status === 'pago' && !item.valor_pago,
        itemId: item.id,
        etapaModeloId: null,
        groupLabel: nomeProcedimentoItem(item),
        label: nomeProcedimentoItem(item),
        valor: item.valor_final ?? item.valor,
        valorPago: item.valor_pago,
        saldo,
        financeiroStatus: item.financeiro_status ?? 'nao_pago',
        destinoStatus: destinos[key]?.status ?? (saldo > 0 ? 'agendar' : 'fazer_hoje'),
        dataAgendada: destinos[key]?.data ?? '',
        executorId: destinos[key]?.executorId ?? '',
      });
    }
    return resultado;
  }, [atendimento, destinos]);

  const totalSelecionado = useMemo(() => {
    return Object.entries(selecoesPagamento).reduce((sum, [key, selecionado]) => {
      if (!selecionado.selected) return sum;
      const linha = linhas.find((item) => item.key === key);
      if (!linha) return sum;
      return sum + linha.saldo;
    }, 0);
  }, [linhas, selecoesPagamento]);

  const totalFormasPagamento = useMemo(() => {
    return formasPagamento.reduce((sum, forma) => {
      const valor = parseValor(forma.valor || '0');
      return Number.isFinite(valor) ? sum + valor : sum;
    }, 0);
  }, [formasPagamento]);

  const formasPreenchidas = useMemo(() => {
    return formasPagamento.filter((forma) => parseValor(forma.valor || '0') > 0);
  }, [formasPagamento]);

  const formasPagamentoMap = useMemo(() => {
    return new Map(formasPagamentoDisponiveis.map((forma) => [String(forma.id), forma]));
  }, [formasPagamentoDisponiveis]);

  const formasPagamentoOptions = useMemo(() => {
    return buildFormaPagamentoSelectOptions(formasPagamentoDisponiveis);
  }, [formasPagamentoDisponiveis]);

  const formaPagamentoSelecionada = useMemo(() => {
    return formasPagamentoMap.get(formaPagamentoId) ?? null;
  }, [formaPagamentoId, formasPagamentoMap]);

  const resumoFormaSimples = useMemo(() => {
    const bruto = roundMoney(totalSelecionado);
    const taxa = calcularValorTaxaPreview(bruto, formaPagamentoSelecionada);
    const liquido = calcularValorLiquidoPreview(bruto, formaPagamentoSelecionada);
    return { bruto, taxa, liquido };
  }, [formaPagamentoSelecionada, totalSelecionado]);

  const resumoFormasPagamento = useMemo(() => {
    return formasPagamento.map((forma) => {
      const config = formasPagamentoMap.get(forma.forma_pagamento_id) ?? null;
      const bruto = roundMoney(parseValor(forma.valor || '0'));
      const taxa = calcularValorTaxaPreview(bruto, config);
      const liquido = calcularValorLiquidoPreview(bruto, config);
      return {
        ...forma,
        config,
        bruto,
        taxa,
        liquido,
      };
    });
  }, [formasPagamento, formasPagamentoMap]);

  const totalTaxaFormasPagamento = useMemo(() => {
    return roundMoney(resumoFormasPagamento.reduce((sum, forma) => sum + forma.taxa, 0));
  }, [resumoFormasPagamento]);

  const totalLiquidoFormasPagamento = useMemo(() => {
    return roundMoney(resumoFormasPagamento.reduce((sum, forma) => sum + forma.liquido, 0));
  }, [resumoFormasPagamento]);

  const linhasMap = useMemo(() => {
    return new Map(linhas.map((linha) => [linha.key, linha]));
  }, [linhas]);

  const linhasPorItem = useMemo(() => {
    const mapa = new Map<number, LinhaCobranca[]>();
    for (const linha of linhas) {
      const atual = mapa.get(linha.itemId) ?? [];
      atual.push(linha);
      mapa.set(linha.itemId, atual);
    }
    return mapa;
  }, [linhas]);

  const linhasSelecionadasCount = useMemo(() => {
    return Object.values(selecoesPagamento).filter((selecao) => selecao.selected).length;
  }, [selecoesPagamento]);

  const procedimentosSelecionadosCount = useMemo(() => {
    const itemIdsSelecionados = new Set<number>();

    for (const [key, selecao] of Object.entries(selecoesPagamento)) {
      if (!selecao.selected) continue;
      const linha = linhasMap.get(key);
      if (!linha) continue;
      itemIdsSelecionados.add(linha.itemId);
    }

    return itemIdsSelecionados.size;
  }, [linhasMap, selecoesPagamento]);

  const disponivel=Math.round((carteira?.saldo ?? 0)*100);
  const usandoSaldo=!multiplasFormas && formaPagamentoId==='saldo_cliente';
  const limiteCredito=Math.min(disponivel,Math.round(totalSelecionado*100));
  const usarCentavos=/^\d+(?:[,.]\d{1,2})?$/.test(valorCredito.trim()) ? Math.round(parseValor(valorCredito)*100) : 0;
  const creditoValido=usarCentavos>0 && usarCentavos<=limiteCredito;
  let distribuir=creditoValido ? usarCentavos : 0;
  const parcelasCredito=usandoSaldo ? linhas.flatMap(l=>{
    if (!selecoesPagamento[l.key]?.selected || distribuir<=0 || l.saldo<=0) return [];
    const devido=Math.round(l.saldo*100);
    const usar=Math.min(distribuir,devido);
    distribuir-=usar;
    return [{item:l.itemId,etapa:l.etapaModeloId,devido,usar,nome:l.etapaModeloId?l.groupLabel+' · '+l.label:l.label}];
  }) : [];
  const cortesia = !multiplasFormas && formaPagamentoId === String(CORTESIA.id);
  const itemCortesia = cortesia && procedimentosSelecionadosCount === 1
    ? atendimento?.itens.find(item => {
        const linhasItem = linhasPorItem.get(item.id) ?? [];
        return linhasItem.length > 0 && linhasItem.every(l => selecoesPagamento[l.key]?.selected)
          && item.valor_pago === 0 && ['pendente','pago'].includes(item.status)
          && !lerTratamento(item.etapas_valores)?.raiz
          && Math.abs(totalSelecionado - (item.valor_final ?? item.valor)) < 0.005;
      })
    : undefined;

  const selecionouApenasSessoes = useMemo(() => {
    const linhasSelecionadas = Object.entries(selecoesPagamento)
      .filter(([, selecao]) => selecao.selected)
      .map(([key]) => linhasMap.get(key))
      .filter((linha): linha is LinhaCobranca => Boolean(linha));

    return linhasSelecionadas.length > 0 && linhasSelecionadas.every((linha) => linha.etapaModeloId !== null);
  }, [linhasMap, selecoesPagamento]);

  const itensPagamentoPendentes = useMemo(() => {
    if (!atendimento) return [];
    return atendimento.itens.filter((item) => {
      if (item.quitacao_dinheiro) return false;
      const itemLinhas = linhasPorItem.get(item.id) ?? [];
      return itemLinhas.some((linha) => linha.saldo > 0);
    });
  }, [atendimento, linhasPorItem]);

  const orcamento = useOrcamentoAberto(carregarDados, Number(id));
  const enviandoOrcamento = orcamento.enviando;
  const itensParaOrcamento = atendimento?.itens.filter(i => !i.quitacao_dinheiro && !(i.orcamento_retomavel ?? i.em_orcamento) && podeOrcar(i)) ?? [];

  const linhasDestino = useMemo(()=>{
    const concluidos=new Set(atendimento?.itens.filter(i=>i.status==='concluido').map(i=>i.id));
    return linhas.filter(l=>!concluidos.has(l.itemId));
  },[atendimento,linhas]);
  const resumoDestinos = useMemo(() => {
    const contados = new Set<number>();
    return linhasDestino.reduce((acc, linha) => {
      if (planos[linha.itemId]) {
        if (!contados.has(linha.itemId)) for(const e of planos[linha.itemId]) acc[e.acao]++;
        contados.add(linha.itemId);
        return acc;
      }
      const status = getDestinoStatusSeguro(linha, destinos[linha.key]?.status ?? (linha.saldo > 0 ? 'agendar' : 'fazer_hoje'));
      acc[status] += 1;
      return acc;
    }, {
      anterior: 0,
      fazer_hoje: 0,
      agendar: 0,
      deixar_data_em_aberto: 0,
    });
  }, [planos, destinos, linhasDestino]);

  const executoresOptions = useMemo(() => {
    return executores.map((executor) => ({
      value: String(executor.id),
      label: nomePessoa(executor.nome),
    }));
  }, [executores]);

  const salvarBonus=async(item:ItemAtendimento)=>{
    if(salvandoBonus || (!item.bonus && !avaliadorBonus)) return;
    setError('');
    setSalvandoBonus(true);
    try{
      const res=await unitFetch(`/api/atendimentos/${id}/itens/${item.id}`,{
        method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({bonus_avaliador_id:item.bonus?null:Number(avaliadorBonus)})
      });
      if(!res.ok) throw new Error((await res.json()).error || 'Não foi possível alterar o bônus.');
      setBonusAberto(null);
      setAvaliadorBonus('');
      await carregarDados();
      setPlanos(novos => {
        const resultado = { ...novos };
        for (const [key, etapas] of Object.entries(novos)) {
          const anterior = planos[Number(key)];
          if (Number(key) !== item.id && anterior?.length === etapas.length &&
              etapas.every((etapa, i) => etapa.nome === anterior[i].nome)) {
            resultado[Number(key)] = anterior;
          }
        }
        return resultado;
      });
      toast.success(item.bonus?'Bônus removido.':'Cortesia registrada.');
    }catch(e){setError(e instanceof Error?e.message:'Erro ao alterar o bônus.');}
    finally{setSalvandoBonus(false);}
  };

  const handleSalvarDesconto = async (itemId: number) => {
    const dados = descontoEditando[itemId];
    const desconto = parseValor(dados.valor);
    if (!Number.isFinite(desconto) || desconto < 0) {
      setError('Desconto inválido');
      return;
    }

    const item = atendimento?.itens.find((atual) => atual.id === itemId);
    if (!item) return;

    const baseline = getValorBaseDesconto(item);
    const valorFinal = Number((baseline - desconto).toFixed(2));

    if (valorFinal < 0) {
      setError('O desconto não pode deixar o valor final negativo.');
      return;
    }

    try {
      const res = await unitFetch(`/api/atendimentos/${id}/itens/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ valor_final: valorFinal, desconto_motivo: dados.motivo || null }),
      });
      if (!res.ok) {
        const data = await res.json() as ApiErrorResponse;
        throw new Error(data.error || 'Erro ao salvar desconto');
      }
      await carregarDados();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar desconto');
    }
  };

  const abrirEdicaoSessao = (linha: LinhaCobranca) => {
    setValorSessaoEditando((prev) => ({
      ...prev,
      [linha.key]: Number(linha.valor).toFixed(2),
    }));
    setErrosSessao((prev) => {
      const next = { ...prev };
      delete next[linha.key];
      return next;
    });
  };

  const cancelarEdicaoSessao = (linhaKey: string) => {
    setValorSessaoEditando((prev) => {
      const next = { ...prev };
      delete next[linhaKey];
      return next;
    });
    setErrosSessao((prev) => {
      const next = { ...prev };
      delete next[linhaKey];
      return next;
    });
  };

  const handleSalvarValorSessao = async (linha: LinhaCobranca) => {
    if (!atendimento) return;
    const valorTexto = valorSessaoEditando[linha.key];
    if (valorTexto === undefined) return;

    const valor = parseValor(valorTexto);
    if (!Number.isFinite(valor) || valor < 0) {
      setErrosSessao((prev) => ({ ...prev, [linha.key]: 'Valor da sessão inválido' }));
      return;
    }

    if (linha.etapaModeloId === null) {
      setErrosSessao((prev) => ({ ...prev, [linha.key]: 'Sessão sem etapa não pode ser editada aqui' }));
      return;
    }

    setSalvandoSessaoId(linha.key);
    setError('');
    try {
      const res = await unitFetch(`/api/atendimentos/${id}/itens/${linha.itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          etapa_modelo_id: linha.etapaModeloId,
          etapa_valor: Number(valor.toFixed(2)),
        }),
      });
      if (!res.ok) {
        const data = await res.json() as ApiErrorResponse;
        throw new Error(data.error || 'Erro ao salvar valor da sessão');
      }
      cancelarEdicaoSessao(linha.key);
      await carregarDados();
    } catch (err) {
      setErrosSessao((prev) => ({
        ...prev,
        [linha.key]: err instanceof Error ? err.message : 'Erro ao salvar valor da sessão',
      }));
    } finally {
      setSalvandoSessaoId(null);
    }
  };

  const handleAdicionarForma = () => {
    const defaultFormaId = formasPagamentoDisponiveis[0] ? String(formasPagamentoDisponiveis[0].id) : '';
    setFormasPagamento((prev) => [...prev, criarFormaPagamento(prev.length + 1, defaultFormaId)]);
  };

  const handleRemoverForma = (formaId: string) => {
    setFormasPagamento((prev) => {
      if (prev.length <= 2) return prev;
      return prev.filter((forma) => forma.id !== formaId);
    });
  };

  async function salvarQuitacao(item: ItemAtendimento) {
    const quitar = !!item.quitacao_dinheiro;
    const saldo = roundMoney((item.valor_final ?? item.valor) - item.valor_pago);
    const valor = quitar ? saldo : parseValor(entrada);
    if (registrando || !atendimento) return;
    if (!quitar && (!diaQuitacao || diaQuitacao <= getClinicDateKey() ||
        !/^\d+([.,]\d{1,2})?$/.test(entrada) || valor < 0 || valor >= saldo || (valor>0 && !formaEntrada))) {
      setError('Confira o valor da entrada, a forma de recebimento e a data futura de quitação.');
      return;
    }
    let restante = valor;
    const alocacoes = [];
    for (const linha of linhasPorItem.get(item.id) ?? []) {
      if (linha.saldo <= 0 || restante <= 0) continue;
      const parcela = roundMoney(Math.min(restante,linha.saldo));
      alocacoes.push({item_id:item.id,etapa_modelo_id:linha.etapaModeloId,valor:parcela});
      restante = roundMoney(restante-parcela);
    }
    if (restante > 0) { setError('Confira o saldo das etapas antes de receber.'); return; }
    const body = JSON.stringify({
      valor, alocacoes,
      ...(quitar ? {quitar_item:item.id,metodo:'dinheiro'} :
        {programar_dinheiro:{item_id:item.id,dia:diaQuitacao},
          ...(valor>0 ? {forma_pagamento_id:Number(formaEntrada)} : {})}),
    });
    const operacao = 'quitacao:'+id+':'+item.id;
    setRegistrando(true);
    setError('');
    try {
      const res = await unitFetch(`/api/atendimentos/${id}/pagamentos`, {
        method:'POST', headers:{'Content-Type':'application/json','Idempotency-Key':chavesFinanceiras.obter(operacao,body)},body,
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Não foi possível registrar a quitação.');
      chavesFinanceiras.concluir(operacao,body);
      setAcordo(null);
      await carregarDados();
      toast.success(quitar ? 'Saldo recebido em dinheiro.' : 'Quitação programada. Confira o destino do procedimento.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar a quitação.');
    } finally { setRegistrando(false); }
  }

  const handleRegistrarPagamento = async (event: React.FormEvent) => {
    event.preventDefault();
    if (salvandoBonus || bonusAberto !== null || acordo !== null) return;
    if (atendimento?.status !== 'aguardando_pagamento' || enviandoOrcamento) return;
    if (usandoSaldo) {
      if (!creditoValido || distribuir!==0 || registrando || salvandoDestinos || !carteira) return;
      const body=JSON.stringify({cliente:atendimento.cliente_id,disponivel,
        linhas:parcelasCredito.map(({item,etapa,devido,usar})=>({item,etapa,devido,usar}))});
      const operacao='saldo:'+id;
      setRegistrando(true);
      setError('');
      try {
        const res=await unitFetch('/api/atendimentos/'+id+'/saldo',{method:'POST',body,
          headers:{'Content-Type':'application/json','Idempotency-Key':chavesFinanceiras.obter(operacao,body)}});
        const data=await res.json();
        if (!res.ok) throw new Error(data.error || 'Confira o saldo disponível.');
        chavesFinanceiras.concluir(operacao,body);
        setFormaPagamentoId('');
        setFormasPagamento([criarFormaPagamento(1),criarFormaPagamento(2)]);
        await carregarDados();
        setSelecoesPagamento(atuais=>Object.fromEntries(Object.entries(atuais).map(([k,v])=>
          [k,{selected:v.selected && !!selecoesPagamento[k]?.selected}])));
        toast.success(formatarMoeda(data.aplicado)+' de saldo utilizados.'+
          (usarCentavos<Math.round(totalSelecionado*100)?' Escolha outra forma para a diferença.':''));
      }catch(err){setError(err instanceof Error?err.message:'Confira o histórico de saldo.');}
      finally{setRegistrando(false);}
      return;
    }
    if (cortesia) {
      if (itemCortesia && avaliadorBonus && !salvandoDestinos) await salvarBonus(itemCortesia);
      return;
    }
    const alocacoes: Array<{ item_id: number; etapa_modelo_id: number | null; valor: number }> = [];

    for (const [key, selecao] of Object.entries(selecoesPagamento)) {
      if (!selecao.selected) continue;
      const linha = linhasMap.get(key);
      if (!linha) continue;

      alocacoes.push({
        item_id: linha.itemId,
        etapa_modelo_id: linha.etapaModeloId,
        valor: linha.saldo,
      });
    }

    if (alocacoes.length === 0) {
      setError('Selecione ao menos um item ou sessão para cobrar');
      return;
    }

    setRegistrando(true);
    setError('');
    try {
      let payload: Record<string, unknown>;

      if (multiplasFormas) {
        if (formasPreenchidas.length === 0) {
          setError('Informe ao menos uma forma de pagamento.');
          setRegistrando(false);
          return;
        }

        if (formasPreenchidas.some((forma) => !forma.forma_pagamento_id)) {
          setError('Selecione a configuração de cada forma de pagamento.');
          setRegistrando(false);
          return;
        }

        if (formasPreenchidas.some((forma) => !Number.isFinite(parseValor(forma.valor)) || parseValor(forma.valor) <= 0)) {
          setError('Todas as formas de pagamento precisam ter valor maior que zero.');
          setRegistrando(false);
          return;
        }

        if (Math.abs(totalFormasPagamento - totalSelecionado) > 0.01) {
          setError('A soma das formas de pagamento precisa ser igual ao total selecionado.');
          setRegistrando(false);
          return;
        }

        payload = {
          valor_total: Number(totalSelecionado.toFixed(2)),
          observacoes: observacoesPagamento || null,
          alocacoes,
          formas: formasPreenchidas.map((forma) => ({
            forma_pagamento_id: Number(forma.forma_pagamento_id),
            valor: Number(parseValor(forma.valor).toFixed(2)),
          })),
        };
      } else {
        const valorInformado = Number(totalSelecionado.toFixed(2));
        if (!Number.isFinite(valorInformado) || valorInformado <= 0) {
          setError('Selecione ao menos um valor para cobrar.');
          setRegistrando(false);
          return;
        }

        if (!formaPagamentoId) {
          setError('Selecione uma forma de pagamento.');
          setRegistrando(false);
          return;
        }

        payload = {
          valor: valorInformado,
          forma_pagamento_id: Number(formaPagamentoId),
          observacoes: observacoesPagamento || null,
          alocacoes,
        };
      }

      const requestBody = JSON.stringify(payload);
      const chave = chavesFinanceiras.obter(`pagamento:${id}`, requestBody);
      const res = await unitFetch(`/api/atendimentos/${id}/pagamentos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': chave },
        body: requestBody,
      });
      if (!res.ok) {
        const data = await res.json() as ApiErrorResponse;
        throw new Error(data.error || 'Erro ao registrar pagamento');
      }
      chavesFinanceiras.concluir(`pagamento:${id}`, requestBody);
      setObservacoesPagamento('');
      setMultiplasFormas(false);
      setFormasPagamento([
        criarFormaPagamento(1, formaPagamentoId),
        criarFormaPagamento(2),
      ]);
      await carregarDados();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar pagamento');
    } finally {
      setRegistrando(false);
    }
  };

  const handleSalvarDestinos = async () => {
    if (!atendimento || atendimento.status !== 'aguardando_pagamento' || enviandoOrcamento) return;
    for (const linha of linhasDestino) {
      if(planos[linha.itemId]){
        const aviso=erroEtapas(planos[linha.itemId]);
        if(aviso){setError(aviso);return;}
        continue;
      }
      const statusAcao = getDestinoStatusSeguro(linha, destinos[linha.key]?.status ?? (linha.saldo > 0 ? 'agendar' : 'fazer_hoje'));
      if (statusAcao === 'agendar' && !destinos[linha.key]?.data?.trim()) {
        setError('A data futura é obrigatória para itens agendados.');
        return;
      }
    }

    const payload = linhasDestino.filter(l=>!planos[l.itemId]).map((linha) => ({
      item_id: linha.itemId,
      etapa_modelo_id: linha.etapaModeloId,
      destino_status: mapAcaoParaDestinoStatus(
        linha,
        getDestinoStatusSeguro(linha, destinos[linha.key]?.status ?? (linha.saldo > 0 ? 'agendar' : 'fazer_hoje'))
      ),
      data_agendada: destinos[linha.key]?.status==='agendar' ? destinos[linha.key].data || null : null,
      executor_id: destinos[linha.key]?.executorId ? Number(destinos[linha.key].executorId) : null,
    }));
    const manter=atendimento.itens.filter(i=>planos[i.id]?.[0]?.manter).map(i=>i.id);
    const definidos=atendimento.itens.filter(i=>planos[i.id] && !manter.includes(i.id) && linhasPorItem.has(i.id)).map(item=>{
      const [primeira,...demais]=planos[item.id];
      const data=(e:Escolha)=>e.acao==='agendar'?e.dia+(e.hora?'T'+e.hora:''):null;
      const executor=(e:Escolha)=>e.acao!=='deixar_data_em_aberto' && e.dentista?Number(e.dentista):null;
      return {item_id:item.id,destino_status:primeira.acao==='agendar'?'agendar':primeira.acao==='deixar_data_em_aberto'?'pago_sem_data':'fazer_hoje',
        realizado_em:primeira.acao==='anterior'?primeira.dia:undefined,data_agendada:data(primeira),executor_id:executor(primeira),
        etapa_atual:primeira.nome||undefined, fases:demais.length?demais.map(e=>({nome:e.nome,acao:e.acao,executor_id:executor(e),
          dia:e.acao==='anterior'?e.dia:data(e)})):undefined};
    });
    const acaoFinal = resumoDestinos.fazer_hoje + resumoDestinos.anterior > 0 ? 'liberar_execucao' : 'finalizar_continuacao';

    setSalvandoDestinos(true);
    setError('');
    try {
      const resSelecao = await unitFetch(`/api/atendimentos/${id}/selecionar-hoje`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destinos: [...payload,...definidos], manter_agendamentos: manter, acao_final: acaoFinal }),
      });
      const dataSelecao = await resSelecao.json() as SelecionarHojeResponse | ApiErrorResponse;
      if (!resSelecao.ok) {
        const mensagemErro = 'error' in dataSelecao ? dataSelecao.error : undefined;
        throw new Error(mensagemErro || 'Erro ao salvar destinos');
      }

      const statusFinal = 'status_final' in dataSelecao ? dataSelecao.status_final : null;
      if (acaoFinal === 'finalizar_continuacao' || statusFinal === 'finalizado' || statusFinal === 'em_execucao') {
        router.push(`/atendimentos/${id}`);
        return;
      }

      const resStatus = await unitFetch(`/api/atendimentos/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'em_execucao' }),
      });
      if (!resStatus.ok) {
        const data = await resStatus.json() as ApiErrorResponse;
        throw new Error(data.error || 'Erro ao liberar execução');
      }

      router.push(`/atendimentos/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar destinos');
    } finally {
      setSalvandoDestinos(false);
    }
  };

  if (loading) return <LoadingState text="Carregando pagamento..." />;

  if (!atendimento) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground mb-4">Atendimento não encontrado</p>
        <Link href="/atendimentos" className="text-primary hover:text-primary-700">
          Voltar para atendimentos
        </Link>
      </div>
    );
  }

  const podeRegistrarCobranca = atendimento.status === 'aguardando_pagamento';
  const podeGerenciarDestinos = podeRegistrarCobranca;
  const modoSomenteHistorico = !podeRegistrarCobranca;
  const dispensaTermo = antesDaObrigatoriedade(atendimento.created_at) || somenteAvulsos(atendimento.itens);
  const temItensHojePlanejados = resumoDestinos.fazer_hoje + resumoDestinos.anterior > 0;
  const totalFinanceiro = roundMoney(atendimento.total);
  const pagoFinanceiro = roundMoney(atendimento.total_pago);
  const resumoFinanceiro = {
    total: totalFinanceiro,
    pago: pagoFinanceiro,
    pendente: roundMoney(Math.max(0, totalFinanceiro - pagoFinanceiro)),
  };
  const descricaoCabecalho = modoSomenteHistorico
    ? 'Consulte o histórico financeiro do atendimento.'
    : 'Selecione os procedimentos para cobrar e envie ao orçamento os que ficarem para depois.';
  const labelAcaoDestinos = temItensHojePlanejados
    ? 'Salvar destinos e liberar execução'
    : 'Salvar destinos e finalizar atendimento';
  const mensagemModoHistorico = atendimento.motivo_saida === 'continuacao'
    ? 'Este atendimento foi finalizado como continuação/retorno. Os procedimentos seguiram para agenda ou ficaram sem data, e esta tela permanece apenas para revisão e cancelamento de cobranças.'
    : 'Este atendimento está em modo de revisão financeira. Novas cobranças e liberações operacionais ficam desativadas, mas o histórico e o cancelamento continuam disponíveis.';

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6">
      <div className="flex items-center justify-between">
        <Link href={`/atendimentos/${id}`} className="text-sm text-primary hover:text-primary-700">
          Voltar ao atendimento
        </Link>
      </div>

      {error && <Alert type="error" dismissible onDismiss={() => setError('')}>{error}</Alert>}

      <Card noPadding>
        <CardContent className="flex flex-col gap-5 p-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0 flex flex-1 flex-col gap-1">
            <p className="text-sm text-muted-foreground">Atendimento #{atendimento.id}</p>
            <h1 className="text-3xl font-semibold">{nomePessoa(atendimento.cliente_nome)}</h1>
            <p className="text-sm text-muted-foreground">
              {descricaoCabecalho}
            </p>
          </div>
          <div className="grid w-full gap-3 [grid-template-columns:repeat(auto-fit,minmax(160px,1fr))] xl:max-w-[620px] xl:flex-none">
            <div className="min-w-0 rounded-xl border border-border bg-muted/40 p-3">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Total</p>
              <p className="mt-1 text-xl font-semibold leading-tight text-foreground sm:text-2xl 2xl:text-3xl">{formatarMoeda(resumoFinanceiro.total)}</p>
            </div>
            <div className="min-w-0 rounded-xl border border-border bg-success-500/10 p-3">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Pago</p>
              <p className="mt-1 text-xl font-semibold leading-tight text-success-600 sm:text-2xl 2xl:text-3xl">
                {formatarMoeda(resumoFinanceiro.pago)}
              </p>
            </div>
            <div className="min-w-0 rounded-xl border border-border bg-warning-500/10 p-3">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Pendente</p>
              <p className="mt-1 text-xl font-semibold leading-tight text-warning-600 sm:text-2xl 2xl:text-3xl">
                {formatarMoeda(resumoFinanceiro.pendente)}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {atendimento.itens.some(i=>i.bonus) && <Card>
        <h2 className="font-semibold">Bônus do avaliador</h2>
        {atendimento.itens.map(item=>item.bonus && <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm">
          <div><strong>{nomeProcedimentoItem(item)}</strong> · Cortesia de {formatarMoeda(item.bonus.valor)}
            <p className="text-muted-foreground">Concedida por {nomePessoa(item.bonus.nome)}</p>
          </div>
          {podeRegistrarCobranca && hasRole(['admin','atendente']) && (bonusAberto===item.id ?
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={salvandoBonus} onClick={()=>setBonusAberto(null)}>Cancelar</Button>
              <Button loading={salvandoBonus} onClick={()=>void salvarBonus(item)}>Restaurar {formatarMoeda(item.bonus.valor)}</Button>
            </div> : <Button variant="outline" size="xs" disabled={salvandoBonus} onClick={()=>setBonusAberto(item.id)}>Remover bônus</Button>)}
        </div>)}
      </Card>}

      {hasRole(['admin','atendente']) && atendimento.itens.some(i=>i.quitacao_dinheiro) && <Card>
        <h2 className="font-semibold">Quitações em dinheiro</h2>
        {atendimento.itens.map(item=>item.quitacao_dinheiro && <div key={item.id} id={'quitacao-'+item.id}
          className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t py-3 text-sm">
          <div><strong>{nomeProcedimentoItem(item)}</strong>
            <p>{item.quitacao_dinheiro<getClinicDateKey()?'Em atraso · ':''}{item.quitacao_dinheiro.split('-').reverse().join('/')} · Saldo {formatarMoeda((item.valor_final??item.valor)-item.valor_pago)}</p>
          </div>
          {acordo===item.id ? <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={registrando} onClick={()=>setAcordo(null)}>Cancelar</Button>
            <Button loading={registrando} onClick={()=>void salvarQuitacao(item)}>Confirmar recebimento em dinheiro</Button>
          </div> : <Button variant="outline" disabled={registrando || salvandoDestinos || salvandoBonus}
            onClick={()=>setAcordo(item.id)}>Receber saldo</Button>}
        </div>)}
      </Card>}
      {modoSomenteHistorico && !atendimento.itens.some(i=>i.quitacao_dinheiro) && (
        <Alert type="info">{mensagemModoHistorico}</Alert>
      )}

      {orcamento.dialogo}
      {modoSomenteHistorico && itensParaOrcamento.length > 0 && hasRole(['admin', 'atendente']) && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Procedimentos pendentes</h2>
            {orcamento.botao(itensParaOrcamento, true)}
          </div>
          {itensParaOrcamento.map(item => (
            <div key={item.id} className="mt-3 flex flex-wrap items-center gap-2">
              {nomeProcedimentoItem(item)}
              {orcamento.botao([item])}
            </div>
          ))}
        </Card>
      )}

      {podeRegistrarCobranca && (
      <div className={cn('grid gap-6', podeGerenciarDestinos ? 'lg:grid-cols-2' : 'lg:grid-cols-1')}>
        <Card noPadding className="overflow-hidden">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Pagamento</CardTitle>
              {orcamento.botao(itensParaOrcamento, true, registrando || salvandoDestinos)}
            </div>
            <CardDescription>
              Selecione o que entra nesta cobrança. O total soma automaticamente e o método vale para todos os itens confirmados agora.
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-col gap-4 pt-6">
            {itensPagamentoPendentes.length === 0 && (
              <div className="rounded-xl border border-border bg-success-500/10 p-6 text-sm text-success-600">
                Nenhum outro valor para receber agora.
              </div>
            )}

            {itensPagamentoPendentes.map((item) => (
              <div
                key={item.id}
                className={cn(
                  'rounded-xl border border-border bg-background',
                  (linhasPorItem.get(item.id) ?? []).some((linha) => linha.saldo > 0 && selecoesPagamento[linha.key]?.selected) &&
                    'border-primary/35 bg-primary/5'
                )}
              >
                {(() => {
                  const itemLinhas = linhasPorItem.get(item.id) ?? [];
                  const linhasPendentes = itemLinhas.filter((linha) => linha.saldo > 0);
                  const linhaUnica = linhasPendentes.length === 1 ? linhasPendentes[0] : null;
                  const linhaUnicaSelecionada = linhaUnica ? (selecoesPagamento[linhaUnica.key]?.selected ?? false) : false;
                  const itemSaldo = linhasPendentes.reduce((sum, linha) => sum + linha.saldo, 0);
                  const linhasSelecionadas = linhasPendentes.filter((linha) => selecoesPagamento[linha.key]?.selected);
                  const valorSelecionadoItem = linhasPendentes.reduce((sum, linha) => {
                    const selecao = selecoesPagamento[linha.key];
                    if (!selecao?.selected) return sum;
                    return sum + linha.saldo;
                  }, 0);
                  const linhasQuitadas = itemLinhas.filter((linha) => linha.saldo <= 0).length;
                  const quantidadeVisualLinhas = item.etapas?.length ?? itemLinhas.length;
                  const itemBadge = getFinanceiroBadge(item.financeiro_status ?? 'nao_pago', itemSaldo);
                  const operacaoBadge = getOperacaoBadge(item.status);
                  const descontoDigitado = parseValor(descontoEditando[item.id]?.valor ?? '0');
                  const descontoPreview = Number.isFinite(descontoDigitado) ? descontoDigitado : 0;
                  const mostrarCheckboxCabecalho = !(item.etapas?.length === 1);
                  const resumoCabecalho = item.valor_final != null && item.valor_final !== item.valor
                    ? [`Final ${formatarMoeda(item.valor_final)}`]
                    : [];

                  return (
                    <div className="flex flex-col gap-4 p-4">
                      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                        <div className="flex flex-col gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {linhaUnica ? (
                              mostrarCheckboxCabecalho ? (
                                <Checkbox
                                  label={nomeProcedimentoItem(item)}
                                  name={`selecionar-header-${linhaUnica.key}`}
                                  checked={linhaUnicaSelecionada}
                                  onChange={(checked) => setSelecoesPagamento((prev) => ({
                                    ...prev,
                                    [linhaUnica.key]: {
                                      selected: checked,
                                    },
                                  }))}
                                  hint={linhaUnica.valorPago > 0 ? `Pago ${formatarMoeda(linhaUnica.valorPago)}` : undefined}
                                />
                              ) : (
                                <p className="font-semibold">{nomeProcedimentoItem(item)}</p>
                              )
                            ) : (
                              <p className="font-semibold">{nomeProcedimentoItem(item)}</p>
                            )}
                            <Badge color={itemBadge.color} size="sm">{itemBadge.label}</Badge>
                            {operacaoBadge && (
                              <Badge color={operacaoBadge.color} size="sm">{operacaoBadge.label}</Badge>
                            )}
                            {item.desconto_valor > 0 && (
                              <Badge color="orange" size="sm">Desconto {formatarMoeda(item.desconto_valor)}</Badge>
                            )}
                            {itemLinhas.length > 1 && linhasQuitadas > 0 && (
                              <Badge color="gray" size="sm">
                                {item.etapas?.length
                                  ? `${linhasQuitadas}/${quantidadeVisualLinhas} sessões cobertas`
                                  : `${linhasQuitadas}/${quantidadeVisualLinhas} linhas já cobertas`}
                              </Badge>
                            )}
                            {itemLinhas.length > 1 && linhasQuitadas === 0 && (
                              <Badge color="gray" size="sm">
                                {item.etapas?.length ? `${quantidadeVisualLinhas} sessões` : `${quantidadeVisualLinhas} linhas`}
                              </Badge>
                            )}
                          </div>
                          {resumoCabecalho.length > 0 && (
                            <p className="text-sm text-muted-foreground">{resumoCabecalho.join(' · ')}</p>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {hasRole(['admin','atendente']) && ['pendente','pago'].includes(item.status) &&
                              <Button variant="outline" size="xs" disabled={registrando || salvandoBonus || salvandoDestinos || enviandoOrcamento}
                                onClick={()=>{setAcordo(item.id);setEntrada('0');setFormaEntrada('');setDiaQuitacao('');setBonusAberto(null);setError('');}}>
                                Programar quitação em dinheiro
                              </Button>}
                            <TrocarProcedimento atendimento={atendimento} item={item} atualizar={carregarDados}
                              disabled={registrando || salvandoDestinos || enviandoOrcamento} />
                            {orcamento.botao([item], false, registrando || salvandoDestinos)}
                            {!cortesia && item.valor_pago===0 && ['pago','pendente'].includes(item.status) && !lerTratamento(item.etapas_valores)?.raiz && hasRole(['admin','atendente']) &&
                              <Button type="button" variant="outline" size="xs" disabled={salvandoBonus||registrando||salvandoDestinos||enviandoOrcamento}
                                onClick={()=>{setAcordo(null);setAvaliadorBonus('');setBonusAberto(bonusAberto===item.id?null:item.id);setDescontosAbertos(prev=>({...prev,[item.id]:false}));}}>
                                Bônus do avaliador
                              </Button>}
                            {lerTratamento(item.etapas_valores)?.raiz ? <Badge color="green">Incluído no tratamento</Badge> : <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              className="h-7 flex-shrink-0 px-2 py-1"
                              onClick={() => {setBonusAberto(null);setDescontosAbertos((prev) => ({ ...prev, [item.id]: !prev[item.id] }));}}
                            >
                              Desconto
                            </Button>}
                            <p
                              className={cn(
                                'text-xl font-semibold',
                                linhaUnica && !linhaUnicaSelecionada ? 'text-muted-foreground' : 'text-foreground'
                              )}
                            >
                              {formatarMoeda(valorSelecionadoItem > 0 ? valorSelecionadoItem : itemSaldo)}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            {item.desconto_valor > 0 && !descontosAbertos[item.id] && (
                              <p className="text-sm text-muted-foreground">
                                Desconto aplicado: {formatarMoeda(item.desconto_valor)}
                              </p>
                            )}
                            {linhasPendentes.length > 1 && (
                              <p className="text-sm text-muted-foreground">
                                {item.etapas?.length
                                  ? `${linhasSelecionadas.length}/${linhasPendentes.length} sessao(oes) selecionada(s)`
                                  : `${linhasSelecionadas.length}/${linhasPendentes.length} linha(s) selecionada(s)`}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {acordo===item.id && <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
                        <p className="font-semibold">Programar quitação em dinheiro</p>
                        <p className="text-sm">Informe zero se o paciente pagar tudo na volta. Só o valor recebido hoje entra no caixa.</p>
                        <Input label="Entrada recebida hoje (R$)" name="entrada_hoje" value={entrada}
                          inputMode="decimal" onChange={setEntrada} disabled={registrando} required/>
                        {parseValor(entrada)>0 && <Select label="Forma da entrada" name="forma_entrada"
                          options={formasPagamentoOptions} value={formaEntrada} onChange={setFormaEntrada} required/>}
                        <Input label="Data da quitação em dinheiro" name="data_quitacao" type="date"
                          min={addDaysToClinicDateKey(getClinicDateKey(),1)} value={diaQuitacao} onChange={setDiaQuitacao} required/>
                        <p className="text-sm">Saldo para a volta <strong>{formatarMoeda(Math.max(0,itemSaldo-(parseValor(entrada)||0)))}</strong></p>
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button variant="outline" disabled={registrando} onClick={()=>setAcordo(null)}>Cancelar</Button>
                          <Button loading={registrando} disabled={!diaQuitacao || diaQuitacao<=getClinicDateKey() ||
                            !/^\d+([.,]\d{1,2})?$/.test(entrada) || parseValor(entrada)>=itemSaldo || (parseValor(entrada)>0&&!formaEntrada)}
                            onClick={()=>void salvarQuitacao(item)}>Confirmar programação</Button>
                        </div>
                      </div>}
                      {bonusAberto===item.id && <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
                        <p className="text-sm">Cortesia integral de <strong>{formatarMoeda(item.valor_final??item.valor)}</strong>. O paciente não será cobrado por este procedimento.</p>
                        <Select label="Avaliador que concedeu o bônus" name={'avaliador-bonus-'+item.id} required
                          value={avaliadorBonus} onChange={setAvaliadorBonus} disabled={salvandoBonus}
                          options={avaliadores.map(u=>({value:String(u.id),label:nomePessoa(u.nome)}))}
                          placeholder={avaliadores.length?'Selecione o avaliador':'Nenhum avaliador disponível nesta unidade'}/>
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button variant="outline" disabled={salvandoBonus} onClick={()=>setBonusAberto(null)}>Cancelar</Button>
                          <Button disabled={!avaliadorBonus||registrando||salvandoDestinos} loading={salvandoBonus} onClick={()=>void salvarBonus(item)}>Confirmar cortesia</Button>
                        </div>
                      </div>}
                      {descontosAbertos[item.id] && (
                        <div className="grid gap-3 rounded-xl border border-border bg-background p-4 md:grid-cols-[1fr_1fr_180px]">
                          <Input
                            label="Desconto (R$)"
                            name={`desconto-valor-${item.id}`}
                            value={descontoEditando[item.id]?.valor ?? ''}
                            onChange={(value) => setDescontoEditando((prev) => ({
                              ...prev,
                              [item.id]: { ...prev[item.id], valor: value },
                            }))}
                            hint={`Valor final: ${formatarMoeda(Math.max(0, getValorBaseDesconto(item) - descontoPreview))}`}
                          />
                          <Input
                            label="Motivo do desconto"
                            name={`desconto-motivo-${item.id}`}
                            value={descontoEditando[item.id]?.motivo ?? ''}
                            onChange={(value) => setDescontoEditando((prev) => ({
                              ...prev,
                              [item.id]: { ...prev[item.id], motivo: value },
                            }))}
                          />
                          <div className="flex items-end">
                            <Button
                              variant="secondary"
                              className="w-full"
                              onClick={() => void handleSalvarDesconto(item.id)}
                            >
                              Salvar desconto
                            </Button>
                          </div>
                        </div>
                      )}

                      {item.etapas?.length ? (
                        <div className="flex flex-col gap-2">
                          {linhasPendentes.map((linha) => {
                            const selecionado = selecoesPagamento[linha.key]?.selected ?? false;
                            const financeiroBadge = getFinanceiroBadge(linha.financeiroStatus, linha.saldo);
                            const resumoLinha = linha.valorPago > 0 ? [`Pago ${formatarMoeda(linha.valorPago)}`] : [];
                            const editandoSessao = valorSessaoEditando[linha.key] !== undefined;

                            return (
                              <div
                                key={linha.key}
                                className={cn(
                                  'rounded-xl border p-3',
                                  selecionado && 'border-primary/30 bg-background'
                                )}
                              >
                                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                                  <div className="flex min-w-0 flex-1 items-start gap-3">
                                    <Checkbox
                                      label={linhasPendentes.length > 1 ? linha.label : 'Selecionar'}
                                      name={`selecionar-${linha.key}`}
                                      checked={selecionado}
                                      onChange={(checked) => setSelecoesPagamento((prev) => ({
                                      ...prev,
                                      [linha.key]: {
                                        selected: checked,
                                      },
                                        }))}
                                      hint={[...resumoLinha].filter(Boolean).join(' · ')}
                                    />

                                    {!linhaUnica && (
                                      <div className="pt-1">
                                        <Badge color={financeiroBadge.color} size="sm">{financeiroBadge.label}</Badge>
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-2 md:justify-end">
                                    {editandoSessao ? (
                                      <div className="flex w-full flex-col gap-2 md:w-auto">
                                        <Input
                                          label="Valor da sessão"
                                          name={`valor-sessao-${linha.key}`}
                                          value={valorSessaoEditando[linha.key] ?? ''}
                                          onChange={(value) => setValorSessaoEditando((prev) => ({
                                            ...prev,
                                            [linha.key]: value,
                                          }))}
                                          disabled={salvandoSessaoId === linha.key}
                                        />
                                        {errosSessao[linha.key] && (
                                          <p className="text-xs text-error-600">{errosSessao[linha.key]}</p>
                                        )}
                                        <div className="flex gap-2">
                                          <Button
                                            type="button"
                                            variant="secondary"
                                            className="min-w-[80px] flex-1 md:max-w-[120px]"
                                            onClick={() => void handleSalvarValorSessao(linha)}
                                            loading={salvandoSessaoId === linha.key}
                                          >
                                            Salvar
                                          </Button>
                                          <Button
                                            type="button"
                                            variant="secondary"
                                            className="min-w-[80px] flex-1 md:max-w-[120px]"
                                            onClick={() => cancelarEdicaoSessao(linha.key)}
                                            disabled={salvandoSessaoId === linha.key}
                                          >
                                            Fechar
                                          </Button>
                                        </div>
                                      </div>
                                    ) : (
                                      <>
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="xs"
                                          className="h-auto px-2 py-1"
                                          onClick={() => abrirEdicaoSessao(linha)}
                                          title="Clique para editar valor da sessão"
                                        >
                                          Editar
                                        </Button>
                                        <p className={cn(
                                          'text-lg font-semibold',
                                          selecionado ? 'text-foreground' : 'text-muted-foreground'
                                        )}>
                                          {formatarMoeda(linha.saldo)}
                                        </p>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })()}
              </div>
            ))}
          </CardContent>

          <Divider className="my-0" />

          <CardFooter className="flex-col items-stretch gap-4 p-6 pt-6">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">
                {procedimentosSelecionadosCount} procedimento(s) selecionado(s)
                {linhasSelecionadasCount !== procedimentosSelecionadosCount
                  ? ` · ${linhasSelecionadasCount} ${selecionouApenasSessoes ? 'sessões' : 'linhas'}`
                  : ''}
              </span>
              <span className="text-2xl font-bold text-foreground">{formatarMoeda(totalSelecionado)}</span>
            </div>

            {hasRole(['admin']) && carteira?.pendencias?.map(d => (
              <div key={d.pagamento} className="my-3 rounded-lg border bg-muted/40 p-4 text-sm">
                <strong>Pagamento #{d.pagamento} · {formatarMoeda(d.centavos/100)} sem procedimento vinculado</strong>
                <p>Confira o histórico antes de liberar o crédito. O caixa permanece igual.</p>
                <button type="button" className="mt-2 font-medium text-primary underline" disabled={registrando || salvandoDestinos}
                  onClick={async()=>{
                    if (!window.confirm('Liberar '+formatarMoeda(d.centavos/100)+' do pagamento #'+d.pagamento+' como saldo deste cliente, sem nova entrada no caixa?')) return;
                    setRegistrando(true);
                    setError('');
                    try {
                      const res=await unitFetch('/api/atendimentos/'+id+'/saldo',{method:'PATCH',
                        headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});
                      const data=await res.json();
                      if(!res.ok) throw new Error(data.error || 'Confira o saldo.');
                      await carregarDados();
                      toast.success('Saldo disponível de '+formatarMoeda(data.saldo));
                    } catch(err) {setError(err instanceof Error?err.message:'Confira o saldo.');}
                    finally {setRegistrando(false);}
                  }}>Liberar {formatarMoeda(d.centavos/100)} como saldo</button>
              </div>
            ))}
            <form onSubmit={handleRegistrarPagamento} className="flex flex-col gap-4">
              {!carteira && hasRole(['admin','atendente']) && <p role="status" className="text-sm text-muted-foreground">
                Não foi possível consultar o saldo do cliente. <button type="button" className="underline" disabled={registrando} onClick={()=>void carregarDados()}>Atualizar</button>
              </p>}
              {formasPagamentoDisponiveis.length === 0 && (
                <Alert type="warning">
                  Cadastre uma forma ativa para receber novos pagamentos.
                </Alert>
              )}

              {!multiplasFormas ? (
                <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
                  <Select
                    label="Forma de pagamento"
                    name="forma_pagamento_id"
                    options={[...(disponivel>0?[{value:'saldo_cliente',label:'Usar saldo do cliente · '+formatarMoeda(disponivel/100)}]:[]),...formasPagamentoOptions, { value: String(CORTESIA.id), label: CORTESIA.grupo }]}
                    value={formaPagamentoId}
                    disabled={salvandoBonus || registrando}
                    onChange={valor => { setFormaPagamentoId(valor); setValorCredito(valor==='saldo_cliente' && limiteCredito>0 ? (limiteCredito/100).toFixed(2).replace('.',',') : ''); setBonusAberto(null); setAvaliadorBonus(''); }}
                    placeholder="Selecione..."
                  />
                  {usandoSaldo ? <>
                    <Input label="Valor do saldo a usar (R$)" name="valor_credito" value={valorCredito}
                      onChange={setValorCredito} disabled={registrando} required placeholder="0,00" />
                    <div className="rounded-xl border bg-muted/20 p-4 text-sm md:col-span-2 space-y-2" aria-live="polite">
                      <div className="flex justify-between"><strong>Crédito disponível</strong><strong>{formatarMoeda(disponivel/100)}</strong></div>
                      {creditoValido ? <>
                        {parcelasCredito.map(l=><div key={l.item+':'+l.etapa} className="flex justify-between gap-2">
                          <span>{l.nome}</span><span>{formatarMoeda(l.usar/100)}</span></div>)}
                        <div className="border-t pt-2 flex justify-between"><span>Crédito restante</span><span>{formatarMoeda((disponivel-usarCentavos)/100)}</span></div>
                        <div className="font-semibold flex justify-between"><span>Falta receber</span><span>{formatarMoeda(roundMoney(totalSelecionado-usarCentavos/100))}</span></div>
                      </> : <p>{limiteCredito>0?'Informe um valor de até '+formatarMoeda(limiteCredito/100)+'.':'Selecione os procedimentos para usar o saldo.'}</p>}
                    </div>
                  </> : cortesia ? <>
                    <Select label="Avaliador que concedeu a cortesia" name="avaliador_cortesia" required
                      value={avaliadorBonus} onChange={setAvaliadorBonus} disabled={salvandoBonus || !itemCortesia}
                      options={avaliadores.map(u=>({value:String(u.id),label:nomePessoa(u.nome)}))}
                      placeholder={avaliadores.length ? 'Selecione o avaliador' : 'Nenhum avaliador disponível nesta unidade'} />
                    <div className="rounded-xl border border-border bg-muted/20 p-4 text-sm md:col-span-2">
                      {itemCortesia ? <div className="flex flex-wrap justify-between gap-3">
                        <span>{nomeProcedimentoItem(itemCortesia)} · {formatarMoeda(totalSelecionado)}</span>
                        <strong>Valor a cobrar {formatarMoeda(0)}</strong>
                      </div> : 'Selecione um único procedimento inteiro, sem pagamentos anteriores, para conceder a cortesia.'}
                    </div>
                  </> : <>
                  <Input
                    label="Observações"
                    name="observacoes_pagamento"
                    value={observacoesPagamento}
                    onChange={setObservacoesPagamento}
                    placeholder="Ex: entrada do tratamento"
                  />
                  <div className="rounded-xl border border-border bg-muted/20 p-4 md:col-span-2">
                    <div className="grid gap-3 text-sm md:grid-cols-3">
                      <div>
                        <p className="text-xs uppercase tracking-wide text-muted-foreground">Bruto</p>
                        <p className="font-semibold">{formatarMoeda(resumoFormaSimples.bruto)}</p>
                      </div>
                      <div>
                        <p className="text-xs uppercase tracking-wide text-muted-foreground">Taxa</p>
                        <p className="font-semibold">{formatarMoeda(resumoFormaSimples.taxa)}</p>
                      </div>
                      <div>
                        <p className="text-xs uppercase tracking-wide text-muted-foreground">Líquido</p>
                        <p className="font-semibold text-success-700">{formatarMoeda(resumoFormaSimples.liquido)}</p>
                      </div>
                    </div>
                  </div>
                  </>}
                </div>
              ) : (
                <div className="flex flex-col gap-4 rounded-xl border border-border bg-muted/20 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium">Mais de uma forma de pagamento</p>
                      <p className="text-sm text-muted-foreground">
                        Divida o total selecionado em quantas formas precisar. A soma precisa fechar exatamente.
                      </p>
                    </div>
                    <Button type="button" variant="secondary" onClick={handleAdicionarForma}>
                      Adicionar forma
                    </Button>
                  </div>

                  <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
                    {formasPagamento.map((forma, index) => (
                      <div key={forma.id} className="grid gap-3 rounded-xl border border-border bg-background p-3 md:col-span-2 md:grid-cols-[minmax(0,1fr)_180px_120px]">
                        <Select
                          label={`Forma ${index + 1}`}
                          name={`forma-config-${forma.id}`}
                          options={formasPagamentoOptions}
                          value={forma.forma_pagamento_id}
                          onChange={(value) => setFormasPagamento((prev) => prev.map((atual) => (
                            atual.id === forma.id ? { ...atual, forma_pagamento_id: value } : atual
                          )))}
                          placeholder={formasPagamentoDisponiveis.length > 0 ? 'Selecione...' : 'Cadastre uma forma'}
                        />
                        <Input
                          label="Valor"
                          name={`forma-valor-${forma.id}`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={forma.valor}
                          onChange={(value) => setFormasPagamento((prev) => prev.map((atual) => (
                            atual.id === forma.id ? { ...atual, valor: value } : atual
                          )))}
                          placeholder="0,00"
                        />
                        <div className="flex items-end">
                          <Button
                            type="button"
                            variant="secondary"
                            className="w-full"
                            onClick={() => handleRemoverForma(forma.id)}
                            disabled={formasPagamento.length <= 2}
                          >
                            Remover
                          </Button>
                        </div>
                        <div className="md:col-span-3">
                          <p className="text-xs text-muted-foreground">
                            Taxa {formatarMoeda(resumoFormasPagamento[index]?.taxa ?? 0)} · Líquido {formatarMoeda(resumoFormasPagamento[index]?.liquido ?? 0)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_280px]">
                    <Textarea
                      label="Observações da cobrança"
                      name="observacoes_pagamento_composto"
                      value={observacoesPagamento}
                      onChange={setObservacoesPagamento}
                      placeholder="Ex: parte no PIX, parte no cartão"
                      rows={3}
                    />
                    <div className="rounded-xl border border-border bg-background p-4">
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">Fechamento</p>
                      <div className="mt-3 space-y-2 text-sm">
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Total selecionado</span>
                          <span className="font-semibold">{formatarMoeda(totalSelecionado)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Soma das formas</span>
                          <span className={cn('font-semibold', Math.abs(totalFormasPagamento - totalSelecionado) <= 0.01 ? 'text-success-600' : 'text-warning-600')}>
                            {formatarMoeda(totalFormasPagamento)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Taxa total</span>
                          <span className="font-semibold">{formatarMoeda(totalTaxaFormasPagamento)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Líquido total</span>
                          <span className="font-semibold text-success-700">{formatarMoeda(totalLiquidoFormasPagamento)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {usandoSaldo ? <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">O saldo não gera nova entrada no caixa. Após confirmar, receba a diferença por outra forma.</p>
                <Button type="submit" loading={registrando} disabled={!creditoValido || distribuir!==0 || salvandoDestinos || salvandoBonus || acordo!==null || enviandoOrcamento || bonusAberto!==null}>
                  Confirmar uso do saldo
                </Button>
              </div> : cortesia ? <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">Cortesia integral, sem taxa ou entrada no caixa.</p>
                <Button type="submit" loading={salvandoBonus}
                  disabled={!itemCortesia || !avaliadorBonus || registrando || salvandoDestinos || enviandoOrcamento || bonusAberto !== null}>
                  Confirmar cortesia
                </Button>
              </div> : <>
              <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                <p className="text-sm text-muted-foreground">
                  Precisa dividir em mais de uma forma?
                </p>
                <button
                  type="button"
                  className="text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                  onClick={() => setMultiplasFormas((prev) => !prev)}
                >
                  {multiplasFormas ? 'Usar uma forma só' : 'Abrir divisão'}
                </button>
              </div>

              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <p className="text-sm text-muted-foreground">
                  {multiplasFormas
                    ? 'A confirmação só libera quando a soma das formas bater exatamente com o total selecionado.'
                    : 'O método escolhido vale para todos os itens desta cobrança.'}
                </p>
                <Button
                  type="submit"
                  variant="secondary"
                  loading={registrando}
                  disabled={
                    acordo !== null || salvandoBonus || bonusAberto !== null || formasPagamentoDisponiveis.length === 0 ||
                    totalSelecionado <= 0 ||
                    (multiplasFormas && Math.abs(totalFormasPagamento - totalSelecionado) > 0.01)
                  }
                >
                  Confirmar pagamento
                </Button>
              </div>
              </>}
            </form>
          </CardFooter>
        </Card>

        {podeGerenciarDestinos && (
        <Card noPadding className="overflow-hidden">
          <CardHeader>
            <CardTitle>Destino</CardTitle>
            <CardDescription>
              Defina o destino de cada item.
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-col gap-4 pt-6">
            {atendimento.itens.filter(item => linhasPorItem.has(item.id)).map((item) => (
              <div key={`destino-${item.id}`} className="rounded-xl border border-border bg-background">
                {(() => {
                  const itemLinhas = linhasPorItem.get(item.id) ?? [];
                  const plano=planos[item.id];
                  const quitado = item.valor_pago + 0.001 >= (item.valor_final ?? item.valor);
                  const saldoItem = quitado ? 0 : itemLinhas.reduce((sum, linha) => sum + linha.saldo, 0);
                  const quantidadeVisualLinhas = plano?.length || item.etapas?.length || itemLinhas.length;
                  const linhaUnica = itemLinhas.length === 1;
                  const financeiroItemBadge = getFinanceiroBadge(item.financeiro_status ?? 'nao_pago', saldoItem);
                  const operacaoItemBadge = getOperacaoBadge(item.status);
                  const resumoFinanceiroItem = getResumoFinanceiroPartes(item.valor_pago, saldoItem);

                  return (
                    <div className="flex flex-col gap-4 p-4">
                      <div className="flex flex-col gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">{nomeProcedimentoItem(item)}</p>
                          {item.bonus?<Badge color="green" size="sm">Cortesia · {nomePessoa(item.bonus.nome)}</Badge>:<Badge color={financeiroItemBadge.color} size="sm">{financeiroItemBadge.label}</Badge>}
                          {operacaoItemBadge && (
                            <Badge color={operacaoItemBadge.color} size="sm">{operacaoItemBadge.label}</Badge>
                          )}
                          {quantidadeVisualLinhas > 1 && (
                            <Badge color="gray" size="sm">
                              {plano || item.etapas?.length ? `${quantidadeVisualLinhas} sessões` : `${quantidadeVisualLinhas} linhas`}
                            </Badge>
                          )}
                        </div>
                        {resumoFinanceiroItem.length > 0 && (
                          <p className="text-sm text-muted-foreground">
                            {resumoFinanceiroItem.join(' · ')}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col gap-3">
                        {item.status==='concluido' ? <p className="text-sm text-muted-foreground">Procedimento concluído. Histórico preservado.</p> : plano ? <div className="divide-y divide-border">
                          {plano.map((e,idx)=>{
                            const chave=item.id+'-'+idx;
                            const atualizar=(values:Partial<Escolha>)=>setPlanos(prev=>({...prev,[item.id]:prev[item.id].map((v,j)=>({...v,manter:false,...(j===idx?values:{})}))}));
                            const passada=e.acao==='anterior', agendar=e.acao==='agendar';
                            return <div key={chave} className="space-y-2 py-3">
                              {e.nome && <p className="text-sm font-medium">{idx+1}. {e.nome}</p>}
                              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                <Select label="Destino" name={'destino-'+chave}
                                  options={item.quitacao_dinheiro && idx===0 ? [{value:'fazer_hoje',label:'Fazer hoje'}] : [...(hasRole(['admin','atendente']) && !item.quitacao_dinheiro?[{value:'anterior',label:'Realizado anteriormente'}]:[]),...DESTINO_OPTIONS]}
                                  value={e.acao} onChange={valor=>atualizar({acao:valor as Escolha['acao'],dia:'',hora:''})}/>
                                {(passada||agendar) && <div className="space-y-2">
                                  <Input key={e.acao} type="date" autoFocus name={'data-'+chave} label={passada?'Data da realização':'Data do agendamento'} required
                                    min={passada?undefined:getClinicDateKey()} max={passada?addDaysToClinicDateKey(getClinicDateKey(),-1):undefined}
                                    value={e.dia} onChange={dia=>atualizar({dia})}/>
                                  {agendar && <label className="block text-sm">Horário (opcional)
                                    <input type="time" className="mt-1 block w-full rounded-lg border bg-background p-2" value={e.hora} onChange={ev=>atualizar({hora:ev.target.value})}/>
                                  </label>}
                                </div>}
                                {e.acao!=='deixar_data_em_aberto' && <Select label={passada?'Dentista responsável':'Executor'} name={'dentista-'+chave} required={passada}
                                  options={executoresOptions} value={e.dentista} placeholder={passada?'Selecione o dentista':'Sem executor'} onChange={dentista=>atualizar({dentista})}/>}
                              </div>
                            </div>;
                          })}
                          {plano[0]?.acao==='anterior' && !!item.possui_agendamento_ativo && (
                            <p className="pt-2 text-sm text-muted-foreground">Ao salvar, a realização anterior substitui a previsão sem data ou reserva vencida deste procedimento. Horários de hoje ou futuros precisam ser conferidos na Agenda.</p>
                          )}
                          {plano[0]?.manter && <p className="pt-2 text-sm text-muted-foreground">Agendamento existente. Se não alterar este procedimento, o horário será mantido.</p>}
                          {erroEtapas(plano) && <p role="alert" className="pt-2 text-sm text-destructive">{erroEtapas(plano)}</p>}
                        </div> : itemLinhas.map((linha) => {
                          const statusSeguro = getDestinoStatusSeguro(linha, destinos[linha.key]?.status ?? (linha.saldo > 0 ? 'agendar' : 'fazer_hoje'));
                          const mostrarData = statusSeguro === 'agendar';
                          const mostrarExecutor = ['fazer_hoje', 'agendar'].includes(statusSeguro);
                          const financeiroBadge = getFinanceiroBadge(linha.financeiroStatus, linha.saldo);
                          const executorValue = destinos[linha.key]?.executorId ?? '';

                          return (
                            <div key={linha.key} className="rounded-xl border border-border p-3">
                              <div className="flex flex-col gap-3">
                                    {!linhaUnica && (
                                      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                                        <div className="flex flex-col gap-1">
                                          <div className="flex flex-wrap items-center gap-2">
                                            <Badge color={financeiroBadge.color} size="sm">{financeiroBadge.label}</Badge>
                                            <p className="font-medium">{linha.label}</p>
                                          </div>
                                          <p className="text-sm text-muted-foreground">
                                            {formatarMoeda(linha.valor)}
                                          </p>
                                        </div>
                                      </div>
                                    )}

                                <div className={cn(
                                  'grid gap-3',
                                  mostrarData && mostrarExecutor
                                    ? 'md:grid-cols-3'
                                    : mostrarData || mostrarExecutor
                                      ? 'md:grid-cols-2'
                                      : 'md:grid-cols-1'
                                )}>
                                  <Select label="Destino" name={'destino-'+linha.key} options={getDestinoOptionsByLinha(linha)}
                                    value={statusSeguro} onChange={valor=>setDestinos(prev=>({...prev,[linha.key]:{...prev[linha.key],status:valor as DestinoAcao}}))}/>
                                  {mostrarData && <div className="space-y-2">
                                    <Input label="Data do agendamento" name={'data-'+linha.key} type="date" required
                                      value={destinos[linha.key]?.data?.slice(0,10) ?? ''}
                                      onChange={dia=>setDestinos(prev=>({...prev,[linha.key]:{...prev[linha.key],
                                        data:dia?dia+(prev[linha.key]?.data?.slice(10)??''):''}}))}/>
                                    <label className="block text-sm">Horário (opcional)
                                      <input type="time" className="mt-1 block w-full rounded-lg border bg-background p-2"
                                        disabled={!destinos[linha.key]?.data} value={destinos[linha.key]?.data?.slice(11,16)??''}
                                        onChange={e=>{const hora=e.target.value;setDestinos(prev=>({...prev,[linha.key]:{...prev[linha.key],
                                          data:prev[linha.key].data.slice(0,10)+(hora?'T'+hora:'')}}));}}/>
                                    </label>
                                  </div>}

                                  {mostrarExecutor && (
                                    <Select
                                      label="Executor"
                                      name={`executor-${linha.key}`}
                                      options={executoresOptions}
                                      value={executorValue}
                                      onChange={(value) => setDestinos((prev) => ({
                                        ...prev,
                                        [linha.key]: {
                                          ...prev[linha.key],
                                          executorId: value,
                                        },
                                      }))}
                                      placeholder="Sem executor"
                                    />
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            ))}
          </CardContent>

          <Divider className="my-0" />

          <CardFooter className="flex-col items-stretch gap-4 p-6 pt-6">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <div className="rounded-xl border border-border bg-muted/40 p-3 text-sm">
              <p className="text-muted-foreground">Fazer hoje</p>
              <p className="mt-1 font-semibold">{resumoDestinos.fazer_hoje}</p>
            </div>
            <div className="rounded-xl border border-border bg-muted/40 p-3 text-sm">
              <p className="text-muted-foreground">Agendar</p>
              <p className="mt-1 font-semibold">{resumoDestinos.agendar}</p>
            </div>
            <div className="rounded-xl border border-border bg-muted/40 p-3 text-sm">
                <p className="text-muted-foreground">Sem data</p>
                <p className="mt-1 font-semibold">{resumoDestinos.deixar_data_em_aberto}</p>
              </div>
            </div>

            {resumoDestinos.anterior>0 && <p className="text-sm font-medium">Realizados anteriormente · {resumoDestinos.anterior} para a fila de execução</p>}
            {temItensHojePlanejados && dispensaTermo && <p className="text-sm font-medium">Termo dispensado neste atendimento.</p>}
            {temItensHojePlanejados && !dispensaTermo && <TermoExecucao atendimentoId={id} clienteId={atendimento.cliente_id} onChange={setTermoOk} />}
            <Button disabled={!linhasDestino.some(l=>!planos[l.itemId]?.[0]?.manter) || acordo !== null || registrando || salvandoBonus || bonusAberto !== null || (temItensHojePlanejados && !dispensaTermo && !termoOk) || Object.values(planos).some(erroEtapas)} className="w-full" onClick={() => void handleSalvarDestinos()} loading={salvandoDestinos}>
              {labelAcaoDestinos}
            </Button>
          </CardFooter>
        </Card>
        )}
      </div>
      )}

      <Card noPadding>
        <CardHeader>
          <div className="flex flex-col gap-1">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Histórico</p>
            <CardTitle>Pagamentos registrados</CardTitle>
            <CardDescription>
              Confira os lançamentos deste atendimento.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-3 pt-0">
          {carteira?.usos.map(uso=><div key={uso.id} className="rounded-lg border p-3 text-sm">
            <strong>Saldo do cliente · {formatarMoeda(uso.valor)}</strong>
            <p>{uso.nome} · {formatarDataHora(uso.created_at)} · Sem entrada no caixa</p>
          </div>)}
          {!carteira?.usos.length && pagamentos.length === 0 && <p className="text-sm text-muted-foreground">Nenhum pagamento registrado.</p>}
          {pagamentos.map((pagamento) => (
            <div key={pagamento.id} className="flex flex-col gap-3 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{formatarMoeda(pagamento.valor_total)}</p>
                    <Badge color={pagamento.cancelado ? 'red' : 'green'} size="sm">
                      {pagamento.cancelado ? 'Cancelado' : pagamento.formas.length > 1 ? 'Cobrança composta' : getPagamentoLabel(pagamento.formas[0] ?? { metodo: '' })}
                    </Badge>
                    {pagamento.formas.length > 1 && (
                      <Badge color="gray" size="sm">{pagamento.formas.length} formas</Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {formatarDataHora(pagamento.created_at)}
                    {nomePessoa(pagamento.recebido_por_nome) ? ` · ${nomePessoa(pagamento.recebido_por_nome)}` : ''}
                  </p>
                </div>
                <Badge color={pagamento.cancelado ? 'red' : 'green'} size="sm">
                  {pagamento.cancelado ? 'Inativo' : 'Ativo'}
                </Badge>
              </div>

              {pagamento.formas.length > 0 && (
                <div className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3">
                  {pagamento.formas.map((forma) => (
                    <div key={forma.id} className="flex items-center justify-between gap-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge color={forma.cancelado ? 'red' : 'gray'} size="sm">
                          {getPagamentoLabel(forma)}
                        </Badge>
                        <span className="text-muted-foreground">{formatarDataHora(forma.created_at)}</span>
                      </div>
                      <div className="text-right">
                        <span className="font-medium">{formatarMoeda(forma.valor)}</span>
                        <p className="text-xs text-muted-foreground">
                          Líquido {formatarMoeda(forma.valor_liquido ?? forma.valor)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {pagamento.observacoes && <p className="text-sm text-muted-foreground">{pagamento.observacoes}</p>}
              {!pagamento.cancelado && hasRole(['admin', 'atendente']) && (
                <Button variant="secondary" onClick={() => setPagamentoParaCancelar({
                  atendimentoId: Number(id),
                  pagamentoId: pagamento.pagamento_representante_id,
                  valorTotal: pagamento.valor_total,
                  quantidadeFormas: pagamento.formas.length,
                })}>
                  Cancelar pagamento
                </Button>
              )}
              {Boolean(pagamento.cancelado) && pagamento.motivo_cancelamento && (
                <p className="text-sm text-muted-foreground">Motivo: {pagamento.motivo_cancelamento}</p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
      <CancelarPagamentoDialog
        pagamento={pagamentoParaCancelar}
        onClose={() => setPagamentoParaCancelar(null)}
        onCancelado={() => {
          setPagamentoParaCancelar(null);
          setError('');
          toast.success('Pagamento cancelado.');
          void carregarDados();
        }}
      />
    </div>
  );
}
