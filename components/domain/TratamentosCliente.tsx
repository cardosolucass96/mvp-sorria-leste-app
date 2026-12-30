import { nomePessoa } from '@/lib/utils/nomePessoa';
import { lerTratamento, type Tratamento } from '@/lib/procedimentos/tratamentos';
import { formatarDataHora } from '@/lib/utils/formatters';

interface Item {
  id:number; procedimento_nome:string; etapas_valores?:string|null; valor_pago:number;
  status:string; concluido_at:string|null; executor_nome:string|null; dente_unico?:string|null;
}

export default function TratamentosCliente({itens}:{itens:Item[]}) {
  const grupos = new Map<number, {modelo:Tratamento; item:Item; realizadas: Map<number, Item>}>();
  for (const item of itens) {
    const modelo = lerTratamento(item.etapas_valores);
    if (!modelo || (!modelo.raiz && !item.valor_pago && item.status!=='concluido')) continue;
    const id = modelo.raiz ?? item.id;
    const grupo = grupos.get(id) ?? {modelo,item,realizadas:new Map<number,Item>()};
    if (modelo.numero >= grupo.modelo.numero) grupo.modelo=modelo;
    if (!modelo.raiz) grupo.item=item;
    if (item.status==='concluido' && modelo.numero>0) {
      for(let n=modelo.numero;n<=(modelo.ate??modelo.numero);n++) grupo.realizadas.set(n,item);
    }
    grupos.set(id,grupo);
  }
  if (!grupos.size) return null;
  return <section className="mb-6 space-y-3" aria-label="Progresso dos tratamentos">
    {[...grupos].map(([id,{modelo:t,item,realizadas}])=>{
      const total=t.etapas.length;
      const feitas=realizadas.size;
      const plano=t.tipo==='manutencao';
      return <details key={id} className="rounded-xl border border-border bg-muted/30 p-4">
        <summary className="cursor-pointer text-sm">
          <strong>{item.procedimento_nome}{item.dente_unico ? ' · Dente '+item.dente_unico : ''}</strong>
          <span className="ml-2 text-muted-foreground">#{id} · {feitas} de {total} {plano?'manutenções':'etapas'} · {feitas===total?'Concluído':plano?(total-feitas)+' restantes, sem vencimento':'Próxima etapa — '+t.etapas[feitas]}</span>
          <span className="mt-3 flex gap-1" aria-hidden>{t.etapas.map((_,i)=><span key={i}
            className={'h-1.5 flex-1 rounded-full '+(i<feitas?'bg-emerald-600':'bg-border')}/>)}</span>
          {t.limpezas!==undefined && <span className="mt-2 block text-xs text-muted-foreground">Saldo de benefícios · {t.limpezas} limpeza(s){t.etapas.length===12?' · '+t.clareamento+' clareamento(s)':''}</span>}
        </summary>
        <ol className="mt-3 divide-y divide-border text-sm">{t.etapas.map((nome,i)=>{
          const sessao=realizadas.get(i+1);
          const extras=lerTratamento(sessao?.etapas_valores)?.realizados;
          return <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
            <span>{i+1}. {nome}{extras?.length ? ' · '+extras.join(' e ') : ''}</span>
            <span className="text-muted-foreground">{sessao ? [nomePessoa(sessao.executor_nome),sessao.concluido_at && formatarDataHora(sessao.concluido_at)].filter(Boolean).join(' · ') : i===feitas?'Próxima':'Pendente'}</span>
          </li>;
        })}</ol>
      </details>;
    })}
  </section>;
}
