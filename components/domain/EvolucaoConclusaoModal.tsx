'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';
import { getClinicDateKey } from '@/lib/time';
import { beneficiosDaSessao, lerTratamento } from '@/lib/procedimentos/tratamentos';

import { useEffect, useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Modal,
  Spinner,
  Textarea,
} from '@/components/ui';

const MIN_CARACTERES = 10;

export interface EvolucaoConclusaoItem {
  id: number;
  label: string;
  etapas_valores?: string | null;
  executor_id: number | null;
  executor_nome: string | null;
  status: string;
  possui_agendamento_ativo?: number;
}

export interface EvolucaoConclusaoResultado {
  atendimento_id: number;
  item_ids: number[];
  executor_id: number;
  registrado_por_id: number;
  atendimento_finalizado: boolean;
  atendimento_voltou_para_pagamento: boolean;
}

export interface EvolucaoConclusaoModalProps {
  open: boolean;
  onClose: () => void;
  itens: EvolucaoConclusaoItem[];
  itemIdsIniciais: number[];
  registradorNome: string;
  registroAssistido?: boolean;
  dataRealizacao?: string;
  onDataRealizacaoChange?: (dia:string)=>void;
  dataAnteriorInformada?: boolean;
  onSuccess: (resultado: EvolucaoConclusaoResultado) => void | Promise<void>;
}

function itemElegivel(item: EvolucaoConclusaoItem): boolean {
  return item.executor_id !== null
    && ['pago', 'programado', 'executando'].includes(item.status)
    && Number(item.possui_agendamento_ativo ?? 0) !== 1;
}

