'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { addDaysToClinicDateKey } from '@/lib/time';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import type { ControlePlano } from '@/lib/helpers/planosAntigos';
import { Button } from '@/components/ui';
import ManutencaoOrto from './ManutencaoOrto';

export type PlanoAgenda = ControlePlano & {montagem?:number;previsoes?:{dia:string;numero:number;beneficios:string[]}[];agendamento?:number; status?:string};

type Plano=PlanoAgenda;

export default function AgendaOrto({busca,ocupado,chegar}:{
  busca:string; ocupado:boolean; chegar:(p:Plano,id:number)=>void;
}) {
  const unitFetch=useUnitFetch();
  const [planos,setPlanos]=useState<Plano[]>([]);
  const [erro,setErro]=useState(false);
  const [ativo,setAtivo]=useState<Plano>();
  const [versao,atualizar]=useState(0);
  const [mes,setMes]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    const recarregar=()=>atualizar(v=>v+1);
    window.addEventListener('focus',recarregar);
    unitFetch('/api/ortodontia/planos?agenda=1',{signal:controller.signal})
      .then(async r=>{
        if(!r.ok) throw new Error();
        const dados=await r.json();
        if(controller.signal.aborted) return;
        setPlanos(Array.isArray(dados)?dados:[]);
        setErro(false);
      }).catch(()=>{if(!controller.signal.aborted) setErro(true);});
    return ()=>{controller.abort();window.removeEventListener('focus',recarregar);};
  },[unitFetch,versao]);

  const linhas=planos.filter(p=>p.inicioPrevisao && p.saldo && p.cliente.toLowerCase().includes(busca.toLowerCase()))
    .flatMap(p=>Array.from({length:p.saldo!},(_,idx)=>({
      p,idx,dia:p.previsoes?.[idx]?.dia??addDaysToClinicDateKey(p.inicioPrevisao,idx*30)
    }))).sort((a,b)=>a.dia.localeCompare(b.dia));
  const meses=Array.from(new Set(linhas.map(l=>l.dia.slice(0,7))));
  const filtro=meses.includes(mes)?mes:'';
  return <>
    <details className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer font-semibold">Ortodontia · Previsões mensais ({linhas.length})</summary>
      <div className="flex flex-wrap items-center gap-3 py-3 text-sm">
        <span>Previsões a cada 30 dias, sem reserva de horário. A evolução atualiza as próximas datas.</span>
        <select aria-label="Mês das manutenções" className="rounded-lg border bg-background p-2" value={filtro} onChange={e=>setMes(e.target.value)}>
          <option value="">Todos os meses</option>
          {meses.map(m=><option key={m} value={m}>{m.split('-').reverse().join('/')}</option>)}
        </select>
        <Link className="text-primary underline" href="/atendimentos/ortodontia">Conferir saldos</Link>
      </div>
      {erro ? <button onClick={()=>atualizar(v=>v+1)}>Erro ao consultar planos. Tentar novamente</button> :
        !linhas.length ? <p>Nenhuma manutenção prevista com saldo confirmado.</p> :
        <div className="max-h-96 overflow-auto divide-y">
          {linhas.filter(l=>l.dia.startsWith(filtro)).map(({p,idx,dia})=>
            <div key={p.raiz+'-'+idx} className="flex flex-wrap gap-3 items-center py-3 text-sm">
              <time dateTime={dia} className="tabular-nums">{dia.split('-').reverse().join('/')}</time>
              <div className="flex-1 min-w-48"><strong>{nomePessoa(p.cliente)}</strong>
                <p className="text-muted-foreground">{p.plano} · Quitado · #{p.atendimento_id}</p>
                {!!p.previsoes?.[idx]?.beneficios.length && <p className="text-primary">{p.previsoes[idx].beneficios.join(' · ')}</p>}
              </div>
              <span>Manutenção {p.total-p.saldo!+idx+1}/{p.total}</span>
              {idx===0 && (p.montagem ? <Link href={'/atendimentos/'+p.atendimento_id}>Aguardando montagem</Link> :
                p.visita ? <Link href={'/atendimentos/'+p.visita}>Em atendimento</Link> :
                p.status==='faltou' ? 'Reagendar na Agenda' : p.aberto ? 'Atendimento aberto' :
                <Button disabled={ocupado} onClick={()=>p.agendamento?chegar(p,p.agendamento):setAtivo(p)}>Chegou</Button>)}
            </div>)}
        </div>}
    </details>
    {ativo && <ManutencaoOrto p={ativo} fechar={()=>setAtivo(undefined)} salvo={()=>{setAtivo(undefined);atualizar(v=>v+1);}}/>}
  </>;
}
