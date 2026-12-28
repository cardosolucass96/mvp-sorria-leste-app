'use client';

import { RefreshCw } from 'lucide-react';

export default function FalhaConsulta({ dados, repetir }: { dados: string; repetir: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-5">
      <p className="text-sm font-medium">Não foi possível carregar {dados}.</p>
      <button type="button" className="btn btn-secondary inline-flex items-center gap-2" onClick={() => repetir()}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        Tentar novamente
      </button>
    </div>
  );
}
