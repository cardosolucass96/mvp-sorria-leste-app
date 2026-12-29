'use client';
import { useState } from 'react';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';

export default function ConciliarProtese({ cliente, origem }: { cliente: number; origem: number[] }) {
  const unitFetch = useUnitFetch();
  const [preview, setPreview] = useState<{ versao: string; etapas: string[]; at: number }>();
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  async function enviar() {
    setBusy(true);
    try {
      const res = await unitFetch('/api/clientes/' + cliente + '/conciliar-protese', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origem, acao: preview ? 'aplicar' : 'consultar', versao: preview?.versao }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErro(data.error);
        setPreview(undefined);
        return;
      }
      if (data.ok) {
        window.location.assign('/atendimentos/' + origem[0] + '/pagamento');
        return;
      }
      setPreview(data);
      setErro('');
    } catch {
      setErro('Atualize a ficha para consultar o resultado.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mb-4 rounded-lg border p-4 text-sm">
      {preview && (
        <div className="mb-3 space-y-1">
          <strong>#{preview.at} · Prótese Total · R$ 1.300,00</strong>
          <p>{preview.etapas.join(' → ')}</p>
          <p>
            Restaurar os pagamentos de 06/10/2026 (R$ 800 no crédito em 4x e R$ 500 no PIX Unicred), reverter
            o crédito de R$ 650 e arquivar os quatro itens duplicados.
          </p>
          <p>Retornar a Aguardando Pagamento sem nova cobrança e sem registrar execução.</p>
        </div>
      )}
      {erro && <p role="alert">{erro}</p>}
      <button type="button" className="font-semibold text-primary underline" disabled={busy} onClick={enviar}>
        {preview ? 'Confirmar conciliação da prótese' : 'Conferir conciliação da prótese'}
      </button>
    </div>
  );
}
