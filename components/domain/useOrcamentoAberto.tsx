'use client';

import { useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { Button, useToast } from '@/components/ui';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { useAuth } from '@/contexts/AuthContext';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';

type Item = {
  quitacao_dinheiro?: string | null;
  id: number;
  atendimento_id?: number;
  procedimento_nome: string;
  status: string;
  valor: number;
  valor_final: number | null;
  valor_pago: number;
  em_orcamento?: number;
};

export function podeOrcar(item: Item) {
  return !item.quitacao_dinheiro && !item.em_orcamento && (item.status === 'pendente' || (item.status === 'pago' && item.valor_pago > 0))
    && (item.valor_pago ?? 0) + 0.001 < (item.valor_final ?? item.valor);
}

export function useOrcamentoAberto(atualizar: () => Promise<unknown>, atendimentoId?: number) {
  const { hasRole } = useAuth();
  const unitFetch = useUnitFetch();
  const { toast } = useToast();
  const [selecao, selecionar] = useState<Item[]>([]);
  const [enviando, setEnviando] = useState(false);

  async function enviar() {
    if (enviando || !selecao.length) return;
    setEnviando(true);
    let enviados = 0;
    try {
      // A ficha pode reunir procedimentos de várias visitas. Enviar apenas os IDs confirmados.
      const visitas = new Map<number, number[]>();
      for (const item of selecao) {
        const id = item.atendimento_id ?? atendimentoId;
        if (!id) throw new Error('Atendimento não identificado.');
        const ids = visitas.get(id) ?? [];
        ids.push(item.id);
        visitas.set(id, ids);
      }
      for (const [id, itens] of visitas) {
        const res = await unitFetch(`/api/atendimentos/${id}/orcamento`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itens }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Falha ao enviar para orçamento.');
        enviados += data.enviados;
      }
      toast.success(enviados === 1 ? 'Procedimento enviado para Orçamentos em Aberto.' : `${enviados} procedimentos enviados para Orçamentos em Aberto.`);
    } catch (err) {
      toast.error((enviados ? `${enviados} enviados. ` : '') + (err instanceof Error ? err.message : 'Erro ao enviar para orçamento.'));
    } finally {
      selecionar([]);
      try {
        if (await atualizar() === false) throw new Error();
      } catch {
        toast.error('Atualize a página para conferir os procedimentos.');
      } finally {
        setEnviando(false);
      }
    }
  }

  function botao(itens: Item[], todos = false, bloqueado = false, rotuloLote?: string) {
    const elegiveis = itens.filter(podeOrcar);
    if (!hasRole(['admin', 'atendente']) || !elegiveis.length) return null;
    return (
      <Button type="button" variant={todos ? 'outline' : 'ghost'} size={todos ? 'sm' : 'icon'}
        title={todos ? 'Enviar todos os saldos pendentes para orçamento em aberto' : 'Enviar para orçamento em aberto'}
        className={todos
          ? 'border-primary/30 text-primary hover:bg-primary/10 hover:text-primary whitespace-normal'
          : 'shrink-0 rounded-lg bg-primary/5 text-primary hover:bg-primary/15 hover:text-primary'}
        disabled={enviando || bloqueado}
        onClick={event => {
          event.preventDefault();
          event.stopPropagation();
          selecionar(elegiveis);
        }}>
        <ClipboardList className="size-4 shrink-0" aria-hidden />
        {todos ? (rotuloLote ?? `Orçar todos (${elegiveis.length})`) : (
          <span className="sr-only">Enviar para orçamento em aberto — {elegiveis[0].procedimento_nome}</span>
        )}
      </Button>
    );
  }

  const descricao = selecao.length === 1
    ? `${selecao[0].procedimento_nome} ficará na ficha do cliente.`
    : `${selecao.length} procedimentos da unidade atual ficarão na ficha do cliente.`;
  const dialogo = selecao.length > 0 && (
    <ConfirmDialog isOpen type="info" loading={enviando} onClose={() => selecionar([])}
      title="Enviar para Orçamentos em Aberto?"
      message={`${descricao} Só o saldo pendente vai para o orçamento. Se não restarem itens na avaliação ou no pagamento, o atendimento será finalizado.`}
      confirmLabel="Enviar para orçamento" onConfirm={() => void enviar()} />
  );
  return { botao, dialogo, enviando };
}
