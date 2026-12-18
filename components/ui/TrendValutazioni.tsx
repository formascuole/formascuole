'use client'
import {
  ResponsiveContainer, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, Legend,
} from 'recharts'
import type { QuestionarioRisultato } from '@/lib/types'

// Un mese entra nella linea "media del mese" solo se ha almeno questo numero di risposte:
// con poche risposte il valore oscilla troppo. La media cumulata li include sempre.
const MIN_RISPOSTE_MESE = 5

interface Props {
  questionari: QuestionarioRisultato[]
  /** Media di tutta la piattaforma: da passare SOLO nelle viste admin. */
  mediaPiattaforma?: number | null
}

interface CorsoMese {
  titolo: string
  scuola: string
  risposte: number
  media: number
  prima: string          // data del primo questionario del corso in quel mese
}

interface MeseRow {
  mese: string          // YYYY-MM
  label: string         // es. "set 26"
  risposte: number
  mediaMese: number | null
  mediaCumulata: number
  corsi: CorsoMese[]     // corsi con risposte in quel mese, per il tooltip
}

interface CorsoRow {
  titolo: string
  scuola: string
  risposte: number
  media: number
  prima: string         // data del primo questionario del corso
}

// Stessa formula usata nelle altre schermate: media delle tre medie, pesata sul numero di risposte
function mediaRiga(q: QuestionarioRisultato): number {
  return (Number(q.media_formatore ?? 0) + Number(q.media_contenuti ?? 0) + Number(q.media_apprendimento ?? 0)) / 3
}

function normalizzaTitolo(t: string | null): string {
  return (t ?? '').replace(/\s+/g, ' ').trim()
}

function labelMese(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1, 1))
  const mese = d.toLocaleDateString('it-IT', { month: 'short', timeZone: 'UTC' }).replace('.', '')
  return `${mese} ${String(y).slice(2)}`
}

// Chiave del corso per ogni questionario: l'edizione (corso_id) se c'è. Senza corso_id si unisce
// all'edizione solo se titolo + scuola corrispondono a una sola edizione; altrimenti resta a parte.
function chiaviCorso(questionari: QuestionarioRisultato[]): string[] {
  const base = (q: QuestionarioRisultato) =>
    `${normalizzaTitolo(q.titolo_corso).toLowerCase()}|${normalizzaTitolo(q.scuola).toLowerCase()}`
  const perBase = new Map<string, Set<string>>()
  for (const q of questionari) {
    if (!q.corso_id) continue
    const b = base(q)
    const set = perBase.get(b) ?? new Set<string>()
    set.add(q.corso_id)
    perBase.set(b, set)
  }
  return questionari.map(q => {
    if (q.corso_id) return `id:${q.corso_id}`
    const ids = perBase.get(base(q))
    if (ids && ids.size === 1) return `id:${Array.from(ids)[0]}`
    return `nome:${base(q)}`
  })
}

export function calcolaTrend(questionari: QuestionarioRisultato[]): { mesi: MeseRow[]; corsi: CorsoRow[] } {
  const perMese = new Map<string, { somma: number; risposte: number; corsi: Map<string, { titolo: string; scuola: string; somma: number; risposte: number; prima: string }> }>()
  const perCorso = new Map<string, { titolo: string; scuola: string; somma: number; risposte: number; prima: string }>()

  const chiavi = chiaviCorso(questionari)
  for (let i = 0; i < questionari.length; i++) {
    const q = questionari[i]
    const n = q.numero_risposte ?? 1
    const media = mediaRiga(q)
    const giorno = (q.data_somministrazione || q.created_at || '').slice(0, 10)
    const data = giorno.slice(0, 7)
    const titolo = normalizzaTitolo(q.titolo_corso) || 'Corso non indicato'
    const scuola = normalizzaTitolo(q.scuola) || 'Scuola non indicata'
    // Un corso = un'edizione (corso_id): edizioni diverse, anche nella stessa scuola, restano separate
    const key = chiavi[i]
    if (data.length === 7) {
      const m = perMese.get(data) ?? { somma: 0, risposte: 0, corsi: new Map() }
      m.somma += media * n
      m.risposte += n
      const cm = m.corsi.get(key) ?? { titolo, scuola, somma: 0, risposte: 0, prima: giorno }
      if (giorno && (!cm.prima || giorno < cm.prima)) cm.prima = giorno
      cm.somma += media * n
      cm.risposte += n
      m.corsi.set(key, cm)
      perMese.set(data, m)
    }
    const c = perCorso.get(key) ?? { titolo, scuola, somma: 0, risposte: 0, prima: giorno }
    if (giorno && (!c.prima || giorno < c.prima)) c.prima = giorno
    c.somma += media * n
    c.risposte += n
    perCorso.set(key, c)
  }

  const mesiOrdinati = Array.from(perMese.keys()).sort()
  const mesi: MeseRow[] = []
  let sommaCum = 0
  let risposteCum = 0
  for (const ym of mesiOrdinati) {
    const m = perMese.get(ym)!
    sommaCum += m.somma
    risposteCum += m.risposte
    mesi.push({
      mese: ym,
      label: labelMese(ym),
      risposte: m.risposte,
      mediaMese: m.risposte >= MIN_RISPOSTE_MESE ? m.somma / m.risposte : null,
      mediaCumulata: sommaCum / risposteCum,
      corsi: Array.from(m.corsi.values())
        .map(c => ({ titolo: c.titolo, scuola: c.scuola, risposte: c.risposte, media: c.somma / c.risposte, prima: c.prima }))
        .sort((a, b) => a.prima.localeCompare(b.prima)),
    })
  }

  const corsi: CorsoRow[] = Array.from(perCorso.values())
    .map(c => ({ titolo: c.titolo, scuola: c.scuola, risposte: c.risposte, media: c.somma / c.risposte, prima: c.prima }))
    // Ordine cronologico: dal corso con il primo questionario più vecchio al più recente
    .sort((a, b) => a.prima.localeCompare(b.prima))

  return { mesi, corsi }
}

