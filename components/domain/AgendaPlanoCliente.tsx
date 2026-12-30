'use client';
import { nomePessoa } from '@/lib/utils/nomePessoa';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Alert, Button, Modal } from '@/components/ui';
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

export default function AgendaPlanoCliente({planos,erro,atualizar,admin=false,recarregar}:ReturnType<typeof useAgendaPlanoCliente> & {
  admin?:boolean; recarregar?:()=>void;
}) {
  const fetchUnidade=useUnitFetch();
  const [cancelar,setCancelar]=useState<PlanoAgenda>();
  const [ocupado,setOcupado]=useState(false);
  const [mensagem,setMensagem]=useState('');
  function concluir(){
    setAtivo(undefined);
    setCancelar(undefined);
    atualizar();
    recarregar?.();
  }
  async function desfazer(){
    if(!cancelar || ocupado) return;
    setOcupado(true);
    try {
      const res=await fetchUnidade('/api/ortodontia/planos',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({acao:'desfazer_chegada',raiz:cancelar.raiz,visita:cancelar.visita})});
      if(!res.ok){setMensagem((await res.json()).error);return;}
      concluir();
    } catch {setMensagem('Confira a fila antes de tentar novamente.');}
    finally {setOcupado(false);}
  }
  const [ativo,setAtivo]=useState<PlanoAgenda>();
  if(erro) return <Button variant="secondary" onClick={atualizar}>Recarregar previsões de Ortodontia</Button>;
  return <>
    {planos.map(p=><section key={p.raiz} className="rounded-xl border p-4 mb-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{p.plano} · Quitado · <Link className="underline" href={'/atendimentos/'+p.atendimento_id}>#{p.atendimento_id}</Link></h3>
        {p.inicial===null ? <Button onClick={()=>setAtivo(p)}>Conferir saldo</Button> :
          <span>{p.total-p.saldo!} realizadas · {p.saldo} de {p.total} manutenções restantes</span>}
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
          {idx!==0 ? 'Previsão' : p.visita ? <>
            <Link className="text-primary underline" href={'/atendimentos/'+p.visita}>Em atendimento · #{p.visita}</Link>
            {admin && !p.agendamento && <Button variant="ghost" size="sm" onClick={()=>{setMensagem('');setCancelar(p);}}>Desfazer chegada</Button>}
          </> : p.montagem ? 'Aguardando montagem' : p.status==='faltou' ? 'Reagendar' :
            p.aberto ? 'Atendimento aberto' : p.saldo && p.inicial!==null ? <>
              {p.status==='agendado' && <span>Agendado</span>}
              <Button size="sm" onClick={()=>setAtivo(p)}>Chegou</Button>
            </> : 'Previsão'}
        </li>)}</ol>
    </section>)}
    {ativo && <ManutencaoOrto p={ativo} fechar={()=>setAtivo(undefined)} salvo={concluir}/>}
    {cancelar && <Modal isOpen title="Desfazer chegada" onClose={()=>{if(!ocupado)setCancelar(undefined);}}>
      <div className="space-y-4">
        <strong>{nomePessoa(cancelar.cliente)} · Atendimento #{cancelar.visita}</strong>
        <p>Arquivar a visita e retirar a manutenção da fila? A compra, o saldo e as previsões serão mantidos.</p>
        {mensagem && <Alert type="error">{mensagem}</Alert>}
        <Button variant="danger" loading={ocupado} onClick={desfazer}>Arquivar visita e manter previsão</Button>
      </div>
    </Modal>}
  </>;
}
