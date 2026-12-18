'use client'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { StatisticheNav } from '@/components/ui/StatisticheNav'
import type { RankingRiga, IndicatoreKey } from '@/lib/ranking-formatori'

interface Props {
  righe: RankingRiga[]
  da: string
  a: string
  pesi: Record<IndicatoreKey, number>
  soglie: Record<string, number>
}

const COLONNE: { key: IndicatoreKey; label: string }[] = [
  { key: 'valutazione', label: 'Valutazione' },
  { key: 'ore', label: 'Ore erogate' },
  { key: 'accettazione', label: 'Accettazione' },
  { key: 'calendario', label: 'Calendario' },
  { key: 'conferma_ore', label: 'Conferma ore' },
  { key: 'questionari', label: 'Questionari' },
  { key: 'solleciti', label: 'Solleciti' },
  { key: 'stabilita', label: 'Stabilità' },
]

function tono(p: number | null): string {
  if (p === null) return 'bg-gray-50 text-gray-400'
  if (p >= 80) return 'bg-green-100 text-green-800'
  if (p >= 60) return 'bg-yellow-100 text-yellow-800'
  if (p >= 40) return 'bg-orange-100 text-orange-700'
  return 'bg-red-100 text-red-700'
}

function valoreGrezzo(r: RankingRiga, k: IndicatoreKey): { main: string; sub: string } {
  switch (k) {
    case 'valutazione':
      return r.media_valutazione !== null
        ? { main: r.media_valutazione.toFixed(2), sub: `${r.risposte} risp.` }
        : { main: '—', sub: '' }
    case 'ore': return { main: `${r.ore_erogate}h`, sub: '' }
    case 'accettazione':
      return r.accettazione_ore !== null ? { main: `${r.accettazione_ore}h`, sub: `${r.n_accettazioni} corsi` } : { main: '—', sub: '' }
    case 'calendario':
      return r.calendario_giorni !== null ? { main: `${r.calendario_giorni} gg`, sub: `${r.n_calendari} corsi` } : { main: '—', sub: '' }
    case 'conferma_ore':
      return r.conferma_pct !== null ? { main: `${r.conferma_pct}%`, sub: `${r.n_sessioni_confermate} sess.` } : { main: '—', sub: '' }
    case 'questionari':
      return r.questionari_pct !== null ? { main: `${r.questionari_pct}%`, sub: `${r.n_corsi_questionario} corsi` } : { main: '—', sub: '' }
    case 'solleciti':
      return r.corsi_sollecitati_pct !== null ? { main: `${r.corsi_sollecitati_pct}%`, sub: `su ${r.n_corsi} corsi` } : { main: '—', sub: '' }
    case 'stabilita':
      return r.modifiche_tasso !== null ? { main: `${r.modifiche_tasso}%`, sub: `${r.n_modifiche} modifiche` } : { main: '—', sub: '' }
  }
}