function TooltipTrend({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: MeseRow }> }) {
  const row = payload?.[0]?.payload
  if (!active || !row) return null
  return (
    <div className="bg-white rounded-lg px-3 py-2 text-xs shadow-sm" style={{ border: '0.5px solid #e5e5e5' }}>
      <div className="font-semibold text-gray-800 mb-1">{row.label}</div>
      <div className="text-gray-500">Risposte nel mese: <span className="font-medium text-gray-800">{row.risposte}</span></div>
      <div className="text-gray-500">
        Media del mese:{' '}
        <span className="font-medium text-gray-800">
          {row.mediaMese != null ? row.mediaMese.toFixed(2) : `n/d (meno di ${MIN_RISPOSTE_MESE} risposte)`}
        </span>
      </div>
      <div className="text-gray-500">Media cumulata: <span className="font-medium text-gray-800">{row.mediaCumulata.toFixed(2)}</span></div>
      {row.corsi.length > 0 && (
        <div className="mt-2 pt-2 space-y-1.5" style={{ borderTop: '0.5px solid #e5e5e5', maxWidth: 280 }}>
          {row.corsi.map(c => (
            <div key={`${c.titolo}|${c.scuola}|${c.prima}`}>
              <div className="font-medium text-gray-800 leading-snug">{c.titolo}</div>
              <div className="text-gray-500">{c.scuola} · dal {c.prima.split('-').reverse().join('/')} · {c.risposte} {c.risposte === 1 ? 'risposta' : 'risposte'} · media {c.media.toFixed(2)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function TrendValutazioni({ questionari, mediaPiattaforma = null }: Props) {
  const { mesi, corsi } = calcolaTrend(questionari)
  if (mesi.length === 0) return null

  return (
    <div className="bg-white rounded-xl p-5" style={{ border: '0.5px solid #e5e5e5' }}>
      <div className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-1">Andamento delle valutazioni</div>
      <p className="text-xs text-gray-400 mb-4">
        La media cumulata cresce lentamente perché ogni nuova risposta pesa in proporzione a tutte quelle già ricevute.
        La media del mese compare solo per i mesi con almeno {MIN_RISPOSTE_MESE} risposte.
      </p>

      <div style={{ width: '100%', height: 240 }}>
        <ResponsiveContainer>
          <ComposedChart data={mesi} margin={{ top: 8, right: 12, bottom: 0, left: -20 }}>
            <CartesianGrid stroke="#f0f0f0" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#9ca3af' }} tickLine={false} axisLine={{ stroke: '#e5e5e5' }} />
            <YAxis domain={[1, 5]} ticks={[1, 2, 3, 4, 5]} tick={{ fontSize: 11, fill: '#9ca3af' }} tickLine={false} axisLine={false} />
            <Tooltip content={TooltipTrend} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            {mediaPiattaforma != null && (
              <ReferenceLine
                y={mediaPiattaforma}
                stroke="#6b7280"
                strokeDasharray="4 4"
                label={{ value: `Piattaforma ${mediaPiattaforma.toFixed(2)}`, position: 'insideTopRight', fontSize: 10, fill: '#6b7280' }}
              />
            )}
            <Line type="monotone" dataKey="mediaMese" name="Media del mese" stroke="#9ca3af" strokeWidth={1.5} dot={{ r: 3 }} connectNulls isAnimationActive={false} />
            <Line type="monotone" dataKey="mediaCumulata" name="Media cumulata" stroke="#d64b55" strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-5">
        <div className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-2">Media per corso</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] text-gray-400 uppercase tracking-wide">
                <th className="py-1.5 pr-3 font-medium">Corso</th>
                <th className="py-1.5 px-3 font-medium">Scuola</th>
                <th className="py-1.5 px-3 font-medium whitespace-nowrap">Primo questionario</th>
                <th className="py-1.5 px-3 font-medium text-right">Risposte</th>
                <th className="py-1.5 pl-3 font-medium text-right">Media</th>
              </tr>
            </thead>
            <tbody>
              {corsi.map(c => (
                <tr key={`${c.titolo}|${c.scuola}|${c.prima}`} style={{ borderTop: '0.5px solid #f0f0f0' }}>
                  <td className="py-2 pr-3 text-gray-700">{c.titolo}</td>
                  <td className="py-2 px-3 text-gray-500">{c.scuola}</td>
                  <td className="py-2 px-3 text-gray-500 whitespace-nowrap">{c.prima ? c.prima.split('-').reverse().join('/') : '—'}</td>
                  <td className="py-2 px-3 text-right text-gray-500">{c.risposte}</td>
                  <td className="py-2 pl-3 text-right font-semibold text-gray-900">{c.media.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
