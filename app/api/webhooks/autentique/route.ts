import { NextRequest, NextResponse } from 'next/server';
import { batch, queryOne } from '@/lib/db';
import { getRequiredRuntimeEnv } from '@/lib/env';
import { garantirTermosDigitaisSchema } from '@/lib/helpers/garantirTermosDigitaisSchema';
import { verifyAutentiqueWebhookSignature } from '@/lib/integrations/autentique/client';
import { TermoDigital, TermoDigitalStatus } from '@/lib/types';

interface AutentiqueWebhookPayload {
  event?: {
    id?: string;
    type?: string;
    created_at?: string;
    data?: Record<string, unknown>;
  };
}

const STATUS_PRIORITY: Record<TermoDigitalStatus, number> = {
  criado: 0,
  visualizado: 1,
  assinado: 2,
  recusado: 2,
  concluido: 3,
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function getString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null;
}

function inferDocumentId(eventType: string, eventObject: Record<string, unknown>) {
  if (eventType.startsWith('document.')) {
    return getString(eventObject.id);
  }

  const document = asRecord(eventObject.document);
  return getString(document.id) || getString(eventObject.document) || getString(eventObject.document_id);
}

function inferSignaturePublicId(eventType: string, eventObject: Record<string, unknown>) {
  if (!eventType.startsWith('signature.')) return null;
  return getString(eventObject.public_id) || getString(eventObject.id);
}

function getCandidateStatus(eventType: string): TermoDigitalStatus | null {
  switch (eventType) {
    case 'signature.created':
      return 'criado';
    case 'signature.viewed':
      return 'visualizado';
    case 'signature.accepted':
      return 'assinado';
    case 'signature.rejected':
      return 'recusado';
    case 'document.finished':
      return 'concluido';
    default:
      return null;
  }
}

function resolveNextStatus(currentStatus: TermoDigitalStatus, eventType: string) {
  const candidate = getCandidateStatus(eventType);
  if (!candidate) return currentStatus;
  if (STATUS_PRIORITY[candidate] < STATUS_PRIORITY[currentStatus]) {
    return currentStatus;
  }
  if (STATUS_PRIORITY[candidate] === STATUS_PRIORITY[currentStatus] && candidate !== currentStatus) {
    return currentStatus;
  }
  return candidate;
}

async function findTermoDigitalForEvent(eventType: string, eventObject: Record<string, unknown>) {
  const signaturePublicId = inferSignaturePublicId(eventType, eventObject);
  if (signaturePublicId) {
    const termoPorAssinatura = await queryOne<TermoDigital>(
      `SELECT * FROM termos_digitais WHERE autentique_signature_public_id = ?`,
      [signaturePublicId]
    );
    const documento = inferDocumentId(eventType, eventObject);
    if (termoPorAssinatura && (!documento || documento === termoPorAssinatura.autentique_document_id)) return termoPorAssinatura;
    return null;
  }

  if (!eventType.startsWith('document.')) return null;
  const documentId = inferDocumentId(eventType, eventObject);
  if (!documentId) return null;

  return queryOne<TermoDigital>(
    `SELECT * FROM termos_digitais WHERE autentique_document_id = ?`,
    [documentId]
  );
}

function buildUpdatedTermoDigitalState(
  termo: TermoDigital,
  eventType: string,
  eventObject: Record<string, unknown>,
  eventCreatedAt: string | null
) {
  const nextStatus = resolveNextStatus(termo.status, eventType);
  const files = asRecord(eventObject.files);

  return {
    status: nextStatus,
    viewed_at: termo.viewed_at || (eventType === 'signature.viewed' ? getString(eventObject.viewed) || eventCreatedAt : null),
    signed_at: termo.signed_at || (eventType === 'signature.accepted' ? getString(eventObject.signed) || eventCreatedAt : null),
    rejected_at: termo.rejected_at || (eventType === 'signature.rejected' ? getString(eventObject.rejected) || eventCreatedAt : null),
    finished_at: termo.finished_at || (eventType === 'document.finished' ? getString(eventObject.updated_at) || eventCreatedAt : null),
    pdf_assinado_url: termo.pdf_assinado_url || (eventType === 'document.finished' ? getString(files.signed) : null),
  };
}

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const secret = getRequiredRuntimeEnv('AUTENTIQUE_WEBHOOK_SECRET');
    const signature = request.headers.get('x-autentique-signature');

    if (!verifyAutentiqueWebhookSignature(rawBody, signature, secret)) {
      return NextResponse.json({ error: 'Assinatura do webhook inválida.' }, { status: 401 });
    }

    const payload = JSON.parse(rawBody) as AutentiqueWebhookPayload;
    const event = payload.event;
    const eventId = getString(event?.id);
    const eventType = getString(event?.type);
    const eventCreatedAt = getString(event?.created_at);
    // A Autentique envia tanto data.object = "signature" quanto um objeto aninhado.
    const data = asRecord(event?.data);
    const eventObject = typeof data.object === 'object' && data.object ? asRecord(data.object) : data;

    if (!eventId || !eventType) {
      return NextResponse.json({ error: 'Payload do webhook inválido.' }, { status: 400 });
    }

    await garantirTermosDigitaisSchema();

    const existingEvent = await queryOne<{ id: number }>(
      'SELECT id FROM autentique_webhook_events WHERE event_id = ? AND termo_digital_id IS NOT NULL AND processed_at IS NOT NULL',
      [eventId]
    );

    if (existingEvent) {
      return NextResponse.json({ received: true, duplicate: true });
    }

    const termoDigital = await findTermoDigitalForEvent(eventType, eventObject);
    const objectId = inferSignaturePublicId(eventType, eventObject) || inferDocumentId(eventType, eventObject);

    const comandos: Parameters<typeof batch>[0] = [];
    if (termoDigital) {
      const updatedState = buildUpdatedTermoDigitalState(termoDigital, eventType, eventObject, eventCreatedAt);
      comandos.push({
        sql: `UPDATE termos_digitais
            SET status = CASE
                  WHEN status = 'concluido' OR (status IN ('assinado','recusado') AND ? <> 'concluido') THEN status
                  ELSE ? END,
                pdf_assinado_url = COALESCE(pdf_assinado_url, ?),
                viewed_at = COALESCE(viewed_at, ?),
                signed_at = COALESCE(signed_at, ?),
                rejected_at = COALESCE(rejected_at, ?),
                finished_at = COALESCE(finished_at, ?),
                updated_at = COALESCE(?, updated_at)
          WHERE id = ?`,
        params: [
          updatedState.status,
          updatedState.status,
          updatedState.pdf_assinado_url,
          updatedState.viewed_at,
          updatedState.signed_at,
          updatedState.rejected_at,
          updatedState.finished_at,
          eventCreatedAt,
          termoDigital.id,
        ]
      });
    }

    // Gravar o evento e a assinatura juntos. Uma falha permite nova entrega.
    comandos.push({
      sql: `INSERT INTO autentique_webhook_events
        (event_id, event_type, object_id, termo_digital_id, payload_json, processed_at)
        VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        ON CONFLICT(event_id) DO UPDATE SET termo_digital_id=excluded.termo_digital_id,
          processed_at=excluded.processed_at
        WHERE autentique_webhook_events.termo_digital_id IS NULL OR autentique_webhook_events.processed_at IS NULL`,
      params: [eventId, eventType, objectId, termoDigital?.id ?? null, rawBody],
    });
    await batch(comandos);

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Erro ao processar webhook do Autentique:', error);
    return NextResponse.json({ error: 'Erro ao processar webhook do Autentique.' }, { status: 500 });
  }
}
