'use client';
import { useState,useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import { Alert,Button,Modal } from '@/components/ui';
import SeletorDentes,{type DenteFaceInput} from '@/components/SeletorDentes';
import { formatarDataHora,formatarDataAgendada } from '@/lib/utils/formatters';
import AgendaPlanoCliente,{useAgendaPlanoCliente} from './AgendaPlanoCliente';

type Linha={id:number;cortesia?:number;origem:number;nome:string;etapa?:string;dente?:string;por_dente:number;tem_face:number;data?:string;avulso?:number};
type Documento={chave:string;nome:string;created_at:string};
const grupo=(i:Linha)=>(i.avulso?'agenda':'compra')+i.origem;
const chave=(i:Linha)=>grupo(i)+'-'+i.id;

export default function RetornosPagos({cliente,nome,planos=false}:{cliente:number;nome:string;planos?:boolean}){
  const fetchUnidade=useUnitFetch();
  const router=useRouter();
  const orto=useAgendaPlanoCliente(String(cliente),planos);
  const [lista,setLista]=useState<Linha[]>();
  const [selecao,setSelecao]=useState<Linha[]>([]);
  const [aberto,abrir]=useState(false);
  const [ocupado,enviar]=useState(false);
  const [erro,setErro]=useState('');
  const [visita,setVisita]=useState<number>();
  const [docs,setDocs]=useState<Documento[]>();
  const [termo,setTermo]=useState('');
  const [dentes,setDentes]=useState<Record<number,DenteFaceInput[]>>({});
  const [versao,recarregar]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    fetchUnidade('/api/retornos-pagos?cliente_id='+cliente,{signal:ctrl.signal,cache:'no-store'})
      .then(async r=>{
        if(!r.ok) throw new Error();
        const rows=await r.json();
        if(!ctrl.signal.aborted) setLista(Array.isArray(rows)?rows:[]);
      }).catch(()=>{if(!ctrl.signal.aborted)setErro('Não foi possível conferir os procedimentos quitados.');});
    return ()=>ctrl.abort();
  },[fetchUnidade,cliente,versao]);
  function alternar(i:Linha){
    setErro('');setVisita(undefined);setDocs(undefined);setTermo('');
    setSelecao(antes=>antes.some(j=>chave(j)===chave(i)) ? antes.filter(j=>chave(j)!==chave(i))
      : antes.length && grupo(antes[0])!==grupo(i) ? [i] : [...antes,i]);
  }
  async function confirmar(){
    if(ocupado||!selecao.length)return;
    enviar(true);setErro('');
    const primeiro=selecao[0];
    const ids=selecao.map(i=>i.id);
    try{
      const res=await fetchUnidade(primeiro.avulso?'/api/agendamentos/'+primeiro.id+'/chegou':'/api/retornos-pagos',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({cliente_id:cliente,termo:termo||undefined,...(primeiro.avulso?
          {via_agenda:true,somente_quitados:true,agendamento_ids:ids,dentes_por_agendamento:dentes}:
          {origem:primeiro.origem,itens:ids,dentes})})});
      const data=await res.json();
      if(res.status===428 && Array.isArray(data.documentos)){
        setDocs(data.documentos);setTermo('');return;
      }
      if(!res.ok || !data.id || data.status!=='em_execucao'){
        setVisita(data.atendimento_existente_id||data.id);
        setErro(data.error||'Revise o atendimento antes de liberar a execução.');return;
      }
      setVisita(data.id);
      router.push('/atendimentos/'+data.id);
    }catch{setErro('Confira o atendimento antes de tentar novamente.');}
    finally{enviar(false);}
  }
  const mensagem=erro && <Alert type="error">{erro}</Alert>;
  const link=visita && <Link className="block text-primary underline" href={'/atendimentos/'+visita}>Ver atendimento #{visita}</Link>;
  if (!lista?.length && !orto.planos.length && !orto.erro && !erro) return planos ? <p className="text-sm text-muted-foreground">{lista?'Nenhum retorno quitado disponível nesta unidade.':'Conferindo retornos…'}</p> : null;
  return <section className="rounded-xl border border-primary/30 bg-card p-4 space-y-3">
    <h3 className="font-semibold">Retornos já pagos</h3>
    {planos && <AgendaPlanoCliente {...orto}/>}
    {!!lista?.length && <>
      <p className="text-sm text-muted-foreground">Selecione os procedimentos de uma compra para realizar hoje. Os demais continuam disponíveis.</p>
      {lista.map(i=><label key={chave(i)} className="flex items-center gap-3 border-b pb-2 cursor-pointer text-sm">
        <input type="checkbox" checked={selecao.some(j=>chave(j)===chave(i))} onChange={()=>alternar(i)}/>
        <span className="flex-1"><strong>{i.nome}</strong>{i.dente?' · Dente '+i.dente:''}{i.etapa?' · '+i.etapa:''}
          <span className="block text-muted-foreground">#{i.origem} · {i.data?formatarDataAgendada(i.data):'Sem data'}</span>
        </span><span className="text-emerald-700 dark:text-emerald-300">{i.cortesia?'Cortesia':'Quitado'}</span>
      </label>)}
      <Button disabled={!selecao.length||!!visita} onClick={()=>abrir(true)}>Chegou · {selecao.length} selecionado(s)</Button>
    </>}
    {!aberto && <>{mensagem}{link}{erro && <Button variant="secondary" onClick={()=>{setErro('');setSelecao([]);recarregar(v=>v+1);}}>Atualizar retornos</Button>}</>}
    {aberto && <Modal isOpen title="Confirmar chegada" description={nome} onClose={()=>{if(!ocupado)abrir(false);}}>
      <div className="space-y-4">
        <p>Encaminhar para execução sem nova cobrança?</p>
        {selecao.map(i=><div key={chave(i)}><strong>{i.nome}</strong>{i.dente?' · Dente '+i.dente:''}{i.etapa?' · '+i.etapa:''}
          {!!i.por_dente && <SeletorDentes valor={dentes[i.id]??[]} onChange={d=>setDentes(old=>({...old,[i.id]:d}))} mostrarFaces={!!i.tem_face} expandidoInicial/>}
        </div>)}
        {docs && <><label className="block">Termo assinado ou anexo deste atendimento
          <select className="mt-2 block w-full rounded-lg border bg-background p-2" value={termo} onChange={e=>setTermo(e.target.value)}>
            <option value="">{docs.length?'Selecione o termo':'Nenhum documento disponível'}</option>
            {docs.map(d=><option key={d.chave} value={d.chave}>{d.nome} · {formatarDataHora(d.created_at)}</option>)}
          </select></label>
          <Link className="underline" href={'/clientes/'+cliente}>Abrir ficha para gerar ou anexar termo</Link></>}
        {mensagem}{link}
        <Button fullWidth loading={ocupado} disabled={!!visita||!!docs&&!termo} onClick={confirmar}>Enviar para execução</Button>
      </div>
    </Modal>}
  </section>;
}
