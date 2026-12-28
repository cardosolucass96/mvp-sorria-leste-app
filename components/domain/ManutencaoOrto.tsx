'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import type { ControlePlano } from '@/lib/helpers/planosAntigos';
import { Alert, Button, Modal } from '@/components/ui';
import { getClinicDateKey } from '@/lib/time';
import { formatarDataHora } from '@/lib/utils/formatters';

export default function Acao({p,fechar,salvo}:{p:ControlePlano & {agendamento?:number};fechar:()=>void;salvo:()=>void}) {
  const unitFetch=useUnitFetch();
  const inicial=p.inicial===null;

  const [documentos,setDocumentos]=useState<{chave:string;nome:string;created_at:string}[]>();
  const exigeTermo=p.agendamento ? documentos!==undefined : !p.dispensado && !p.documento;
  const [existente,setExistente]=useState<number>();
  const [termo,setTermo]=useState('');
  const [saldo,setSaldo]=useState('');
  const [montagem,setMontagem]=useState('');
  const [data,setData]=useState('');
  const [erro,setErro]=useState('');
  const [enviando,enviar]=useState(false);
  useEffect(()=>{
    if (p.agendamento || inicial || !exigeTermo) return;
    unitFetch('/api/ortodontia/planos?raiz='+p.raiz).then(async r=>{
      if(!r.ok) throw new Error();
      setDocumentos(await r.json());
    }).catch(()=>setErro('Não foi possível consultar os termos.'));
  },[unitFetch,inicial,p.raiz,p.agendamento,exigeTermo]);
  async function confirmar(){
    if(enviando) return;
    enviar(true);
    setErro('');
    try {
      if(p.agendamento){
        const resp=await unitFetch('/api/agendamentos/'+p.agendamento+'/chegou',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({via_agenda:true,plano_orto:p.raiz,cliente_id:p.cliente_id,agendamento_ids:[p.agendamento],termo:termo||undefined})
        });
        const dados=await resp.json();
        if(resp.status===428 && Array.isArray(dados.documentos)){
          setDocumentos(dados.documentos);
          setTermo('');
          setErro(dados.error);
          return;
        }
        if(resp.status!==201 || dados.status!=='em_execucao'){
          setExistente(dados.atendimento_existente_id??dados.id);
          setErro(dados.error||'Confira o atendimento antes de liberar a execução.');
          return;
        }
        salvo();
        return;
      }
      const resp=await unitFetch('/api/ortodontia/planos',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({raiz:p.raiz,...(inicial?{acao:'saldo',saldo:Number(saldo),referencia:data,montagem}:
          {acao:'manutencao',saldo:p.saldo,termo})})});
      if (!resp.ok) {setErro((await resp.json()).error);return;}
      salvo();
    } catch {setErro('Confira o estado da fila antes de tentar novamente.');}
    finally {enviar(false);}
  }
  const campo='block w-full rounded-lg border bg-background p-2 mt-1';
  return <Modal isOpen title={inicial?'Confirmar histórico':'Liberar manutenção'} onClose={()=>{if(!enviando) fechar();}}
    description={p.cliente+' · '+p.plano+' · Atendimento #'+p.atendimento_id}>
    <div className="space-y-4">
      {inicial ? <>
        <label className="block">Manutenções restantes, incluindo a próxima
          <input className={campo} type="number" min={0} max={p.total} value={saldo} onChange={e=>setSaldo(e.target.value)}/>
        </label>
        <label className="block">Data da última manutenção ou montagem
          <input className={campo} type="date" max={getClinicDateKey()} value={data} onChange={e=>setData(e.target.value)}/>
        </label>
        <label className="block">Data da montagem, se anterior à última manutenção
          <input className={campo} type="date" max={data || getClinicDateKey()} value={montagem} onChange={e=>setMontagem(e.target.value)}/>
        </label>
        <p className="text-sm">Confirme o saldo uma única vez. Faltas não consomem sessões. O Followup indica o retorno 30 dias após a data informada.</p>
      </> : <>
        <p className="font-semibold">Manutenção {p.total-p.saldo!+1}/{p.total}</p>
        <p>Abrir um atendimento de Ortodontia sem nova cobrança. A sessão só será descontada após a evolução.</p>
        {!exigeTermo ? <p>{p.agendamento ? 'O sistema vai conferir o termo da montagem antes de liberar a sessão.' : p.dispensado ? 'Montagem anterior a 28/12/2026. Termo dispensado.' : 'Termo da montagem já vinculado ao plano.'}</p> : <>
        <label className="block">Termo da montagem ou anexo assinado
          <select className={campo} value={termo} onChange={e=>setTermo(e.target.value)}>
            <option value="">{!documentos?'Consultando…':documentos.length?'Selecione o documento':'Nenhum documento encontrado'}</option>
            {documentos?.map(d=><option key={d.chave} value={d.chave}>{d.nome} · {formatarDataHora(d.created_at)}</option>)}
          </select>
        </label>
        <Link href={'/clientes/'+p.cliente_id} className="text-primary underline">Abrir ficha para gerar ou anexar termo</Link></>}
      </>}
      {erro && <Alert type="error">{erro}</Alert>}
      {existente && <Link className="underline" href={'/atendimentos/'+existente}>Ver atendimento #{existente}</Link>}
      <Button fullWidth loading={enviando} onClick={confirmar}
        disabled={existente ? true : inicial ? !data || !saldo || !Number.isInteger(+saldo) || +saldo<0 || +saldo>p.total : exigeTermo && !termo}>
        {inicial?'Confirmar saldo':'Enviar à fila de Ortodontia'}
      </Button>
    </div>
  </Modal>;
}
