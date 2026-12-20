'use client'
import { Fragment, useMemo, useState } from 'react'
import { REGIME_BADGE, REGIME_LABELS, fmtCur, type RegimeFiscale } from '@/lib/economia-utils'
import {
  COSTO_VUOTO,
  sommaCosti,
  type CostoRiga,
  type ProgettoCompletatoRow,
} from '@/lib/progetti-completati'

interface Props {
  progetti: ProgettoCompletatoRow[]
  finanziamenti: { id: string; nome: string }[]
  partners: { id: string; nome: string }[]
}

const selectCls = 'text-sm border border-gray-200 rounded-[7px] px-3 py-1.5 focus:outline-none focus:border-[#d64b55] bg-white'
const cardStyle = { border: '0.5px solid #e5e5e5' }
const REGIMI: RegimeFiscale[] = ['forfettario', 'ordinario', 'notula']

function pct(n: number | null) {
  return n == null ? '—' : `${n.toFixed(1).replace('.', ',')}%`
}

function ore(n: number) {
  return `${Number.isInteger(n) ? n : n.toFixed(1)}h`
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'neg' | 'pos' }) {
  return (
    <div className="bg-white rounded-xl px-4 py-3" style={cardStyle}>
      <div className="text-xs text-gray-400">{label}</div>
      <div className={`font-mono font-semibold text-lg mt-0.5 ${tone === 'neg' ? 'text-red-600' : tone === 'pos' ? 'text-green-700' : 'text-gray-900'}`}>{value}</div>
      {sub && <div className="text-xs text-gray-400 mt-0.5">{sub}</div>}
    </div>
  )
}

async function esporta(rows: ProgettoCompletatoRow[], suffix: string) {
  const XLSX = await import('xlsx')
  const headersP = [
    'Scuola', 'Finanziamento', 'Partner', 'Subappalto', 'Anno', 'Corsi', 'Corsi totali', 'Ore formazione', 'Ore tutor',
    'Fatturato corsi (esente IVA)', 'Fatturato partner subappalto (imponibile)', 'IVA subappalto (informativa)',
    'Quota progetto (imponibile)', 'IVA quota in split payment (informativa)', 'Ricavi',
    'Costo formatori - imponibile', 'Costo formatori - IVA', 'Costo formatori - INPS', 'Costo formatori - totale',
    'Costo tutor - imponibile', 'Costo tutor - IVA', 'Costo tutor - INPS', 'Costo tutor - totale',
    'Ritenute versate (incluse nell\'imponibile)',
    'Fee partner (IVA inclusa)', 'Margine', 'Margine %', 'Corsi con dati mancanti',
  ]
  const dataP = rows.map(p => [
    p.school_name, p.finanziamento_nome ?? '', p.partner_nome ?? '', p.is_subappalto ? 'Sì' : 'No', p.anno ?? '',
    p.n_corsi, p.n_corsi_totali, p.ore_formazione, p.ore_tutor,
    p.fatturato_corsi, p.imponibile_subappalto, p.iva_subappalto,
    p.quota_progetto, p.iva_quota_split, p.ricavi,
    p.costo_formatori.imponibile, p.costo_formatori.iva, p.costo_formatori.inps, p.costo_formatori.totale,
    p.costo_tutor.imponibile, p.costo_tutor.iva, p.costo_tutor.inps, p.costo_tutor.totale,
    p.costo_formatori.ritenuta + p.costo_tutor.ritenuta,
    p.fee_partner, p.margine, p.margine_pct != null ? Number(p.margine_pct.toFixed(1)) : '', p.corsi_con_avvisi,
  ])
  const headersC = [
    'Scuola', 'Corso', 'Tipo', 'Formatore', 'Regime formatore', 'Ore', 'Tariffa formatore',
    'Formatore - imponibile', 'Formatore - IVA', 'Formatore - INPS', 'Formatore - totale', 'Formatore - ritenuta (inclusa)',
    'Tutor', 'Regime tutor', 'Ore tutor', 'Tariffa tutor',
    'Tutor - imponibile', 'Tutor - IVA', 'Tutor - INPS', 'Tutor - totale', 'Tutor - ritenuta (inclusa)',
    'Fatturato scuola', 'Fatturato partner (subappalto)', 'Completamento dichiarato dal formatore', 'Dati mancanti',
  ]
  const dataC = rows.flatMap(p => p.corsi.map(c => [
    p.school_name, c.title, c.tipo, c.formatore_nome, REGIME_LABELS[c.regime], c.ore, c.tariffa ?? '',
    c.costo_formatore.imponibile, c.costo_formatore.iva, c.costo_formatore.inps, c.costo_formatore.totale, c.costo_formatore.ritenuta,
    c.tutor_nome ?? '', c.regime_tutor ? REGIME_LABELS[c.regime_tutor] : '', c.ore_tutor, c.tariffa_tutor ?? '',
    c.costo_tutor.imponibile, c.costo_tutor.iva, c.costo_tutor.inps, c.costo_tutor.totale, c.costo_tutor.ritenuta,
    c.fatturato_scuola, c.imponibile_subappalto, c.non_dichiarato ? 'No' : 'Sì', c.dati_mancanti.join(', '),
  ]))
  const wb = XLSX.utils.book_new()
  const wsP = XLSX.utils.aoa_to_sheet([headersP, ...dataP])
  wsP['!cols'] = headersP.map(h => ({ wch: Math.min(Math.max(h.length, 12) + 2, 36) }))
  XLSX.utils.book_append_sheet(wb, wsP, 'Progetti')
  const wsC = XLSX.utils.aoa_to_sheet([headersC, ...dataC])
  wsC['!cols'] = headersC.map(h => ({ wch: Math.min(Math.max(h.length, 12) + 2, 36) }))
  XLSX.utils.book_append_sheet(wb, wsC, 'Corsi')
  const today = new Date().toISOString().split('T')[0]
  XLSX.writeFile(wb, `Progetti_completati${suffix ? '_' + suffix : ''}_${today}.xlsx`)
}

