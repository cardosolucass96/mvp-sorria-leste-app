'use client';

import { useEffect, useState } from 'react';
import { useUnitFetch } from '@/lib/hooks/useUnitFetch';

export function useAtualizarAssinaturas(ativo: boolean, atualizar: () => Promise<void>, intervalo = 4000) {
  useEffect(() => {
    if (!ativo) return;
    let consultando = false;
    const conferir = async () => {
      if (document.hidden || consultando) return;
      consultando = true;
      try { await atualizar(); } finally { consultando = false; }
    };
    const timer = window.setInterval(conferir, intervalo);
    window.addEventListener('focus', conferir);
    document.addEventListener('visibilitychange', conferir);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', conferir);
      document.removeEventListener('visibilitychange', conferir);
    };
  }, [ativo, atualizar, intervalo]);
}

export default function VerificarAssinatura({cliente, termo, atualizar}: {
  cliente: number | string; termo: number; atualizar: () => Promise<void>;
}) {
  const consultar = useUnitFetch();
  const [esperando, esperar] = useState(false);
  const [mensagem, informar] = useState('');
  async function verificar() {
    esperar(true);
    informar('');
    try {
      const res = await consultar(`/api/clientes/${cliente}/termos-digitais`, {
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({termo_id:termo}),
      });
      const dados = await res.json();
      if (!res.ok) throw new Error(dados.error || 'Falha ao verificar a assinatura.');
      if (['criado','visualizado'].includes(dados.status)) informar('A assinatura ainda não foi confirmada.');
      else await atualizar();
    } catch (error) {
      informar(error instanceof Error ? error.message : 'Tente novamente.');
    } finally {
      esperar(false);
    }
  }
  return <span className="flex flex-wrap items-center gap-2 text-sm">
    <button type="button" disabled={esperando} className="font-medium text-primary" onClick={verificar}>
      {esperando ? 'Consultando…' : 'Verificar na Autentique'}
    </button>
    {mensagem && <span role="status">{mensagem}</span>}
  </span>;
}
