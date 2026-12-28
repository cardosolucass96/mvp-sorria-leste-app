'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import { useAuth } from '@/contexts/AuthContext';
import type { ControlePlano } from '@/lib/helpers/planosAntigos';
import { Alert, Button, Modal, Card, LoadingState, PageHeader } from '@/components/ui';
import { getClinicDateKey } from '@/lib/time';
import { formatarDataHora } from '@/lib/utils/formatters';

const normalizar = (s:string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();

export default function Planos() {
  const {currentUnidade} = useAuth();
  return <Lista key={currentUnidade} />;
}

function Lista() {
  const unitFetch = useUnitFetch();
  const [compras,setCompras] = useState<ControlePlano[]>();
  const [erro,setErro] = useState('');
  const [limite,setLimite]=useState(50);
  const [busca,setBusca] = useState('');
  const [selecao,selecionar]=useState<ControlePlano>();
  const [versao,atualizar]=useState(0);
  useEffect(()=>{
    const ctrl = new AbortController();
    unitFetch('/api/ortodontia/planos',{signal:ctrl.signal,cache:'no-store'}).then(async res=>{
      const dados = await res.json();
      if (!res.ok) throw new Error(dados.error);
      if (!ctrl.signal.aborted) setCompras(dados);
    }).catch(e=>{if (!ctrl.signal.aborted) setErro(e.message || 'Falha na consulta.');});
    return ()=>ctrl.abort();
  },[unitFetch,versao]);
  const lista = compras?.filter(p=>normalizar(p.cliente+' '+p.plano).includes(normalizar(busca)));
  return <div className="space-y-5">
    <PageHeader title="Planos de Ortodontia" description="Compras antigas quitadas na unidade selecionada"
      breadcrumb={[{label:'Atendimentos',href:'/atendimentos'},{label:'Ortodontia'}]}/>
    {erro ? <Alert type="error">{erro}</Alert> : !lista ? <LoadingState text="Conferindo planos…"/> : <>
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <input className="rounded-lg border bg-background px-3 py-2 w-full sm:w-80" aria-label="Paciente ou plano"
          placeholder="Buscar paciente ou plano" value={busca} onChange={e=>setBusca(e.target.value)}/>
        <span>{new Set(lista.map(p=>p.cliente_id)).size} pacientes · {lista.length} planos quitados</span>
      </Card>
      <div className="flex flex-wrap gap-2 text-sm">
        {Array.from(new Set(lista.map(p=>p.plano))).sort().map(nome=><span key={nome} className="rounded-full bg-muted px-3 py-1">
          {nome} · {lista.filter(p=>p.plano===nome).length}
        </span>)}
      </div>
      {selecao && <Acao p={selecao} fechar={()=>selecionar(undefined)} salvo={()=>{
        selecionar(undefined);
        setCompras(undefined);
        atualizar(v=>v+1);
      }}/>}
      {lista.slice(0,limite).map(p=><Card key={p.raiz} className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link className="font-semibold hover:underline" href={`/clientes/${p.cliente_id}`}>{p.cliente}</Link>
          <div className="text-sm">{p.plano} · {p.total} manutenções contratadas</div>
          {p.total===12 && <p className="text-sm text-muted-foreground">Montagem · 12 profilaxias · 1 clareamento · limpeza profunda na última manutenção
            {/prime/i.test(p.plano) && ' · remoção · contenções superior e inferior'}</p>}
          <div className="text-sm text-muted-foreground">Atendimento #{p.atendimento_id} · {formatarDataHora(p.abertura)} · {p.valor.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="text-sm">
            <strong>{p.saldo===null ? 'Histórico a conferir' : p.saldo+' de '+p.total+' restantes'}</strong>
            {p.proxima && <p>Retorno em {p.proxima.split('-').reverse().join('/')}</p>}
          </div>
          {p.visita ? <Link className="btn btn-secondary" href={`/atendimentos/${p.visita}`}>Na fila · #{p.visita}</Link>
            : p.saldo===0 ? <span>Concluído</span>
            : p.aberto && p.inicial!==null ? <span>Confira o atendimento em aberto</span>
            : <Button onClick={()=>selecionar(p)}>{p.inicial===null ? 'Conferir saldo' : 'Usar manutenção'}</Button>}
        </div>
      </Card>)}
      {lista.length>limite && <Button variant="secondary" onClick={()=>setLimite(l=>l+50)}>Mostrar mais planos</Button>}
    </>}
  </div>;
}

function Acao({p,fechar,salvo}:{p:ControlePlano;fechar:()=>void;salvo:()=>void}) {
  const unitFetch=useUnitFetch();
  const inicial=p.inicial===null;
  const [documentos,setDocumentos]=useState<{chave:string;nome:string;created_at:string}[]>();
  const [termo,setTermo]=useState('');
  const [saldo,setSaldo]=useState('');
  const [data,setData]=useState('');
  const [erro,setErro]=useState('');
  const [enviando,enviar]=useState(false);
  useEffect(()=>{
    if (inicial) return;
    unitFetch('/api/ortodontia/planos?raiz='+p.raiz).then(async r=>{
      if(!r.ok) throw new Error();
      setDocumentos(await r.json());
    }).catch(()=>setErro('Não foi possível consultar os termos.'));
  },[unitFetch,inicial,p.raiz]);
  async function confirmar(){
    enviar(true);
    try {
      const resp=await unitFetch('/api/ortodontia/planos',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({raiz:p.raiz,...(inicial?{acao:'saldo',saldo:Number(saldo),referencia:data}:
          {acao:'manutencao',saldo:p.saldo,termo})})});
      if (!resp.ok) {setErro((await resp.json()).error);return;}
      salvo();
    } catch {setErro('Confira o estado da fila antes de tentar novamente.');}
    finally {enviar(false);}
  }
  const campo='block w-full rounded-lg border bg-background p-2 mt-1';
  return <Modal isOpen title={inicial?'Confirmar histórico':'Liberar manutenção'} onClose={fechar}
    description={p.cliente+' · '+p.plano+' · Atendimento #'+p.atendimento_id}>
    <div className="space-y-4">
      {inicial ? <>
        <label className="block">Manutenções restantes, incluindo a próxima
          <input className={campo} type="number" min={0} max={p.total} value={saldo} onChange={e=>setSaldo(e.target.value)}/>
        </label>
        <label className="block">Data da última manutenção ou montagem
          <input className={campo} type="date" max={getClinicDateKey()} value={data} onChange={e=>setData(e.target.value)}/>
        </label>
        <p className="text-sm">Confirme o saldo uma única vez. Faltas não consomem sessões. O Followup indica o retorno 30 dias após a data informada.</p>
      </> : <>
        <p>Abrir um atendimento de Ortodontia sem nova cobrança. A sessão só será descontada após a evolução.</p>
        <label className="block">Termo assinado ou anexo deste atendimento
          <select className={campo} value={termo} onChange={e=>setTermo(e.target.value)}>
            <option value="">{!documentos?'Consultando…':documentos.length?'Selecione o documento':'Nenhum documento encontrado'}</option>
            {documentos?.map(d=><option key={d.chave} value={d.chave}>{d.nome} · {formatarDataHora(d.created_at)}</option>)}
          </select>
        </label>
        <Link href={'/clientes/'+p.cliente_id} className="text-primary underline">Abrir ficha para gerar ou anexar termo</Link>
      </>}
      {erro && <Alert type="error">{erro}</Alert>}
      <Button fullWidth loading={enviando} onClick={confirmar}
        disabled={inicial ? !data || !saldo || !Number.isInteger(+saldo) || +saldo<0 || +saldo>p.total : !termo}>
        {inicial?'Confirmar saldo':'Enviar à fila de Ortodontia'}
      </Button>
    </div>
  </Modal>;
}
