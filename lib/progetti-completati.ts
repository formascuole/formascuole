import type { Financials, RegimeFiscale } from '@/lib/economia-utils'

/**
 * Costo reale per l'ente di un compenso (formatore o tutor).
 * La ritenuta del 20% (prestazione occasionale) è versata dall'ente ma è già
 * compresa nell'imponibile: non si somma. IVA di rivalsa e INPS 4% sono costi in più.
 */
export function costoEnte(f: Pick<Financials, 'imponibile' | 'iva' | 'inps'>): number {
  return f.imponibile + f.iva + f.inps
}

/**
 * Ore di tutoraggio da considerare per un corso con tutor assegnato.
 * Se il campo ore_tutoraggio non è compilato si usano le ore totali del corso:
 * è la stessa regola con cui si generano le lettere di incarico del tutor.
 */
export function oreTutoraggioEffettive(oreTutoraggio: unknown, oreTotali: unknown): number {
  const ore = Number(oreTutoraggio)
  return ore > 0 ? ore : Number(oreTotali) || 0
}

export interface CostoRiga {
  imponibile: number
  iva: number
  inps: number
  /** Ritenuta versata dall'ente (importo positivo, solo informativa: già inclusa nell'imponibile) */
  ritenuta: number
  /** imponibile + IVA + INPS */
  totale: number
}

export const COSTO_VUOTO: CostoRiga = { imponibile: 0, iva: 0, inps: 0, ritenuta: 0, totale: 0 }

export function costoRigaDa(f: Financials): CostoRiga {
  return {
    imponibile: f.imponibile,
    iva: f.iva,
    inps: f.inps,
    ritenuta: Math.abs(f.ritenuta),
    totale: costoEnte(f),
  }
}

export interface CorsoProgettoRow {
  corso_id: string
  title: string
  tipo: string
  formatore_nome: string
  regime: RegimeFiscale
  ore: number
  tariffa: number | null
  costo_formatore: CostoRiga
  tutor_nome: string | null
  regime_tutor: RegimeFiscale | null
  ore_tutor: number
  tariffa_tutor: number | null
  costo_tutor: CostoRiga
  /** Fatturato alla scuola (esente IVA). 0 nei progetti in subappalto */
  fatturato_scuola: number
  /** Imponibile fatturato al partner. 0 nei progetti non in subappalto */
  imponibile_subappalto: number
  /** Segnalazioni su dati mancanti che rendono il calcolo incompleto */
  dati_mancanti: string[]
  /** Ore al 100% ma il formatore non ha premuto «Corso completato» */
  non_dichiarato: boolean
}

export interface ProgettoCompletatoRow {
  id: string
  school_name: string
  finanziamento_id: string | null
  finanziamento_nome: string | null
  partner_id: string | null
  partner_nome: string | null
  is_subappalto: boolean
  anno: string | null
  n_corsi: number
  n_corsi_totali: number
  ore_formazione: number
  ore_tutor: number
  // Ricavi
  fatturato_corsi: number          // corsi alla scuola, esenti IVA
  imponibile_subappalto: number    // corsi fatturati al partner (subappalto)
  iva_subappalto: number           // IVA 22% sulla fattura al partner (informativa)
  quota_progetto: number           // imponibile, IVA 22% in split payment
  iva_quota_split: number          // IVA versata dalla scuola all'Erario (informativa)
  ricavi: number                   // fatturato_corsi + imponibile_subappalto + quota_progetto
  // Costi
  costo_formatori: CostoRiga
  costo_tutor: CostoRiga
  fee_partner: number              // commissione IVA inclusa (0 in subappalto o senza partner)
  fee_partner_imponibile: number
  fee_partner_iva: number
  // Margine
  margine: number
  margine_pct: number | null
  corsi: CorsoProgettoRow[]
  /** Numero di corsi con dati mancanti (tariffe) */
  corsi_con_avvisi: number
}

export function sommaCosti(a: CostoRiga, b: CostoRiga): CostoRiga {
  return {
    imponibile: a.imponibile + b.imponibile,
    iva: a.iva + b.iva,
    inps: a.inps + b.inps,
    ritenuta: a.ritenuta + b.ritenuta,
    totale: a.totale + b.totale,
  }
}
