'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Quitacao } from '@/lib/helpers/quitacaoDinheiro';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import { getClinicDateKey } from '@/lib/time';
import { formatarMoeda } from '@/lib/utils/formatters';

export default function QuitacoesDinheiro({busca = ''}: {busca?: string}) {
  const unitFetch = useUnitFetch();
  const [dados, setDados] = useState<Quitacao[]>([]);
  const [erro, setErro] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    async function carregar() {
      if (ctrl.signal.aborted) return;
      try {
        const res = await unitFetch('/api/quitacoes-dinheiro', {signal:ctrl.signal,cache:'no-store'});
        if (!res.ok) throw new Error();
        const lista = await res.json();
        if (!ctrl.signal.aborted) {
          setDados(Array.isArray(lista) ? lista.filter(q => typeof q?.cliente==='string' && typeof q.dia==='string' && Number.isSafeInteger(q.item_id)) : []);
          setErro(false);
        }
      } catch {
        if (!ctrl.signal.aborted) setErro(true);
      }
    }
    void Promise.resolve().then(carregar);
    window.addEventListener('focus',carregar);
    return () => {ctrl.abort(); window.removeEventListener('focus',carregar);};
  },[unitFetch]);

  if (erro) return <p role="alert">Não foi possível consultar as quitações em dinheiro.</p>;
  const hoje = getClinicDateKey();
  const lista = dados.filter(q => q.cliente.toLowerCase().includes(busca.trim().toLowerCase()));
  if (!lista.length) return null;
  return <details className="rounded-xl border border-border bg-card p-4" open={lista.some(q=>q.dia<=hoje)}>
    <summary className="cursor-pointer font-semibold">Quitações em dinheiro · {lista.filter(q=>q.dia<hoje).length} em atraso · {lista.filter(q=>q.dia===hoje).length} hoje · {lista.length} no total</summary>
    <p className="mt-2 text-sm text-muted-foreground">Todas as datas de pagamento, sem reserva de horário clínico.</p>
    <div className="max-h-72 divide-y overflow-y-auto">{lista.map(q=>
      <div key={q.item_id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
        <span className={q.dia<=hoje?'font-semibold text-primary':''}>{q.dia.split('-').reverse().join('/')} {q.dia<hoje?'· Em atraso':q.dia===hoje?'· Hoje':''}</span>
        <span>{nomePessoa(q.cliente)} · {q.procedimento}</span>
        <strong>{formatarMoeda(q.saldo)}</strong>
        <Link className="text-primary underline" href={`/atendimentos/${q.atendimento_id}/pagamento#quitacao-${q.item_id}`}>Pagamento #{q.atendimento_id}</Link>
      </div>)}</div>
  </details>;
}
