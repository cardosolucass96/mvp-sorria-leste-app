'use client';

import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import { formatarMoeda, nomeProcedimentoItem } from '@/lib/utils/formatters';
import { opcoesProcedimentos, type ProcedimentoCatalogo } from '@/lib/procedimentos/catalogo';
import { Button, useToast } from '@/components/ui';
import Modal from '@/components/ui/Modal';
import SearchableSelect from '@/components/ui/SearchableSelect';
import SeletorDentes, { type DenteFaceInput } from '@/components/SeletorDentes';
import { podeOrcar } from './useOrcamentoAberto';

type Item = Parameters<typeof podeOrcar>[0] & {
  procedimento_id: number;
  possui_agendamento_ativo?: number;
  dente_unico?: string | null;
};
type Procedimento = ProcedimentoCatalogo & { valor: number; por_dente: number; tem_face: number };
type Props = {
  atendimento: { id: number; status: string; itens: Item[] };
  item: Item;
  atualizar: () => Promise<unknown>;
  disabled: boolean;
};
const saldo = (i: Item) => Math.round((i.valor_final ?? i.valor) * 100) - Math.round(i.valor_pago * 100);
const moeda = (centavos: number) => formatarMoeda(centavos / 100);

export default function TrocarProcedimento({ atendimento, item, atualizar, disabled }: Props) {
  const { hasRole } = useAuth();
  const unitFetch = useUnitFetch();
  const { toast } = useToast();
  const [aberto, abrir] = useState(false);
  const [catalogo, setCatalogo] = useState<Procedimento[]>([]);
  const [escolha, escolher] = useState('');
  const [destino, definirDestino] = useState('');
  const [dentes, setDentes] = useState<DenteFaceInput[]>([]);
  const [chave, setChave] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, salvar] = useState(false);
  if (atendimento.status !== 'aguardando_pagamento' || !hasRole(['admin', 'atendente'])
    || !podeOrcar(item) || !item.valor_pago || item.possui_agendamento_ativo) return null;

  async function iniciar() {
    escolher('');
    definirDestino('');
    setDentes([]);
    setChave(crypto.randomUUID());
    setErro('');
    abrir(true);
    try {
      const res = await unitFetch('/api/procedimentos');
      if (!res.ok) throw new Error();
      setCatalogo(await res.json());
    } catch {
      setErro('Não foi possível carregar o catálogo. Feche e abra novamente para tentar de novo.');
    }
  }

  const outros = atendimento.itens.filter(i => i.id !== item.id && podeOrcar(i) && !i.possui_agendamento_ativo);
  const existente = outros.find(i => escolha === 'item-' + i.id);
  const novo = catalogo.find(p => escolha === 'novo-' + p.id);
  const pago = Math.round(item.valor_pago * 100);
  const devido = existente ? saldo(existente) : Math.round((novo?.valor ?? 0) * 100);
  const aplicado = Math.min(pago, devido);
  const podeConfirmar = devido > 0 && !!destino && (!novo?.por_dente || dentes.length === 1);

  async function confirmar() {
    if (!podeConfirmar || salvando) return;
    salvar(true);
    setErro('');
    try {
      const res = await unitFetch(`/api/atendimentos/${atendimento.id}/trocar-procedimento`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': chave },
        body: JSON.stringify({ item_id: item.id, destino_original: destino, pago_centavos: pago,
          saldo_destino_centavos: devido, item_destino_id: existente?.id, procedimento_id: novo?.id, dentes }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErro(data.error || 'Não foi possível trocar o procedimento.');
        return;
      }
      abrir(false);
      toast.success(`Troca concluída. ${formatarMoeda(data.aplicado)} reaproveitados.` +
        (data.credito ? ` Crédito no saldo do cliente de ${formatarMoeda(data.credito)}.` : ''));
      await atualizar();
    } catch {
      setErro('Não foi possível confirmar o resultado. Tente novamente com os mesmos dados.');
    } finally {
      salvar(false);
    }
  }

  return (
    <>
      <Button type="button" title="Trocar procedimento" aria-label={`Trocar procedimento — ${nomeProcedimentoItem(item)}`}
        size="icon" variant="ghost" disabled={disabled || salvando} onClick={() => void iniciar()}>
        <Pencil className="size-4" aria-hidden />
      </Button>
      {aberto && <Modal isOpen onClose={() => !salvando && abrir(false)} title="Trocar procedimento" size="lg"
        description={`${nomeProcedimentoItem(item)} · ${moeda(pago)} já pagos`}
        footer={<>
          <Button variant="ghost" disabled={salvando} onClick={() => abrir(false)}>Cancelar</Button>
          <Button disabled={!podeConfirmar} loading={salvando} onClick={() => void confirmar()}>Confirmar troca</Button>
        </>}>
        <div className="space-y-5">
          <SearchableSelect label="Usar o pagamento em" name="novo-procedimento" placeholder="Escolha outro procedimento"
            value={escolha} disabled={salvando} onChange={valor => { escolher(valor); setDentes([]); }}
            options={[
              ...outros.map(i => ({ value: 'item-' + i.id, label: `${nomeProcedimentoItem(i)} · saldo ${moeda(saldo(i))}`, group: 'Neste atendimento' })),
              ...opcoesProcedimentos(catalogo.filter(p => p.id !== item.procedimento_id && p.valor > 0),
                p => `${p.nome} · ${formatarMoeda(p.valor)}`).map(o => ({ ...o, value: 'novo-' + o.value, group: 'Adicionar do catálogo' })),
            ]} />
          {!!novo?.por_dente && <div>
            <p className="text-sm font-medium">Selecione um dente para a troca</p>
            <SeletorDentes valor={dentes} onChange={setDentes} disabled={salvando} mostrarFaces={!!novo.tem_face} />
          </div>}
          <fieldset disabled={salvando} className="space-y-2">
            <legend className="mb-2 text-sm font-semibold">O que fazer com o procedimento original?</legend>
            {[
              ['orcamento', 'Voltar para Orçamentos em Aberto', `O valor integral de ${moeda(saldo(item) + pago)} ficará disponível para negociação.`],
              ['desistencia', 'Registrar desistência', 'Manter apenas no histórico do cliente.'],
            ].map(([valor, titulo, texto]) => (
              <label key={valor} className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                <input type="radio" name="destino-original" className="mt-1 accent-primary" checked={destino === valor} onChange={() => definirDestino(valor)} />
                <span className="text-sm"><strong>{titulo}</strong><span className="block text-muted-foreground">{texto}</span></span>
              </label>
            ))}
          </fieldset>
          {devido > 0 && <dl aria-live="polite" className="space-y-2 rounded-xl bg-muted/50 p-4 text-sm">
            {([['Valor reaproveitado', aplicado], ['Falta cobrar', devido - aplicado], ['Crédito para o cliente', pago - aplicado]] as const)
              .map(([rotulo, valor]) => <div className="flex justify-between" key={rotulo}><dt>{rotulo}</dt><dd className="font-semibold">{moeda(valor)}</dd></div>)}
          </dl>}
          {erro && <p role="alert" className="text-sm text-error-600">{erro}</p>}
        </div>
      </Modal>}
    </>
  );
}