export function RankingClient({ righe, da, a, pesi, soglie }: Props) {
  const router = useRouter()
  const [daF, setDaF] = useState(da)
  const [aF, setAF] = useState(a)
  const [ordine, setOrdine] = useState<'punteggio' | IndicatoreKey | 'nome'>('punteggio')
  const [soloClassificati, setSoloClassificati] = useState(true)

  const applica = () => {
    const qs = new URLSearchParams()
    if (daF) qs.set('da', daF)
    if (aF) qs.set('a', aF)
    router.push(`/statistiche/ranking${qs.toString() ? `?${qs}` : ''}`)
  }

  const visibili = useMemo(() => {
    const base = soloClassificati ? righe.filter(r => r.posizione !== null) : righe
    const v = (r: RankingRiga): number | null => {
      if (ordine === 'punteggio') return r.punteggio
      if (ordine === 'nome') return null
      return r.punteggi[ordine as IndicatoreKey]
    }
    return [...base].sort((x, y) => {
      if (ordine === 'nome') return x.nome.localeCompare(y.nome)
      return (v(y) ?? -1) - (v(x) ?? -1)
    })
  }, [righe, ordine, soloClassificati])

  const esporta = async () => {
    const XLSX = await import('xlsx')
    const wb = XLSX.utils.book_new()
    const ws = XLSX.utils.aoa_to_sheet([
      ['Pos.', 'Formatore', 'Punteggio', 'Copertura %',
        'Media valutazione', 'N. risposte', 'Ore erogate', 'Accettazione (ore, mediana)', 'Calendario (giorni, mediana)',
        'Conferma ore entro soglia %', 'Questionari puntuali %', 'Corsi sollecitati %', 'Modifiche per impegno formatore %',
        ...COLONNE.map(c => `Punti ${c.label}`)],
      ...visibili.map(r => [
        r.posizione ?? '', r.nome, r.punteggio ?? '', r.copertura,
        r.media_valutazione ?? '', r.risposte, r.ore_erogate, r.accettazione_ore ?? '', r.calendario_giorni ?? '',
        r.conferma_pct ?? '', r.questionari_pct ?? '', r.corsi_sollecitati_pct ?? '', r.modifiche_tasso ?? '',
        ...COLONNE.map(c => (r.punteggi[c.key] !== null ? Math.round(r.punteggi[c.key]!) : '')),
      ]),
    ])
    XLSX.utils.book_append_sheet(wb, ws, 'Ranking formatori')
    XLSX.writeFile(wb, `ranking-formatori-${new Date().toISOString().split('T')[0]}.xlsx`)
  }

  return (
    <div className="max-w-[1400px] mx-auto px-4 py-6">
      <div className="mb-4">
        <h1 className="text-2xl font-bold text-gray-900">Statistiche</h1>
        <p className="text-sm text-gray-500 mt-1">Ranking formatori: qualità, volume e puntualità</p>
      </div>
      <StatisticheNav />

      {/* Filtri */}
      <div className="flex flex-wrap items-end gap-3 mb-4 print:hidden">
        <label className="text-xs text-gray-500">Dal
          <input type="date" value={daF} onChange={e => setDaF(e.target.value)}
            className="block mt-1 text-sm border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-gray-800" />
        </label>
        <label className="text-xs text-gray-500">Al
          <input type="date" value={aF} onChange={e => setAF(e.target.value)}
            className="block mt-1 text-sm border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-gray-800" />
        </label>
        <button onClick={applica}
          className="text-sm font-medium px-4 py-2 rounded-[7px] bg-[#d64b55] text-white hover:bg-[#b03840] transition-colors">
          Applica
        </button>
        {(da || a) && (
          <button onClick={() => router.push('/statistiche/ranking')}
            className="text-sm text-gray-500 hover:text-gray-800 underline">Azzera periodo</button>
        )}
        <label className="flex items-center gap-2 text-sm text-gray-600 ml-2">
          <input type="checkbox" checked={soloClassificati} onChange={e => setSoloClassificati(e.target.checked)} />
          Solo formatori con attività nel periodo
        </label>
        <button onClick={esporta}
          className="ml-auto text-sm font-medium px-4 py-2 rounded-[7px] border border-gray-200 hover:bg-gray-50 text-gray-600 transition-colors">
          Esporta Excel
        </button>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50 text-gray-500 text-xs uppercase tracking-wide">
              <th className="px-3 py-3 text-left font-medium w-10">#</th>
              <th className="px-3 py-3 text-left font-medium cursor-pointer select-none" onClick={() => setOrdine('nome')}>Formatore</th>
              <th className="px-3 py-3 text-center font-medium cursor-pointer select-none" onClick={() => setOrdine('punteggio')}>
                Punteggio {ordine === 'punteggio' && '↓'}
              </th>
              {COLONNE.map(c => (
                <th key={c.key} className="px-3 py-3 text-center font-medium cursor-pointer select-none" onClick={() => setOrdine(c.key)}>
                  {c.label} {ordine === c.key && '↓'}
                  <div className="normal-case text-[10px] text-gray-400 font-normal">{pesi[c.key] > 0 ? `peso ${pesi[c.key]}%` : 'solo informativo'}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {visibili.map(r => (
              <tr key={r.formatore_id} className="hover:bg-gray-50 transition">
                <td className="px-3 py-3 text-gray-400 font-mono">{r.posizione ?? '—'}</td>
                <td className="px-3 py-3 font-medium text-gray-900 whitespace-nowrap">{r.nome}</td>
                <td className="px-3 py-3 text-center">
                  {r.punteggio !== null ? (
                    <>
                      <span className={`inline-block min-w-[3rem] rounded-md px-2 py-1 font-bold ${tono(r.punteggio)}`}>{r.punteggio.toFixed(1)}</span>
                      {r.copertura < 60 && (
                        <div className="text-[10px] text-orange-600 mt-0.5" title="Il punteggio si basa su meno del 60% dei pesi: pochi dati disponibili">
                          dati parziali ({r.copertura}%)
                        </div>
                      )}
                    </>
                  ) : <span className="text-gray-300">—</span>}
                </td>
                {COLONNE.map(c => {
                  const g = valoreGrezzo(r, c.key)
                  const p = r.punteggi[c.key]
                  return (
                    <td key={c.key} className="px-3 py-3 text-center">
                      <span className={`inline-block rounded-md px-2 py-0.5 font-medium ${tono(p)}`}
                        title={p !== null ? `${Math.round(p)} punti su 100` : 'Dati non disponibili'}>
                        {g.main}
                      </span>
                      {g.sub && <div className="text-[10px] text-gray-400 mt-0.5">{g.sub}</div>}
                    </td>
                  )
                })}
              </tr>
            ))}
            {visibili.length === 0 && (
              <tr><td colSpan={3 + COLONNE.length} className="px-4 py-10 text-center text-gray-500">Nessun formatore con dati nel periodo.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Come si calcola */}
      <div className="mt-6 bg-white rounded-xl border border-gray-200 p-5 text-sm text-gray-600 leading-relaxed">
        <h2 className="text-base font-semibold text-gray-900 mb-2">Come si calcola</h2>
        <p className="mb-2">
          Ogni indicatore dà da 0 a 100 punti; il punteggio finale è la media pesata degli indicatori disponibili
          (i pesi vengono riproporzionati se mancano dati). Colori: verde ≥ 80, giallo ≥ 60, arancione ≥ 40, rosso sotto 40.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li><b>Valutazione ({pesi.valutazione}%)</b>: media dei tre punteggi del questionario, pesata sulle risposte. Da {soglie.valutazione_min} a {soglie.valutazione_max} corrisponde a 0–100 punti. Con pochi questionari la media viene avvicinata a quella della piattaforma.</li>
          <li><b>Ore erogate ({pesi.ore}%)</b>: ore di sessioni confermate nel periodo, in proporzione al formatore con più ore. Misura il volume, non la qualità.</li>
          <li><b>Accettazione ({pesi.accettazione}%)</b>: ore mediane tra richiesta e risposta. Fino a {soglie.accettazione_ore_ok} h = 100 punti, {soglie.accettazione_ore_ko} h = 0 (oltre, il sistema revoca l&apos;assegnazione).</li>
          <li><b>Calendario ({pesi.calendario > 0 ? `${pesi.calendario}%` : 'solo informativo, non incide sul punteggio'})</b>: giorni mediani tra accettazione e calendario completo (ore pianificate pari a quelle del corso), sia che le sessioni le abbia inserite il formatore sia l&apos;amministrazione. Fino a {soglie.calendario_giorni_ok} giorni = 100 punti, {soglie.calendario_giorni_ko} o più = 0.</li>
          <li><b>Conferma ore ({pesi.conferma_ore}%)</b>: % di sessioni confermate entro {soglie.conferma_giorni} giorni dalla fine.</li>
          <li><b>Questionari ({pesi.questionari}%)</b>: % di corsi con questionario generato entro {soglie.questionario_giorni} giorni dall&apos;ultima sessione (solo corsi già scaduti). Conta l&apos;ultima generazione registrata.</li>
          <li><b>Solleciti ({pesi.solleciti}%)</b>: % di corsi per cui è partito almeno un sollecito di ritardo (accettazione o questionario); più bassa = meglio. I solleciti sul calendario non contano, perché spesso dipendono dall&apos;OK della scuola.</li>
          <li><b>Stabilità ({pesi.stabilita}%)</b>: modifiche o eliminazioni di sessioni motivate da &laquo;impegno del formatore&raquo; sul totale delle sessioni; a {Math.round(soglie.stabilita_tasso_ko * 100)}% o più = 0 punti.</li>
        </ul>
        <p className="mt-3 text-xs text-gray-400">
          Limiti: le assegnazioni revocate per mancata risposta non restano associate al formatore e non sono conteggiate.
          Le sessioni confermate dall&apos;amministrazione al posto del formatore contano come confermate. Pesi e soglie si modificano in <code>lib/ranking-formatori.ts</code>.
        </p>
      </div>
    </div>
  )
}