export default function EvolucaoConclusaoModal({
  open,
  onClose,
  itens,
  itemIdsIniciais,
  registradorNome,
  registroAssistido = false,
  dataRealizacao, dataAnteriorInformada, onDataRealizacaoChange,
  onSuccess,
}: EvolucaoConclusaoModalProps) {
  const unitFetch = useUnitFetch();
  const [selecionados, setSelecionados] = useState<number[]>([]);
  const [avancos, avancar] = useState<Record<number,number>>({});
  const [beneficios, selecionarBeneficios] = useState<Record<number,string[]>>({});
  const [descricao, setDescricao] = useState('');
  const [observacoes, setObservacoes] = useState('');
  const [erro, setErro] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const idsIniciaisKey = itemIdsIniciais.join(',');
  const itemInicial = itens.find((item) => itemIdsIniciais.includes(item.id));
  const executorId = itemInicial?.executor_id ?? null;
  const executorNome = nomePessoa(itemInicial?.executor_nome) ?? 'Executor não identificado';
  const idsObrigatorios = new Set(itemIdsIniciais);
  const elegiveis = itens.filter((item) => itemElegivel(item) && item.executor_id === executorId);

  useEffect(() => {
    if (!open) return;

    const elegiveisIds = new Set(elegiveis.map((item) => item.id));
    setSelecionados(itemIdsIniciais.filter((id) => elegiveisIds.has(id)));
    selecionarBeneficios({});
    avancar({});
    setDescricao('');
    setObservacoes('');
    setErro('');
    setConfirmando(false);
    // A abertura do modal define uma nova operação; mudanças posteriores na lista não devem apagar o formulário.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, idsIniciaisKey]);

  const fechar = () => {
    if (salvando) return;
    setConfirmando(false);
    onClose();
  };

  const prepararConfirmacao = () => {
    if (salvando || confirmando) return;
    if (onDataRealizacaoChange && (!dataRealizacao || dataRealizacao>getClinicDateKey())) {
      setErro('Informe hoje ou uma data anterior.');
      return;
    }
    if (selecionados.length === 0) {
      setErro('Selecione ao menos um procedimento.');
      return;
    }
    if (descricao.trim().length < MIN_CARACTERES) {
      setErro(`A descrição da evolução deve ter no mínimo ${MIN_CARACTERES} caracteres.`);
      return;
    }

    setErro('');
    setConfirmando(true);
  };

  const concluir = async () => {
    if (salvando) return;
    setSalvando(true);
    setErro('');
    try {
      const response = await unitFetch('/api/execucao/evolucoes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item_ids: selecionados,
          ...(dataRealizacao && onDataRealizacaoChange ? {realizado_em:dataRealizacao} : {}),
          ...(Object.keys(avancos).length ? {avancos} : {}),
          ...(Object.keys(beneficios).length ? {beneficios} : {}),
          descricao: descricao.trim(),
          observacoes: observacoes.trim(),
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        setErro(data.error || 'Não foi possível concluir os procedimentos.');
        setConfirmando(false);
        return;
      }

      await onSuccess(data as EvolucaoConclusaoResultado);
      setConfirmando(false);
      onClose();
    } catch {
      setErro('Não foi possível concluir os procedimentos. Tente novamente.');
      setConfirmando(false);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <>
      <Modal
        isOpen={open}
        onClose={fechar}
        title="Nova evolução clínica"
        description="Registre o atendimento clínico antes de concluir os procedimentos."
        size="lg"
        footer={(
          <>
            <Button variant="ghost" onClick={fechar} disabled={salvando}>
              Cancelar
            </Button>
            <Button onClick={prepararConfirmacao} disabled={salvando || confirmando || selecionados.length === 0}>
              {salvando ? <Spinner size="sm" /> : <FileCheck2 data-icon="inline-start" />}
              Salvar prontuário e concluir
            </Button>
          </>
        )}
      >
        {elegiveis.length === 0 && <Alert type="warning" title="Nenhum procedimento disponível">Este procedimento já possui prontuário ou uma pendência que impede a conclusão. Feche esta janela e atualize o procedimento para revisar.</Alert>}
        <div className="flex flex-col gap-4">
          {registroAssistido && (
            <Alert type="info" title="Registro assistido pela recepção">
              <span className="block">Executor responsável: <strong>{executorNome}</strong></span>
              <span className="block">Registrado por: <strong>{registradorNome}</strong></span>
            </Alert>
          )}

          {onDataRealizacaoChange ? <label className="block text-sm font-medium">Data da realização
            <input type="date" className="input mt-1 w-full" required max={getClinicDateKey()}
              value={dataRealizacao ?? ''} disabled={confirmando || salvando}
              onChange={e=>onDataRealizacaoChange(e.target.value)}/>
          </label> : dataRealizacao && <p className="text-sm font-semibold">Realização em {dataRealizacao.split('-').reverse().join('/')}</p>}
          {erro && <Alert type="error">{erro}</Alert>}

          <fieldset className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-medium text-foreground">Procedimentos desta evolução</legend>
            {elegiveis.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 rounded-md border border-border/70 p-3">
                <Checkbox
                  name={`evolucao_item_${item.id}`}
                  label={item.label}
                  hint={idsObrigatorios.has(item.id) ? 'Procedimento que iniciou este registro' : 'Mesmo executor responsável'}
                  checked={selecionados.includes(item.id)}
                  disabled={idsObrigatorios.has(item.id) || salvando}
                  onChange={(checked) => {
                    setSelecionados((atuais) => checked
                      ? [...new Set([...atuais, item.id])]
                      : atuais.filter((id) => id !== item.id));
                  }}
                />
                <Badge color={item.status === 'executando' ? 'orange' : 'blue'} size="sm">
                  {item.status === 'executando' ? 'Em execução' : 'Pago'}
                </Badge>
              </div>
            ))}
          </fieldset>

          {elegiveis.filter(i=>selecionados.includes(i.id)).map(i=>{
            const t=lerTratamento(i.etapas_valores);
            if (!t) return null;
            return <div key={i.id} className="space-y-2 rounded-lg bg-muted/50 p-3 text-sm">
              <strong>{i.label}</strong>
              {t.etapas.length > 1 && (dataAnteriorInformada || t.historico || t.numero > 1 || t.tipo === 'manutencao') && (
                <details>
                  <summary className="cursor-pointer">Ver todas as sessões</summary>
                  <ol className="ml-5 mt-1 list-decimal">
                    {t.etapas.map((nome, idx) => (
                      <li key={idx} className={idx + 1 === t.numero ? 'font-semibold' : undefined}>
                        {nome}{idx + 1 < t.numero ? ' · Concluída' : idx + 1 === t.numero ? ' · Atual' : ''}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              {t.tipo==='entrega' && !t.historico && !t.programadas && !dataAnteriorInformada && t.numero<t.etapas.length && <label className="block">Última etapa realizada nessa data
                <select className="mt-1 block w-full rounded-md border bg-background p-2" value={avancos[i.id]??t.numero}
                  disabled={salvando} onChange={e=>avancar({...avancos,[i.id]:Number(e.target.value)})}>
                  {t.etapas.map((nome,idx)=>idx+1>=t.numero && <option key={idx} value={idx+1}>{idx+1}. {nome}</option>)}
                </select></label>}
              {t.numero===0 ? <p>Montagem do aparelho. A primeira manutenção será prevista para 30 dias após a montagem.</p> : t.tipo==='variavel' ? <Checkbox label="Continuar este tratamento em outra sessão" name={'continuar-'+i.id}
                hint="Marque para liberar o retorno sem nova cobrança e deixar a comissão para a conclusão."
                checked={avancos[i.id]===t.numero+1} disabled={salvando} onChange={v=>avancar({...avancos,[i.id]:t.numero+Number(v)})}/>
              : <p>{(avancos[i.id]??t.numero)===t.etapas.length ? (t.tipo==='entrega'?'Entrega final. A comissão integral de execução será atribuída ao executor.':'Última manutenção do plano.')
                : t.historico?.length ? 'Após esta evolução, a próxima etapa seguirá para a fila de execução.' : t.legado ? 'A próxima manutenção ficará disponível em Planos de Ortodontia, sem nova cobrança.' : 'Após esta evolução, a próxima sessão ficará disponível na Agenda, sem nova cobrança.'}</p>}
              {t.legado && t.extras?.length ? <p>Confira o histórico anterior. Marque apenas os benefícios realizados nesta visita.</p> : null}
              {beneficiosDaSessao(t).map(b=>{
                return <Checkbox key={b} label={b==='Limpeza'?'Profilaxia':b} name={'beneficio-'+i.id+b}
                  checked={!!beneficios[i.id]?.includes(b)} disabled={salvando}
                  onChange={v=>selecionarBeneficios(old=>({...old,[i.id]:v?[...(old[i.id]??[]),b]:(old[i.id]??[]).filter(x=>x!==b)}))}/>;
              })}
            </div>;
          })}
          <Textarea
            label="Descrição clínica"
            name="descricao_evolucao"
            value={descricao}
            onChange={setDescricao}
            placeholder="Descreva os procedimentos realizados, materiais, técnicas e condutas..."
            minLength={MIN_CARACTERES}
            hint={`Mínimo de ${MIN_CARACTERES} caracteres.`}
            required
            disabled={salvando}
            rows={6}
          />

          <Textarea
            label="Observações"
            name="observacoes_evolucao"
            value={observacoes}
            onChange={setObservacoes}
            placeholder="Cuidados pós-procedimento, retornos ou orientações..."
            disabled={salvando}
            rows={3}
          />
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={confirmando}
        onClose={() => !salvando && setConfirmando(false)}
        onConfirm={concluir}
        title="Confirmar conclusão clínica"
        message={`Salvar esta evolução e concluir ${selecionados.length} procedimento${selecionados.length === 1 ? '' : 's'} de ${executorNome}? A conclusão não pode ser desfeita por esta tela.`}
        confirmLabel="Salvar e concluir"
        type="warning"
        loading={salvando}
      />
    </>
  );
}
