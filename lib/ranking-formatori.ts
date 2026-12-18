import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/fetch-all'

// ─────────────────────────────────────────────────────────────────────────────
// Ranking formatori
//
// Ogni indicatore produce un punteggio 0–100 (o null se mancano dati).
// Il punteggio finale è la media pesata dei soli indicatori disponibili
// (i pesi vengono riproporzionati), così chi non ha ancora dati su un indicatore
// non viene penalizzato; la "copertura" dice su quanta parte dei pesi si basa.
//
// Pesi e soglie sono qui, in un unico punto: modificali qui.
// ─────────────────────────────────────────────────────────────────────────────

export const PESI = {
  valutazione: 30,
  ore: 10,
  accettazione: 10,
  // Solo informativo (peso 0): il ritardo dipende spesso dall'OK della scuola.
  // Resta visibile in tabella ma non entra nel punteggio finale.
  calendario: 0,
  conferma_ore: 20,
  questionari: 20,
  solleciti: 5,
  stabilita: 5,
} as const
export type IndicatoreKey = keyof typeof PESI

export const SOGLIE = {
  /** Valutazione: 3,0 → 0 punti, 5,0 → 100 punti. */
  valutazione_min: 3,
  valutazione_max: 5,
  /** Con pochi questionari la media si avvicina a quella della piattaforma (peso = N risposte fittizie). */
  valutazione_k: 10,
  /** Accettazione: entro 24 h = 100 punti, 48 h (limite oltre cui il sistema revoca l'assegnazione) = 0. */
  accettazione_ore_ok: 24,
  accettazione_ore_ko: 48,
  /** Calendario: dall'accettazione al calendario completo. Entro 7 giorni = 100, 30 giorni o più = 0. */
  calendario_giorni_ok: 7,
  calendario_giorni_ko: 30,
  /** Conferma ore: una sessione è puntuale se confermata entro N giorni dalla sua fine. */
  conferma_giorni: 3,
  /** Questionario: puntuale se generato entro N giorni dall'ultima sessione del corso. */
  questionario_giorni: 7,
  /** Stabilità: modifiche per colpa del formatore / sessioni. A questo tasso il punteggio è 0. */
  stabilita_tasso_ko: 0.25,
} as const

/**
 * Solleciti che segnalano un ritardo del formatore (conteggiati una volta per corso).
 * Esclusi di proposito i solleciti sul calendario incompleto (sollecito_1/2/3): spesso il
 * formatore ha il calendario pronto ma attende l'OK della scuola, quindi il ritardo non
 * dipende da lui.
 */
export const SOLLECITI_RITARDO = [
  'reminder_accettazione', // assegnazione non accettata
  'reminder_questionario', // questionario non somministrato
] as const

export interface RankingRiga {
  formatore_id: string
  nome: string
  // valori grezzi
  media_valutazione: number | null   // media grezza 1–5
  risposte: number
  ore_erogate: number
  accettazione_ore: number | null    // mediana
  n_accettazioni: number
  calendario_giorni: number | null   // mediana
  n_calendari: number
  conferma_pct: number | null        // % sessioni confermate entro N giorni
  n_sessioni_confermate: number
  questionari_pct: number | null     // % corsi con questionario puntuale
  n_corsi_questionario: number
  corsi_sollecitati_pct: number | null
  n_corsi: number
  modifiche_tasso: number | null
  n_modifiche: number
  // punteggi 0–100 per indicatore
  punteggi: Record<IndicatoreKey, number | null>
  punteggio: number | null
  copertura: number                  // % dei pesi su cui si basa il punteggio
  posizione: number | null
}

interface CorsoRow {
  id: string
  formatore_id: string | null
  stato_assegnazione: string
  accettazione_richiesta_at: string | null
  accettazione_risposta_at: string | null
  calendario_inviato_at: string | null
  questionario_generato_at: string | null
}
interface SessioneRow { corso_id: string; data: string; ora_fine: string | null; ore: number; completata: boolean; completata_at: string | null }
interface SollecitoRow { corso_id: string; tipo: string }
interface LogRow { corso_id: string | null; tipo_modifica: string | null; motivazione_categoria: string | null; created_at: string | null }
interface QuestRow {
  corso_id: string | null; formatore: string | null
  media_formatore: number | null; media_contenuti: number | null; media_apprendimento: number | null
  numero_risposte: number | null; data_somministrazione: string | null; created_at: string
}

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n))
const round1 = (n: number) => Math.round(n * 10) / 10
const day = (iso: string | null | undefined) => (iso ? iso.substring(0, 10) : '')
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim()

