'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { ControlePlano } from '@/lib/helpers/planosAntigos';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import { getClinicDateKey } from '@/lib/time';

export default function FollowupOrto(){
  const unitFetch=useUnitFetch();
  const [lista,setLista]=useState<ControlePlano[]>();
  const [falhou,falha]=useState(false);
  useEffect(()=>{
    const ctrl=new AbortController();
    function carregar(){
      unitFetch('/api/ortodontia/planos?agenda=1',{signal:ctrl.signal,cache:'no-store'}).then(async r=>{
        if (!r.ok) throw new Error();
        const dados=await r.json();
        if(!ctrl.signal.aborted){setLista(dados.map((p:ControlePlano)=>({...p,proxima:p.inicioPrevisao || p.proxima})));falha(false);}
      }).catch(()=>{if(!ctrl.signal.aborted) falha(true);});
    }
    carregar();
    window.addEventListener('focus',carregar);
    return ()=>{ctrl.abort();window.removeEventListener('focus',carregar);};
  },[unitFetch]);
  if(falhou) return <p>Não foi possível carregar os retornos de Ortodontia.</p>;
  if(!lista?.length) return null;
  const retornos=lista.filter(p=>p.saldo && p.proxima && !p.visita).sort((a,b)=>a.proxima!.localeCompare(b.proxima!));
  const hoje=getClinicDateKey();
  return <details className="rounded-xl border bg-card p-4">
    <summary className="cursor-pointer font-semibold">Ortodontia · {retornos.filter(p=>p.proxima!<=hoje).length} retornos até hoje · {lista.filter(p=>p.inicial===null && !p.saldo).length} saldos a conferir</summary>
    <p className="my-3 text-sm text-muted-foreground">Retorno a cada 30 dias após a montagem ou manutenção realizada. Todas as datas.</p>
    <div className="max-h-72 overflow-y-auto divide-y">
      {retornos.map(p=><div key={p.raiz} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
        <Link href={'/clientes/'+p.cliente_id} className="font-medium hover:underline">{nomePessoa(p.cliente)} · {p.plano}</Link>
        <span className={p.proxima!<=hoje?'font-bold text-primary':''}>{p.proxima!.split('-').reverse().join('/')} · {p.saldo} restantes</span>
      </div>)}
    </div>
    <Link className="inline-block mt-3 text-primary underline" href="/atendimentos/ortodontia">Ver planos de Ortodontia</Link>
  </details>;
}