export function ProgettiCompletatiClient({ progetti, finanziamenti, partners }: Props) {
  const [filterFin, setFilterFin] = useState('')
  const [filterPartner, setFilterPartner] = useState('')
  const [filterAnno, setFilterAnno] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())

  const anni = useMemo(
    () => [...new Set(progetti.map(p => p.anno).filter((a): a is string => !!a))].sort().reverse(),
    [progetti],
  )

  const filtered = useMemo(() => progetti.filter(p => {
    if (filterFin && p.finanziamento_id !== filterFin) return false
    if (filterPartner === '__none__' ? !!p.partner_id : (filterPartner && p.partner_id !== filterPartner)) return false
    if (filterAnno && p.anno !== filterAnno) return false
    return true
  }), [progetti, filterFin, filterPartner, filterAnno])

  const hasFilters = !!(filterFin || filterPartner || filterAnno)

  const tot = useMemo(() => {
    const t = {
      n_corsi: 0, ore_formazione: 0, ore_tutor: 0,
      fatturato_corsi: 0, imponibile_subappalto: 0, quota_progetto: 0, iva_quota_split: 0, ricavi: 0,
      costo_formatori: COSTO_VUOTO as CostoRiga, costo_tutor: COSTO_VUOTO as CostoRiga,
      fee_partner: 0, margine: 0, avvisi: 0,
    }
    // Costo per regime (formatori + tutor insieme)
    const perRegime: Record<RegimeFiscale, { ore: number; costo: number; ritenuta: number }> = {
      forfettario: { ore: 0, costo: 0, ritenuta: 0 },
      ordinario: { ore: 0, costo: 0, ritenuta: 0 },
      notula: { ore: 0, costo: 0, ritenuta: 0 },
    }
    for (const p of filtered) {
      t.n_corsi += p.n_corsi
      t.ore_formazione += p.ore_formazione
      t.ore_tutor += p.ore_tutor
      t.fatturato_corsi += p.fatturato_corsi
      t.imponibile_subappalto += p.imponibile_subappalto
      t.quota_progetto += p.quota_progetto
      t.iva_quota_split += p.iva_quota_split
      t.ricavi += p.ricavi
      t.costo_formatori = sommaCosti(t.costo_formatori, p.costo_formatori)
      t.costo_tutor = sommaCosti(t.costo_tutor, p.costo_tutor)
      t.fee_partner += p.fee_partner
      t.margine += p.margine
      t.avvisi += p.corsi_con_avvisi
      for (const c of p.corsi) {
        const f = perRegime[c.regime]
        f.ore += c.ore
        f.costo += c.costo_formatore.totale
        f.ritenuta += c.costo_formatore.ritenuta
        if (c.regime_tutor) {
          const tr = perRegime[c.regime_tutor]
          tr.ore += c.ore_tutor
          tr.costo += c.costo_tutor.totale
          tr.ritenuta += c.costo_tutor.ritenuta
        }
      }
    }
    return { ...t, perRegime, costoTotale: t.costo_formatori.totale + t.costo_tutor.totale }
  }, [filtered])

  const toggle = (id: string) => setOpen(prev => {
    const next = new Set(prev)
    next.has(id) ? next.delete(id) : next.add(id)
    return next
  })

  function suffix() {
    const parts: string[] = []
    if (filterFin) parts.push((finanziamenti.find(f => f.id === filterFin)?.nome ?? '').replace(/\s+/g, '-').slice(0, 16))
    if (filterPartner && filterPartner !== '__none__') parts.push((partners.find(p => p.id === filterPartner)?.nome ?? '').replace(/\s+/g, '-').slice(0, 16))
    if (filterAnno) parts.push(filterAnno)
    return parts.filter(Boolean).join('_')
  }

  const margineTot = tot.margine
  const margineTotPct = tot.ricavi > 0 ? (margineTot / tot.ricavi) * 100 : null

  return (
    <div className="max-w-[1500px]">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Progetti completati</h1>
          <p className="text-sm text-gray-500 mt-1">
            {filtered.length} progett{filtered.length === 1 ? 'o' : 'i'}
            {hasFilters && <span className="ml-1 text-[#d64b55]">(filtrati)</span>}
            <span className="ml-2 text-gray-400">· solo progetti con stato «Completato»; contano i corsi dichiarati completati o con ore al 100%</span>
          </p>
        </div>
        <button
          onClick={() => esporta(filtered, suffix())}
          disabled={filtered.length === 0}
          className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-[7px] border border-gray-200 hover:bg-gray-50 text-gray-600 transition-colors disabled:opacity-40"
        >
          <svg width="15" height="15" fill="none" viewBox="0 0 24 24">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Esporta Excel
        </button>
      </div>

      {/* Filtri */}
      <div className="bg-white rounded-xl p-4 mb-4 flex flex-wrap gap-3 items-end" style={cardStyle}>
        <div>
          <div className="text-xs text-gray-400 mb-1">Finanziamento</div>
          <select value={filterFin} onChange={e => setFilterFin(e.target.value)} className={`${selectCls} max-w-[240px]`}>
            <option value="">Tutti</option>
            {finanziamenti.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </div>
        <div>
          <div className="text-xs text-gray-400 mb-1">Partner</div>
          <select value={filterPartner} onChange={e => setFilterPartner(e.target.value)} className={`${selectCls} max-w-[220px]`}>
            <option value="">Tutti</option>
            <option value="__none__">Senza partner</option>
            {partners.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </div>
        <div>
          <div className="text-xs text-gray-400 mb-1">Anno (ultima sessione)</div>
          <select value={filterAnno} onChange={e => setFilterAnno(e.target.value)} className={selectCls}>
            <option value="">Tutti</option>
            {anni.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        {hasFilters && (
          <button onClick={() => { setFilterFin(''); setFilterPartner(''); setFilterAnno('') }} className="text-xs text-gray-400 hover:text-gray-700 px-2 py-1.5">
            Azzera filtri
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-xl px-6 py-16 text-center text-sm text-gray-400" style={cardStyle}>
          {progetti.length === 0
            ? 'Nessun progetto ha lo stato «Completato». Imposta lo stato dalla pagina del progetto.'
            : 'Nessun progetto con i filtri selezionati.'}
        </div>
      ) : (
        <>
          {/* Riepilogo */}
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3 mb-3">
            <Stat label="Progetti" value={String(filtered.length)} sub={`${tot.n_corsi} corsi`} />
            <Stat label="Ore erogate" value={ore(tot.ore_formazione)} sub={`+ ${ore(tot.ore_tutor)} tutor`} />
            <Stat label="Fatturato corsi" value={fmtCur(tot.fatturato_corsi + tot.imponibile_subappalto)} sub="esente IVA" />
            <Stat label="Quota progetto" value={fmtCur(tot.quota_progetto)} sub={`IVA ${fmtCur(tot.iva_quota_split)} in split`} />
            <Stat label="Costo formatori" value={fmtCur(tot.costo_formatori.totale)} sub="imponibile + IVA + INPS" />
            <Stat label="Costo tutor" value={fmtCur(tot.costo_tutor.totale)} sub="imponibile + IVA + INPS" />
            <Stat label="Fee partner" value={fmtCur(tot.fee_partner)} sub="IVA inclusa" />
            <Stat label="Margine" value={fmtCur(margineTot)} sub={`${pct(margineTotPct)} dei ricavi`} tone={margineTot < 0 ? 'neg' : 'pos'} />
          </div>

          {/* Costo per regime */}
          <div className="bg-white rounded-xl px-4 py-3 mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm" style={cardStyle}>
            <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Costo per regime</span>
            {REGIMI.map(r => (
              <span key={r} className="flex items-center gap-2">
                <span className={`inline-flex items-center text-xs font-medium px-2 py-0.5 rounded-md ${REGIME_BADGE[r]}`}>{REGIME_LABELS[r]}</span>
                <span className="font-mono font-semibold text-gray-800">{fmtCur(tot.perRegime[r].costo)}</span>
                <span className="text-xs text-gray-400">{ore(tot.perRegime[r].ore)}{r === 'notula' && tot.perRegime[r].ritenuta > 0 ? ` · ritenute ${fmtCur(tot.perRegime[r].ritenuta)}` : ''}</span>
              </span>
            ))}
            <span className="text-xs text-gray-400 ml-auto">Il costo comprende ritenute, IVA di rivalsa e INPS versati dall&apos;ente.</span>
          </div>

          {tot.avvisi > 0 && (
            <div className="rounded-xl px-4 py-3 mb-4 text-sm bg-amber-50 text-amber-800" style={{ border: '0.5px solid #fcd34d' }}>
              {tot.avvisi} cors{tot.avvisi === 1 ? 'o ha' : 'i hanno'} dati mancanti (tariffe non impostate): costi o ricavi di quei corsi risultano incompleti. Apri il progetto per vedere quali.
            </div>
          )}

          {/* Tabella */}
          <div className="bg-white rounded-xl overflow-x-auto" style={cardStyle}>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className="w-8"></th>
                  <th className="text-left text-xs font-medium text-gray-400 px-3 py-3">SCUOLA</th>
                  <th className="text-left text-xs font-medium text-gray-400 px-3 py-3">FINANZIAMENTO / PARTNER</th>
                  <th className="text-center text-xs font-medium text-gray-400 px-3 py-3">CORSI</th>
                  <th className="text-center text-xs font-medium text-gray-400 px-3 py-3">ORE</th>
                  <th className="text-right text-xs font-medium text-gray-400 px-3 py-3">FATT. CORSI</th>
                  <th className="text-right text-xs font-medium text-gray-400 px-3 py-3">QUOTA PROG.</th>
                  <th className="text-right text-xs font-medium text-gray-400 px-3 py-3">COSTO FORMATORI</th>
                  <th className="text-right text-xs font-medium text-gray-400 px-3 py-3">COSTO TUTOR</th>
                  <th className="text-right text-xs font-medium text-gray-400 px-3 py-3">FEE PARTNER</th>
                  <th className="text-right text-xs font-medium text-gray-400 px-3 py-3">MARGINE</th>
                  <th className="text-right text-xs font-medium text-gray-400 px-3 py-3">%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtered.map(p => {
                  const isOpen = open.has(p.id)
                  return (
                    <Fragment key={p.id}>
                      <tr className="hover:bg-gray-50 cursor-pointer" onClick={() => toggle(p.id)}>
                        <td className="pl-3 text-gray-400">
                          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" className={`transition-transform ${isOpen ? 'rotate-90' : ''}`}>
                            <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </td>
                        <td className="px-3 py-3 font-medium text-gray-900 max-w-[220px]">
                          <div className="truncate">{p.school_name}</div>
                          {p.corsi_con_avvisi > 0 && <div className="text-xs text-amber-600">⚠ dati mancanti in {p.corsi_con_avvisi} cors{p.corsi_con_avvisi === 1 ? 'o' : 'i'}</div>}
                        </td>
                        <td className="px-3 py-3 text-xs text-gray-500 max-w-[200px]">
                          <div className="truncate">{p.finanziamento_nome ?? <span className="text-gray-300">—</span>}</div>
                          <div className="truncate">
                            {p.partner_nome ?? <span className="text-gray-300">nessun partner</span>}
                            {p.is_subappalto && <span className="ml-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-orange-100 text-orange-700">Subappalto</span>}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-center text-gray-700">
                          {p.n_corsi}
                          {p.n_corsi < p.n_corsi_totali && <span className="text-xs text-amber-600"> /{p.n_corsi_totali}</span>}
                        </td>
                        <td className="px-3 py-3 text-center text-gray-700 whitespace-nowrap">
                          {ore(p.ore_formazione)}{p.ore_tutor > 0 && <span className="text-xs text-gray-400"> +{ore(p.ore_tutor)}</span>}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-gray-800">
                          {fmtCur(p.fatturato_corsi + p.imponibile_subappalto)}
                          {p.is_subappalto && <div className="text-[10px] text-orange-600 font-sans">fatt. al partner</div>}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-gray-800">
                          {p.quota_progetto > 0 ? fmtCur(p.quota_progetto) : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-gray-800">{fmtCur(p.costo_formatori.totale)}</td>
                        <td className="px-3 py-3 text-right font-mono text-gray-800">
                          {p.costo_tutor.totale > 0 ? fmtCur(p.costo_tutor.totale) : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-gray-800">
                          {p.fee_partner > 0 ? fmtCur(p.fee_partner) : <span className="text-gray-300">—</span>}
                        </td>
                        <td className={`px-3 py-3 text-right font-mono font-semibold ${p.margine < 0 ? 'text-red-600' : 'text-green-700'}`}>{fmtCur(p.margine)}</td>
                        <td className="px-3 py-3 text-right text-xs text-gray-500">{pct(p.margine_pct)}</td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-gray-50/60">
                          <td></td>
                          <td colSpan={11} className="px-3 py-4">
                            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4 text-xs">
                              <div className="bg-white rounded-lg p-3" style={cardStyle}>
                                <div className="font-semibold text-gray-500 uppercase tracking-wide mb-2">Ricavi</div>
                                {p.is_subappalto ? (
                                  <>
                                    <Riga l="Corsi fatturati al partner (imponibile)" v={p.imponibile_subappalto} />
                                    <Riga l="IVA 22% sulla fattura al partner (non è ricavo)" v={p.iva_subappalto} muted />
                                  </>
                                ) : (
                                  <Riga l="Corsi alla scuola (esenti IVA)" v={p.fatturato_corsi} />
                                )}
                                <Riga l="Quota progetto (imponibile)" v={p.quota_progetto} />
                                <Riga l="IVA 22% quota, versata dalla scuola all'Erario" v={p.iva_quota_split} muted />
                                <Riga l="Totale ricavi" v={p.ricavi} bold />
                              </div>
                              <div className="bg-white rounded-lg p-3" style={cardStyle}>
                                <div className="font-semibold text-gray-500 uppercase tracking-wide mb-2">Costi</div>
                                <Riga l="Formatori: imponibile" v={p.costo_formatori.imponibile} />
                                <Riga l="Formatori: IVA di rivalsa" v={p.costo_formatori.iva} />
                                <Riga l="Formatori: INPS 4%" v={p.costo_formatori.inps} />
                                <Riga l="Tutor: imponibile" v={p.costo_tutor.imponibile} />
                                <Riga l="Tutor: IVA di rivalsa" v={p.costo_tutor.iva} />
                                <Riga l="Tutor: INPS 4%" v={p.costo_tutor.inps} />
                                <Riga l="Ritenute versate (già nell'imponibile)" v={p.costo_formatori.ritenuta + p.costo_tutor.ritenuta} muted />
                                <Riga l="Totale costo personale" v={p.costo_formatori.totale + p.costo_tutor.totale} bold />
                              </div>
                              <div className="bg-white rounded-lg p-3" style={cardStyle}>
                                <div className="font-semibold text-gray-500 uppercase tracking-wide mb-2">Partner e margine</div>
                                {p.is_subappalto ? (
                                  <div className="text-gray-500 mb-1">Subappalto: nessuna commissione, il partner paga le tariffe di subappalto.</div>
                                ) : p.partner_id ? (
                                  <>
                                    <Riga l="Base di calcolo (corsi + quota)" v={p.fatturato_corsi + p.quota_progetto} />
                                    <Riga l="Fee imponibile" v={p.fee_partner_imponibile} />
                                    <Riga l="Fee IVA 22%" v={p.fee_partner_iva} />
                                    <Riga l="Fee totale (IVA inclusa)" v={p.fee_partner} bold />
                                  </>
                                ) : (
                                  <div className="text-gray-500 mb-1">Nessun partner: nessuna commissione.</div>
                                )}
                                <Riga l="Margine" v={p.margine} bold tone={p.margine < 0 ? 'neg' : 'pos'} />
                              </div>
                            </div>

                            <table className="w-full text-xs bg-white rounded-lg overflow-hidden" style={cardStyle}>
                              <thead>
                                <tr className="border-b border-gray-100 text-gray-400">
                                  <th className="text-left font-medium px-3 py-2">CORSO</th>
                                  <th className="text-left font-medium px-3 py-2">FORMATORE</th>
                                  <th className="text-right font-medium px-3 py-2">ORE</th>
                                  <th className="text-right font-medium px-3 py-2">IMPONIBILE</th>
                                  <th className="text-right font-medium px-3 py-2">IVA</th>
                                  <th className="text-right font-medium px-3 py-2">INPS</th>
                                  <th className="text-right font-medium px-3 py-2">RITENUTA</th>
                                  <th className="text-right font-medium px-3 py-2">COSTO</th>
                                  <th className="text-right font-medium px-3 py-2">FATTURATO</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-50">
                                {p.corsi.map(c => (
                                  <Fragment key={c.corso_id}>
                                    <tr>
                                      <td className="px-3 py-2 text-gray-800 max-w-[260px]">
                                        <div className="truncate font-medium">{c.title}</div>
                                        {c.non_dichiarato && <div className="text-gray-400">ore al 100%, completamento non dichiarato dal formatore</div>}
                                        {c.dati_mancanti.length > 0 && <div className="text-amber-600">⚠ manca: {c.dati_mancanti.join(', ')}</div>}
                                      </td>
                                      <td className="px-3 py-2 text-gray-600">
                                        {c.formatore_nome}{' '}
                                        <span className={`inline-flex text-[10px] font-medium px-1.5 py-0.5 rounded ${REGIME_BADGE[c.regime]}`}>{REGIME_LABELS[c.regime]}</span>
                                      </td>
                                      <td className="px-3 py-2 text-right text-gray-700">{ore(c.ore)}</td>
                                      <td className="px-3 py-2 text-right font-mono">{fmtCur(c.costo_formatore.imponibile)}</td>
                                      <td className="px-3 py-2 text-right font-mono">{fmtCur(c.costo_formatore.iva)}</td>
                                      <td className="px-3 py-2 text-right font-mono">{fmtCur(c.costo_formatore.inps)}</td>
                                      <td className="px-3 py-2 text-right font-mono text-gray-400">{fmtCur(c.costo_formatore.ritenuta)}</td>
                                      <td className="px-3 py-2 text-right font-mono font-semibold">{fmtCur(c.costo_formatore.totale)}</td>
                                      <td className="px-3 py-2 text-right font-mono">{fmtCur(c.fatturato_scuola + c.imponibile_subappalto)}</td>
                                    </tr>
                                    {c.tutor_nome && (
                                      <tr className="bg-gray-50/50">
                                        <td className="px-3 py-1.5 pl-6 text-gray-400">Tutoraggio</td>
                                        <td className="px-3 py-1.5 text-gray-600">
                                          {c.tutor_nome}{' '}
                                          {c.regime_tutor && <span className={`inline-flex text-[10px] font-medium px-1.5 py-0.5 rounded ${REGIME_BADGE[c.regime_tutor]}`}>{REGIME_LABELS[c.regime_tutor]}</span>}
                                        </td>
                                        <td className="px-3 py-1.5 text-right text-gray-700">{ore(c.ore_tutor)}</td>
                                        <td className="px-3 py-1.5 text-right font-mono">{fmtCur(c.costo_tutor.imponibile)}</td>
                                        <td className="px-3 py-1.5 text-right font-mono">{fmtCur(c.costo_tutor.iva)}</td>
                                        <td className="px-3 py-1.5 text-right font-mono">{fmtCur(c.costo_tutor.inps)}</td>
                                        <td className="px-3 py-1.5 text-right font-mono text-gray-400">{fmtCur(c.costo_tutor.ritenuta)}</td>
                                        <td className="px-3 py-1.5 text-right font-mono font-semibold">{fmtCur(c.costo_tutor.totale)}</td>
                                        <td className="px-3 py-1.5"></td>
                                      </tr>
                                    )}
                                  </Fragment>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-gray-200 bg-gray-50">
                  <td></td>
                  <td colSpan={2} className="px-3 py-3 text-xs font-semibold text-gray-700 uppercase tracking-wide">Totale</td>
                  <td className="px-3 py-3 text-center font-semibold text-gray-900">{tot.n_corsi}</td>
                  <td className="px-3 py-3 text-center font-semibold text-gray-900 whitespace-nowrap">{ore(tot.ore_formazione)}</td>
                  <td className="px-3 py-3 text-right font-mono font-semibold">{fmtCur(tot.fatturato_corsi + tot.imponibile_subappalto)}</td>
                  <td className="px-3 py-3 text-right font-mono font-semibold">{fmtCur(tot.quota_progetto)}</td>
                  <td className="px-3 py-3 text-right font-mono font-semibold">{fmtCur(tot.costo_formatori.totale)}</td>
                  <td className="px-3 py-3 text-right font-mono font-semibold">{fmtCur(tot.costo_tutor.totale)}</td>
                  <td className="px-3 py-3 text-right font-mono font-semibold">{fmtCur(tot.fee_partner)}</td>
                  <td className={`px-3 py-3 text-right font-mono font-bold ${margineTot < 0 ? 'text-red-600' : 'text-green-700'}`}>{fmtCur(margineTot)}</td>
                  <td className="px-3 py-3 text-right text-xs font-semibold text-gray-600">{pct(margineTotPct)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function Riga({ l, v, bold, muted, tone }: { l: string; v: number; bold?: boolean; muted?: boolean; tone?: 'neg' | 'pos' }) {
  const color = tone === 'neg' ? 'text-red-600' : tone === 'pos' ? 'text-green-700' : muted ? 'text-gray-400' : 'text-gray-800'
  return (
    <div className={`flex justify-between gap-3 py-0.5 ${bold ? 'border-t border-gray-100 mt-1 pt-1.5 font-semibold' : ''}`}>
      <span className={muted ? 'text-gray-400' : 'text-gray-600'}>{l}</span>
      <span className={`font-mono whitespace-nowrap ${color}`}>{fmtCur(v)}</span>
    </div>
  )
}
