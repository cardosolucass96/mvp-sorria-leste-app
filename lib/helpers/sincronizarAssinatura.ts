import { execute, queryOne } from '@/lib/db';
import { consultarAssinatura } from '@/lib/integrations/autentique/client';
import type { TermoDigital } from '@/lib/types';

// Reserva uma consulta por vez por termo, mesmo com várias abas ou atendentes.
// Prioriza termos recentes e reduz a frequência para documentos antigos.
export async function reservarPendente(cliente: number, unidades: number[] | null) {
  if (unidades && !unidades.length) return null;
  await execute(`CREATE TABLE IF NOT EXISTS consultas_assinatura (
    termo_id INTEGER PRIMARY KEY REFERENCES termos_digitais(id) ON DELETE CASCADE,
    proxima INTEGER NOT NULL
  )`);
  const termo = await queryOne<TermoDigital & {intervalo:number}>(`
    SELECT t.id, t.unidade_id, t.autentique_document_id, t.autentique_signature_public_id,
      CASE WHEN datetime(t.created_at) > datetime('now','-1 hour') THEN 15 ELSE 120 END AS intervalo
    FROM termos_digitais t LEFT JOIN consultas_assinatura c ON c.termo_id=t.id
    WHERE t.cliente_id=? AND t.status IN ('criado','visualizado') AND t.rejected_at IS NULL
      AND (c.proxima IS NULL OR c.proxima <= unixepoch())
      ${unidades ? 'AND t.unidade_id IN (' + unidades.map(()=>'?').join(',') + ')' : ''}
    ORDER BY intervalo, COALESCE(c.proxima,0), t.id DESC LIMIT 1`, [cliente,...(unidades || [])]);
  if (!termo) return null;
  const reserva = await execute(`INSERT INTO consultas_assinatura(termo_id,proxima) VALUES(?,unixepoch()+?)
    ON CONFLICT(termo_id) DO UPDATE SET proxima=excluded.proxima
    WHERE consultas_assinatura.proxima <= unixepoch()`, [termo.id,termo.intervalo]);
  return reserva.changes ? termo : null;
}

export async function sincronizarAssinatura(registro: TermoDigital, cliente: number, unidade: number) {
  const evento = await consultarAssinatura(registro.autentique_document_id, registro.autentique_signature_public_id);
  if (!evento) return;
  const campo = evento.status === 'assinado' ? 'signed_at' : 'rejected_at';
  await execute(`UPDATE termos_digitais SET status=?, ${campo}=?, updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND cliente_id=? AND unidade_id=? AND status IN ('criado','visualizado') AND rejected_at IS NULL`,
    [evento.status,evento.data,registro.id,cliente,unidade]);
}
