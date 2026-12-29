'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, Card } from '@/components/ui';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import { formatarMoeda } from '@/lib/utils/formatters';

type Item = {
  id: number;
  procedimento_nome: string;
  dente_unico?: string | null;
  valor: number;
  valor_final: number | null;
  valor_pago: number;
  em_orcamento?: number;
  orcamento_retomavel?: number;
};

export function emOrcamento(item: Item) {
  return Boolean(item.orcamento_retomavel ?? item.em_orcamento);
}

export default function RetomarOrcamento({ atendimentoId, itens, atualizar, disabled }: {
  atendimentoId: number;
  itens: Item[];
  atualizar?: () => Promise<void>;
  disabled?: boolean;
}) {
  const router = useRouter();
  const unitFetch = useUnitFetch();
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const abertos = itens.filter(emOrcamento);
  if (!abertos.length) return null;

  async function retomar(selecao: Item[]) {
    if (salvando || disabled) return;
    setErro('');
    setSalvando(true);
    try {
      const res = await unitFetch(`/api/atendimentos/${atendimentoId}/orcamento`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itens: selecao.map(i => i.id) }),
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Não foi possível retomar o orçamento.');
      if (atualizar) await atualizar();
      else router.push(`/atendimentos/${atendimentoId}/pagamento`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao retomar o orçamento.');
    } finally {
      setSalvando(false);
    }
  }

  return <Card>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="font-semibold">Orçamento em aberto</h2>
        <p className="text-sm text-muted-foreground">Retome neste atendimento para cobrar apenas o saldo. A cobrança será confirmada na etapa de pagamento.</p>
      </div>
      {abertos.length > 1 && <Button disabled={disabled || salvando} onClick={() => void retomar(abertos)}>
        Retomar todos para pagamento
      </Button>}
    </div>
    {erro && <Alert type="error">{erro}</Alert>}
    {abertos.map(item => <div key={item.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm">
      <div>
        <strong>{item.procedimento_nome}{item.dente_unico ? ' · Dente ' + item.dente_unico : ''}</strong>
        <p className="text-muted-foreground">
          {item.valor_pago > 0 && <>Já pago {formatarMoeda(item.valor_pago)} · </>}
          Saldo {formatarMoeda((item.valor_final ?? item.valor) - (item.valor_pago ?? 0))}
        </p>
      </div>
      <Button size="sm" variant={abertos.length > 1 ? 'outline' : 'primary'} disabled={disabled || salvando}
        onClick={() => void retomar([item])}>Retomar para pagamento</Button>
    </div>)}
  </Card>;
}
