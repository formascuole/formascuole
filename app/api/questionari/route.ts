import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

// Il webhook ora attende la generazione dell'attestato: serve più dei 10s di default
export const maxDuration = 60

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://formascuole.vercel.app'

function stripHtml(s: unknown): string | null {
  if (s == null || s === '') return null
  return String(s).replace(/<[^>]*>/g, '').trim() || null
}

function toMedia(v: unknown): number | null {
  if (v == null || v === '') return null
  const n = parseFloat(String(v).replace(',', '.'))
  return isNaN(n) ? null : n
}

async function parseBody(request: NextRequest): Promise<Record<string, unknown>> {
  const ct = request.headers.get('content-type') ?? ''
  if (ct.includes('application/x-www-form-urlencoded')) {
    const text = await request.text()
    const params = new URLSearchParams(text)
    const obj: Record<string, unknown> = {}
    params.forEach((value, key) => { obj[key] = value })
    return obj
  }
  return request.json()
}

export async function POST(request: NextRequest) {
  const secret = request.headers.get('x-webhook-secret')
  if (!secret || secret !== process.env.WEBHOOK_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: Record<string, unknown>
  try {
    body = await parseBody(request)
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  console.log('[questionari/webhook] received fields:', JSON.stringify(body, null, 2))

  const {
    corso_id,
    scuola,
    titolo_corso,
    tipo_corso,
    formatore,
    nome_formatore,
    regione,
    provincia,
    linea_finanziamento,
    data_somministrazione,
    media_formatore,
    media_contenuti,
    media_apprendimento,
    impatto_applicare,
    testo_strumenti,
    testo_suggerimenti,
    riassunto_ai,
    numero_risposte,
    vuole_attestato,
    attestato_nome,
    attestato_cognome,
    attestato_email,
  } = body

  const admin = createAdminClient()

  // ── Anti-duplicato ───────────────────────────────────────────────────────
  // Il payload non ha un id univoco, quindi si confronta il contenuto: stesso corso,
  // stessa data di somministrazione, stesse medie, stesso numero di risposte e stesso
  // riassunto AI. Il riassunto AI è testo libero generato per quel gruppo di risposte,
  // quindi due questionari diversi non lo condividono: se manca, non si deduplica
  // (meglio un doppione che perdere un questionario vero).
  const riassuntoNorm = stripHtml(riassunto_ai)
  if (riassuntoNorm) {
    let dupQuery = admin
      .from('questionari_risultati')
      .select('id')
      .eq('riassunto_ai', riassuntoNorm)
      .eq('numero_risposte', numero_risposte ? Number(numero_risposte) : 1)
    dupQuery = corso_id ? dupQuery.eq('corso_id', String(corso_id)) : dupQuery.is('corso_id', null)
    dupQuery = data_somministrazione
      ? dupQuery.eq('data_somministrazione', String(data_somministrazione))
      : dupQuery.is('data_somministrazione', null)
    const mf = toMedia(media_formatore)
    const mc = toMedia(media_contenuti)
    const ma = toMedia(media_apprendimento)
    dupQuery = mf !== null ? dupQuery.eq('media_formatore', mf) : dupQuery.is('media_formatore', null)
    dupQuery = mc !== null ? dupQuery.eq('media_contenuti', mc) : dupQuery.is('media_contenuti', null)
    dupQuery = ma !== null ? dupQuery.eq('media_apprendimento', ma) : dupQuery.is('media_apprendimento', null)

    const { data: esistente } = await dupQuery.limit(1).maybeSingle()
    if (esistente) {
      console.log('[questionari/webhook] duplicato ignorato, id esistente:', esistente.id)
      // Nessun nuovo insert e nessun nuovo attestato (già gestito al primo invio)
      return NextResponse.json({ success: true, duplicate: true, id: esistente.id })
    }
  }

  const { data, error } = await admin
    .from('questionari_risultati')
    .insert({
      corso_id: corso_id || null,
      scuola: scuola || null,
      titolo_corso: titolo_corso || null,
      tipo_corso: tipo_corso || null,
      formatore: formatore || nome_formatore || null,
      regione: regione || null,
      provincia: provincia || null,
      linea_finanziamento: linea_finanziamento || null,
      data_somministrazione: data_somministrazione || null,
      media_formatore: toMedia(media_formatore),
      media_contenuti: toMedia(media_contenuti),
      media_apprendimento: toMedia(media_apprendimento),
      impatto_applicare: impatto_applicare || null,
      testo_strumenti: stripHtml(testo_strumenti),
      testo_suggerimenti: stripHtml(testo_suggerimenti),
      riassunto_ai: stripHtml(riassunto_ai),
      numero_risposte: numero_risposte ? Number(numero_risposte) : 1,
    })
    .select('id')
    .single()

  if (error) {
    console.error('[questionari/webhook] insert error:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  console.log('[questionari/webhook] inserted id:', data.id)

  // Generazione dell'attestato (attesa prima di rispondere, vedi sotto)
  console.log('[questionari/webhook] vuole_attestato:', JSON.stringify(vuole_attestato))
  console.log('[questionari/webhook] attestato_email:', JSON.stringify(attestato_email))
  console.log('[questionari/webhook] corso_id:', JSON.stringify(corso_id))

  const vuoleAttestatoNorm = String(vuole_attestato ?? '').toLowerCase().replace(/[ìí]/g, 'i').trim()
  const wantsAttestato = ['si', 'yes', 'true', '1'].includes(vuoleAttestatoNorm)
  console.log('[questionari/webhook] wantsAttestato:', wantsAttestato, '(normalized:', vuoleAttestatoNorm, ')')

  let attestatoEsito: { generato: boolean; email_inviata?: boolean; errore?: string | null } | null = null

  if (wantsAttestato && corso_id && attestato_nome && attestato_cognome && attestato_email) {
    const attestatoUrl = `${APP_URL}/api/attestati/genera`
    console.log('[questionari/webhook] calling attestato genera:', attestatoUrl)
    const payload = {
      corso_id: String(corso_id),
      attestato_nome: String(attestato_nome),
      attestato_cognome: String(attestato_cognome),
      attestato_email: String(attestato_email),
    }
    // La chiamata va ATTESA prima di rispondere: su Vercel un lavoro lasciato in sospeso dopo la
    // risposta può restare congelato (attestati mancanti o in ritardo). Un errore qui non deve far
    // fallire il webhook: il questionario è già salvato e Make non deve rinviarlo.
    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 45000)
      const res = await fetch(attestatoUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': process.env.WEBHOOK_SECRET ?? '',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout))
      const resBody = await res.json().catch(() => ({})) as { email_inviata?: boolean; email_errore?: string | null; error?: string }
      if (!res.ok) {
        attestatoEsito = { generato: false, errore: resBody.error ?? `HTTP ${res.status}` }
        console.error('[questionari/webhook] ATTESTATO NON GENERATO', JSON.stringify({ corso_id, email: attestato_email, status: res.status, errore: resBody.error }))
      } else {
        attestatoEsito = { generato: true, email_inviata: resBody.email_inviata !== false, errore: resBody.email_errore ?? null }
        console.log('[questionari/webhook] attestato genera response:', res.status, JSON.stringify(resBody))
      }
    } catch (err) {
      attestatoEsito = { generato: false, errore: err instanceof Error ? err.message : String(err) }
      console.error('[questionari/webhook] ATTESTATO NON GENERATO (errore di rete o timeout)', JSON.stringify({ corso_id, email: attestato_email, errore: attestatoEsito.errore }))
    }
  } else {
    console.log('[questionari/webhook] attestato skipped — missing fields or wantsAttestato=false')
    // Richiesta di attestato ma dati incompleti: era un salto silenzioso, ora resta nei log con i campi mancanti
    if (wantsAttestato) {
      console.error('[questionari/webhook] ATTESTATO RICHIESTO MA NON GENERABILE', JSON.stringify({
        corso_id: corso_id ?? null, nome: !!attestato_nome, cognome: !!attestato_cognome, email: !!attestato_email,
      }))
    }
  }

  return NextResponse.json({ success: true, id: data.id, attestato: attestatoEsito })
}
