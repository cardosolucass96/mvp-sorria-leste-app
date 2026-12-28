'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';
import { formatarDataHora } from '@/lib/utils/formatters';

type Documento = { chave: string; nome: string; created_at: string; vinculado: number };

export default function TermoExecucao({ atendimentoId, clienteId, onChange }: {
  atendimentoId: string | number;
  clienteId: number;
  onChange?: (ok: boolean) => void;
}) {
  const fetchUnidade = useUnitFetch();
  const url = `/api/atendimentos/${atendimentoId}/termo`;
  const [docs, setDocs] = useState<Documento[]>([]);
  const [chave, selecionar] = useState('');
  const [ocupado, setOcupado] = useState(true);
  const [erro, setErro] = useState('');
  const revisar = useCallback(async (salvar?: string, arquivo?: File) => {
    setOcupado(true);
    onChange?.(false);
    setErro('');
    try {
      if (arquivo) {
        const dados = new FormData();
        dados.append('arquivo', arquivo);
        dados.append('descricao', 'Termo do atendimento #' + atendimentoId);
        const envio = await fetchUnidade(`/api/clientes/${clienteId}/anexos`, {method:'POST', body:dados});
        const resposta = await envio.json();
        if (!envio.ok) throw new Error(resposta.error || 'Erro ao enviar o termo.');
        salvar = 'anexo:' + resposta.id;
      }
      if (salvar) {
        const res = await fetchUnidade(url, {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({chave:salvar})});
        if (!res.ok) throw new Error((await res.json()).error || 'Não foi possível vincular o termo.');
      }
      const res = await fetchUnidade(url);
      if (!res.ok) throw new Error('Não foi possível consultar os termos.');
      const {documentos} = await res.json() as {documentos:Documento[]};
      const atual = documentos.find(d => d.vinculado);
      setDocs(documentos);
      selecionar(atual?.chave || '');
      onChange?.(!!atual);
    } catch (e) {
      setDocs([]);
      selecionar('');
      setErro(e instanceof Error ? e.message : 'Atualize os documentos e tente novamente.');
    } finally {
      setOcupado(false);
    }
  }, [atendimentoId, clienteId, fetchUnidade, onChange, url]);

  useEffect(() => { void revisar(); }, [revisar]);
  const vinculado = docs.some(d => d.chave === chave && d.vinculado);
  return (
    <section className="w-full rounded-xl border border-border bg-background p-4 space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>Termo do atendimento</strong>
        <span role="status" className={vinculado ? 'text-success-700' : 'text-muted-foreground'}>
          {ocupado ? 'Verificando…' : vinculado ? 'Termo vinculado' : 'Obrigatório para executar'}
        </span>
      </div>
      <p>Confira se o documento corresponde a este atendimento. Selecione o termo digital assinado ou o anexo do termo assinado pelo paciente.</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Termo do atendimento" className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2" value={chave}
          disabled={ocupado || !docs.length} onChange={e => {
            selecionar(e.target.value);
            onChange?.(docs.some(d => d.chave === e.target.value && d.vinculado));
          }}>
          <option value="">{docs.length ? 'Selecione o documento' : 'Nenhum documento disponível'}</option>
          {docs.map(d => <option key={d.chave} value={d.chave}>{d.chave.startsWith('digital:') ? 'Digital' : 'Anexo'} · {d.nome} · {formatarDataHora(d.created_at)}</option>)}
        </select>
        <Button type="button" disabled={ocupado || !chave || vinculado} onClick={() => void revisar(chave)}>Vincular termo</Button>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-primary">
        <label className="cursor-pointer font-medium focus-within:underline">Enviar e vincular termo assinado
          <input className="sr-only" type="file" disabled={ocupado} accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={e => {
            const arquivo = e.target.files?.[0];
            e.target.value = '';
            if (arquivo) void revisar(undefined, arquivo);
          }}/>
        </label>
        <a href={`/clientes/${clienteId}`} target="_blank" rel="noopener noreferrer">Abrir ficha do cliente</a>
        <button type="button" disabled={ocupado} onClick={() => void revisar()}>Atualizar documentos</button>
      </div>
      {erro && <p role="alert" className="text-danger-600">{erro}</p>}
    </section>
  );
}