function mediana(v: number[]): number | null {
  if (v.length === 0) return null
  const s = [...v].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Vale 100 fino a `ok`, 0 da `ko` in poi, lineare in mezzo (valori più bassi = meglio). */
function scoreDecrescente(x: number, ok: number, ko: number): number {
  return clamp(((ko - x) / (ko - ok)) * 100)
}

export async function calcolaRanking(
  admin: SupabaseClient,
  periodo: { da?: string; a?: string } = {},
): Promise<RankingRiga[]> {
  const { da, a } = periodo
  const inPeriodo = (d: string) => !!d && (!da || d >= da) && (!a || d <= a)
  const oggi = new Date().toISOString().substring(0, 10)

  // ── Lettura dati (tutte le query a blocchi: PostgREST tronca a 1000 righe) ──
  const [corsi, sessioni, solleciti, calendariCompleti, log, quest] = await Promise.all([
    fetchAll<CorsoRow>((f, t) =>
      admin.from('corsi')
        .select('id, formatore_id, stato_assegnazione, accettazione_richiesta_at, accettazione_risposta_at, calendario_inviato_at, questionario_generato_at')
        .not('formatore_id', 'is', null).order('id').range(f, t)),
    fetchAll<SessioneRow>((f, t) =>
      admin.from('sessioni')
        .select('corso_id, data, ora_fine, ore, completata, completata_at')
        .order('id').range(f, t)),
    fetchAll<SollecitoRow>((f, t) =>
      admin.from('solleciti_log')
        .select('corso_id, tipo')
        .in('tipo', [...SOLLECITI_RITARDO])
        .gte('sent_at', da ?? '1970-01-01').lte('sent_at', a ? `${a}T23:59:59` : '2999-12-31')
        .order('id').range(f, t)),
    // Evento "calendario completo": registrato una sola volta quando le ore pianificate raggiungono
    // quelle del corso, indipendentemente da chi ha inserito le sessioni (formatore o amministrazione).
    fetchAll<{ corso_id: string; sent_at: string }>((f, t) =>
      admin.from('solleciti_log')
        .select('corso_id, sent_at')
        .eq('tipo', 'notifica_calendario_completo')
        .order('id').range(f, t)),
    fetchAll<LogRow>((f, t) =>
      admin.from('sessioni_log')
        .select('corso_id, tipo_modifica, motivazione_categoria, created_at')
        .eq('motivazione_categoria', 'impegno_formatore')
        .in('tipo_modifica', ['modifica_data', 'eliminazione'])
        .order('id').range(f, t)),
    fetchAll<QuestRow>((f, t) =>
      admin.from('questionari_risultati')
        .select('corso_id, formatore, media_formatore, media_contenuti, media_apprendimento, numero_risposte, data_somministrazione, created_at')
        .not('media_formatore', 'is', null).not('media_contenuti', 'is', null).not('media_apprendimento', 'is', null)
        .order('created_at', { ascending: false }).order('id').range(f, t)),
  ])

  const formatoreIds = [...new Set(corsi.map(c => c.formatore_id as string))]
  if (formatoreIds.length === 0) return []
  const { data: profili } = await admin.from('profiles').select('id, nome').in('id', formatoreIds)
  const nomeById = new Map<string, string>()
  const idByNome = new Map<string, string>()
  for (const p of (profili ?? []) as { id: string; nome: string }[]) {
    nomeById.set(p.id, p.nome)
    idByNome.set(norm(p.nome), p.id)
  }

  const calendarioCompletoAt = new Map<string, string>()
  for (const r of calendariCompleti) {
    const prec = calendarioCompletoAt.get(r.corso_id)
    if (!prec || r.sent_at < prec) calendarioCompletoAt.set(r.corso_id, r.sent_at)
  }

  const formatoreDelCorso = new Map(corsi.map(c => [c.id, c.formatore_id as string]))
  const corsiAccettati = corsi.filter(c => c.stato_assegnazione === 'accettato')

  // sessioni per corso
  const sessioniPerCorso = new Map<string, SessioneRow[]>()
  for (const s of sessioni) {
    if (!formatoreDelCorso.has(s.corso_id)) continue
    if (!sessioniPerCorso.has(s.corso_id)) sessioniPerCorso.set(s.corso_id, [])
    sessioniPerCorso.get(s.corso_id)!.push(s)
  }

  // media globale piattaforma (per la correzione sui pochi questionari)
  const dataQuest = (q: QuestRow) => day(q.data_somministrazione) || day(q.created_at)
  const questPeriodo = quest.filter(q => inPeriodo(dataQuest(q)))
  let sommaG = 0, nG = 0
  for (const q of questPeriodo) {
    const n = q.numero_risposte ?? 1
    sommaG += ((Number(q.media_formatore) + Number(q.media_contenuti) + Number(q.media_apprendimento)) / 3) * n
    nG += n
  }
  const mediaGlobale = nG > 0 ? sommaG / nG : null

  const righe: RankingRiga[] = []

  for (const fid of formatoreIds) {
    const miei = corsi.filter(c => c.formatore_id === fid)
    const mieiAcc = corsiAccettati.filter(c => c.formatore_id === fid)
    const mieiIds = new Set(miei.map(c => c.id))

    // ── Ore erogate e conferma ore ──
    let ore = 0
    let confermate = 0, confermatePuntuali = 0
    let sessioniTotPeriodo = 0
    const corsiConAttivita = new Set<string>()
    for (const c of miei) {
      for (const s of sessioniPerCorso.get(c.id) ?? []) {
        if (!inPeriodo(s.data)) continue
        sessioniTotPeriodo++
        corsiConAttivita.add(c.id)
        if (s.completata) {
          ore += Number(s.ore)
          if (s.completata_at) {
            confermate++
            const fine = new Date(`${s.data}T${(s.ora_fine ?? '23:59').substring(0, 5)}:00`)
            const limite = fine.getTime() + SOGLIE.conferma_giorni * 86400000
            if (new Date(s.completata_at).getTime() <= limite) confermatePuntuali++
          }
        }
      }
    }

    // ── Accettazione (ore) e calendario (giorni) ──
    const oreAcc: number[] = []
    const giorniCal: number[] = []
    for (const c of mieiAcc) {
      if (c.accettazione_richiesta_at && c.accettazione_risposta_at && inPeriodo(day(c.accettazione_risposta_at))) {
        const h = (new Date(c.accettazione_risposta_at).getTime() - new Date(c.accettazione_richiesta_at).getTime()) / 3600000
        if (h >= 0) oreAcc.push(h)
      }
      // Stesso criterio per tutti: dall'accettazione al calendario completo (chiunque lo abbia inserito).
      // Se manca l'evento (corsi precedenti alla sua introduzione) si usa l'invio del calendario alla scuola.
      const calendarioPronto = calendarioCompletoAt.get(c.id) ?? c.calendario_inviato_at
      if (c.accettazione_risposta_at && calendarioPronto && inPeriodo(day(calendarioPronto))) {
        const g = (new Date(calendarioPronto).getTime() - new Date(c.accettazione_risposta_at).getTime()) / 86400000
        giorniCal.push(Math.max(0, g))
      }
    }

    // ── Questionari somministrati puntualmente ──
    // Corsi finiti da più di N giorni (ultima sessione) nel periodo: il questionario doveva già esserci.
    let qCorsi = 0, qPuntuali = 0
    for (const c of mieiAcc) {
      const date = (sessioniPerCorso.get(c.id) ?? []).map(s => s.data).sort()
      const ultima = date[date.length - 1]
      if (!ultima || !inPeriodo(ultima)) continue
      const scadenza = new Date(`${ultima}T00:00:00Z`).getTime() + SOGLIE.questionario_giorni * 86400000
      if (new Date(`${oggi}T00:00:00Z`).getTime() < scadenza) continue // non ancora scaduto
      qCorsi++
      if (c.questionario_generato_at && new Date(c.questionario_generato_at).getTime() <= scadenza + 86400000) qPuntuali++
    }

    // ── Solleciti ricevuti (corsi con almeno un sollecito di ritardo) ──
    const corsiSollecitati = new Set(solleciti.filter(s => mieiIds.has(s.corso_id)).map(s => s.corso_id))
    const corsiDenominatore = mieiAcc.filter(c =>
      corsiConAttivita.has(c.id) || (c.accettazione_risposta_at && inPeriodo(day(c.accettazione_risposta_at))) || (!da && !a))
    const denIds = new Set(corsiDenominatore.map(c => c.id))
    const nSollecitati = [...corsiSollecitati].filter(id => denIds.has(id)).length

    // ── Stabilità del calendario ──
    const nModifiche = log.filter(l => l.corso_id && mieiIds.has(l.corso_id) && inPeriodo(day(l.created_at))).length

    // ── Valutazione ──
    let sommaV = 0, nV = 0
    for (const q of questPeriodo) {
      const proprietario = q.corso_id ? formatoreDelCorso.get(q.corso_id) : idByNome.get(norm(q.formatore))
      if (proprietario !== fid) continue
      const n = q.numero_risposte ?? 1
      sommaV += ((Number(q.media_formatore) + Number(q.media_contenuti) + Number(q.media_apprendimento)) / 3) * n
      nV += n
    }
    const mediaV = nV > 0 ? sommaV / nV : null

    // ── Punteggi ──
    const punteggi: Record<IndicatoreKey, number | null> = {
      valutazione: null, ore: null, accettazione: null, calendario: null,
      conferma_ore: null, questionari: null, solleciti: null, stabilita: null,
    }
    if (mediaV !== null && mediaGlobale !== null) {
      const adj = (nV * mediaV + SOGLIE.valutazione_k * mediaGlobale) / (nV + SOGLIE.valutazione_k)
      punteggi.valutazione = clamp(((adj - SOGLIE.valutazione_min) / (SOGLIE.valutazione_max - SOGLIE.valutazione_min)) * 100)
    }
    const medAcc = mediana(oreAcc)
    if (medAcc !== null) punteggi.accettazione = scoreDecrescente(medAcc, SOGLIE.accettazione_ore_ok, SOGLIE.accettazione_ore_ko)
    const medCal = mediana(giorniCal)
    if (medCal !== null) punteggi.calendario = scoreDecrescente(medCal, SOGLIE.calendario_giorni_ok, SOGLIE.calendario_giorni_ko)
    if (confermate > 0) punteggi.conferma_ore = (confermatePuntuali / confermate) * 100
    if (qCorsi > 0) punteggi.questionari = (qPuntuali / qCorsi) * 100
    if (corsiDenominatore.length > 0) punteggi.solleciti = (1 - nSollecitati / corsiDenominatore.length) * 100
    if (sessioniTotPeriodo > 0) {
      punteggi.stabilita = scoreDecrescente(nModifiche / sessioniTotPeriodo, 0, SOGLIE.stabilita_tasso_ko)
    }

    righe.push({
      formatore_id: fid,
      nome: nomeById.get(fid) ?? '—',
      media_valutazione: mediaV !== null ? Math.round(mediaV * 100) / 100 : null,
      risposte: nV,
      ore_erogate: round1(ore),
      accettazione_ore: medAcc !== null ? round1(medAcc) : null,
      n_accettazioni: oreAcc.length,
      calendario_giorni: medCal !== null ? round1(medCal) : null,
      n_calendari: giorniCal.length,
      conferma_pct: confermate > 0 ? Math.round((confermatePuntuali / confermate) * 100) : null,
      n_sessioni_confermate: confermate,
      questionari_pct: qCorsi > 0 ? Math.round((qPuntuali / qCorsi) * 100) : null,
      n_corsi_questionario: qCorsi,
      corsi_sollecitati_pct: corsiDenominatore.length > 0 ? Math.round((nSollecitati / corsiDenominatore.length) * 100) : null,
      n_corsi: corsiDenominatore.length,
      modifiche_tasso: sessioniTotPeriodo > 0 ? Math.round((nModifiche / sessioniTotPeriodo) * 1000) / 10 : null,
      n_modifiche: nModifiche,
      punteggi,
      punteggio: null,
      copertura: 0,
      posizione: null,
    })
  }

  // Punteggio "ore erogate": relativo al formatore con più ore nel periodo
  const maxOre = Math.max(0, ...righe.map(r => r.ore_erogate))
  for (const r of righe) r.punteggi.ore = maxOre > 0 ? (r.ore_erogate / maxOre) * 100 : null

  // Punteggio finale: media pesata sugli indicatori disponibili
  for (const r of righe) {
    let somma = 0, pesi = 0
    for (const k of Object.keys(PESI) as IndicatoreKey[]) {
      const p = r.punteggi[k]
      if (p === null) continue
      somma += p * PESI[k]
      pesi += PESI[k]
    }
    r.copertura = pesi // i pesi sommano a 100
    r.punteggio = pesi > 0 ? round1(somma / pesi) : null
  }

  // Posizione: solo chi ha almeno un indicatore e ore/attività nel periodo
  const classificati = righe
    .filter(r => r.punteggio !== null && (r.ore_erogate > 0 || r.n_corsi > 0 || r.risposte > 0))
    .sort((x, y) => (y.punteggio! - x.punteggio!) || (y.ore_erogate - x.ore_erogate))
  classificati.forEach((r, i) => { r.posizione = i + 1 })

  return [...classificati, ...righe.filter(r => r.posizione === null).sort((x, y) => x.nome.localeCompare(y.nome))]
}
