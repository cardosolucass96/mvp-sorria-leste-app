'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import type { PlanoAgenda } from './AgendaOrto';
import ManutencaoOrto from './ManutencaoOrto';

export function useAgendaPlanoCliente(id:string,habilitado:boolean) {
  const fetchUnidade=useUnitFetch();
  const [dados,setDados]=useState<{id:string;fetchUnidade:typeof fetchUnidade;planos:PlanoAgenda[];erro:boolean}>();
  const [versao,setVersao]=useState(0);
  useEffect(()=>{
    if (!habilitado) return;
    const ctrl=new AbortController();
    const atualizar=()=>setVersao(v=>v+1);
    window.addEventListener('focus',atualizar);
    fetchUnidade('/api/ortodontia/planos?agenda=1&cliente_id='+encodeURIComponent(id),{signal:ctrl.signal,cache:'no-store'})
      .then(async r=>{
        if(!r.ok) throw new Error();
        const lista=await r.json();
        if(!ctrl.signal.aborted) setDados({id,fetchUnidade,erro:false,planos:Array.isArray(lista)?
          lista.filter(p=>String(p.cliente_id)===id && (p.saldo || p.inicial===null)):[]});
      }).catch(()=>{if(!ctrl.signal.aborted) setDados({id,fetchUnidade,erro:true,planos:[]});});
    return ()=>{ctrl.abort();window.removeEventListener('focus',atualizar);};
  },[id,habilitado,fetchUnidade,versao]);
  const atual=habilitado && dados?.id===id && dados.fetchUnidade===fetchUnidade ? dados:undefined;
  return {planos:atual?.planos??[],erro:atual?.erro,atualizar:()=>setVersao(v=>v+1)};
}

export default function AgendaPlanoCliente({planos,erro,atualizar}:ReturnType<typeof useAgendaPlanoCliente>) {
  const [ativo,setAtivo]=useState<PlanoAgenda>();
  if(erro) return <Button variant="secondary" onClick={atualizar}>Recarregar previsões de Ortodontia</Button>;
  return <>
    {planos.map(p=><section key={p.raiz} className="rounded-xl border p-4 mb-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{p.plano} · Quitado · <Link className="underline" href={'/atendimentos/'+p.atendimento_id}>#{p.atendimento_id}</Link></h3>
        {p.inicial===null ? <Button onClick={()=>setAtivo(p)}>Conferir saldo</Button> :
          <span>{p.saldo} de {p.total} manutenções restantes</span>}
      </div>
      <p className="my-2 text-muted-foreground">{p.inicial===null ?
        'Confirme o histórico para gerar as previsões das sessões restantes.' :
        p.montagem ? 'Aguardando montagem. Datas provisórias a partir da quitação, sem reserva de horário.' :
        'Previsões a cada 30 dias. Somente horários confirmados ocupam a agenda.'}</p>
      <ol className="divide-y">{p.previsoes?.map(({dia,numero,beneficios},idx)=>
        <li key={numero} className="flex flex-wrap items-center gap-3 py-2">
          <time dateTime={dia} className="tabular-nums">{dia.split('-').reverse().join('/')}</time>
          <span className="flex-1 min-w-48">Manutenção {numero}/{p.total}
            {beneficios.length>0 && <span className="block text-primary">{beneficios.join(' · ')}</span>}
          </span>
          {idx===0 && p.visita ? <Link href={'/atendimentos/'+p.visita}>Em atendimento · #{p.visita}</Link> :
            idx===0 && p.status==='agendado' ? 'Agendado' : idx===0 && p.status==='faltou' ? 'Reagendar' : 'Previsão'}
        </li>)}</ol>
    </section>)}
    {ativo && <ManutencaoOrto p={ativo} fechar={()=>setAtivo(undefined)} salvo={()=>{setAtivo(undefined);atualizar();}}/>}
  </>;
}
