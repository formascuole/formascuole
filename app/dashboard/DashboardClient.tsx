'use client'
import { useState, useMemo } from 'react'
import Link from 'next/link'
import { ProgettoConStats } from '@/lib/types'
import { StatCard } from '@/components/ui/StatCard'
import { DualProgressBar } from '@/components/ui/DualProgressBar'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { oreTutoraggioEffettive } from '@/lib/progetti-completati'

const BADGE_PALETTE = [
  { bg: '#dbeafe', text: '#1e40af' },
  { bg: '#dcfce7', text: '#166534' },
  { bg: '#fef3c7', text: '#92400e' },
  { bg: '#ede9fe', text: '#5b21b6' },
  { bg: '#fce7f3', text: '#9d174d' },
  { bg: '#cffafe', text: '#155e75' },
  { bg: '#ffedd5', text: '#9a3412' },
  { bg: '#f0fdf4', text: '#14532d' },
]
function badgeColor(nome: string) {
  let h = 0
  for (let i = 0; i < nome.length; i++) h = (h * 31 + nome.charCodeAt(i)) & 0x7fffffff
  return BADGE_PALETTE[h % BADGE_PALETTE.length]
}

export type DashCorso = {
  id: string
  project_id: string
  finanziamento_id: string | null
  formatore_id: string | null
  ore_totali: number
  ore_tutoraggio: number | null
  tutor_previsto: boolean
  calendario_inviato_at: string | null
  calendario_confermato: boolean | null
  stato_assegnazione: string | null
  accettazione_risposta_at: string | null
}

interface DashboardClientProps {
  progetti: ProgettoConStats[]
  corsi: DashCorso[]
  finanziamenti: { id: string; nome: string }[]
  oreCompletatePerCorso: Record<string, number>
  orePianificatePerCorso: Record<string, number>
  oreErogatePerProgetto: Record<string, number>
  thisMonthStart: string
  isSuperAdmin?: boolean
  formatoriSenzaPrivacy?: number
  sessioniNonFirmateCount?: number
  sessioniNonFirmateOre?: number
}

export function DashboardClient({
  progetti,
  corsi,
  finanziamenti,
  oreCompletatePerCorso,
  orePianificatePerCorso,
  oreErogatePerProgetto,
  thisMonthStart,
  isSuperAdmin = false,
  formatoriSenzaPrivacy = 0,
  sessioniNonFirmateCount = 0,
  sessioniNonFirmateOre = 0,
}: DashboardClientProps) {
  const [filterFinId, setFilterFinId] = useState('')
  const [privacyBannerDismissed, setPrivacyBannerDismissed] = useState(false)
  const [privacySollecito, setPrivacySollecito] = useState<'idle' | 'sending' | 'done' | 'error'>('idle')


  const finMap = useMemo(() => new Map(finanziamenti.map(f => [f.id, f.nome])), [finanziamenti])

  const filteredProjects = useMemo(() =>
    filterFinId ? progetti.filter(p => p.finanziamento_id === filterFinId) : progetti
  , [progetti, filterFinId])

  const filteredProjectIds = useMemo(() => new Set(filteredProjects.map(p => p.id)), [filteredProjects])

  const filteredCorsi = useMemo(() =>
    corsi.filter(c => filteredProjectIds.has(c.project_id))
  , [corsi, filteredProjectIds])

  const nProgetti = filteredProjects.length
  const nAttivi = filteredProjects.filter(p => p.status === 'active').length
  const nInAttesa = filteredProjects.filter(p => p.status === 'pending').length
  const nCompletati = filteredProjects.filter(p => p.status === 'completed').length
  const nCorsi = filteredCorsi.length
  const oreTotali = filteredProjects.reduce((s, p) => s + Number(p.ore_totali), 0)
  const orePianificate = filteredProjects.reduce((s, p) => s + Number(p.ore_pianificate), 0)
  const pctGlobale = oreTotali > 0 ? Math.round((orePianificate / oreTotali) * 100) : 0
  const oreTutoraggioTotali = filteredProjects.reduce((s, p) => s + Number(p.ore_tutoraggio_totali || 0), 0)
  const oreTutor_aggioPianificate = filteredProjects.reduce((s, p) => s + Number(p.ore_tutoraggio_pianificate || 0), 0)

  const oreErogate = filteredCorsi.reduce((s, c) => s + (oreCompletatePerCorso[c.id] ?? 0), 0)

  const corsiConTutor = filteredCorsi.filter(c => c.tutor_previsto)
  const oreTutorErogate = corsiConTutor.reduce((sum, c) => {
    const oreComp = oreCompletatePerCorso[c.id] ?? 0
    const oreTutor = oreTutoraggioEffettive(c.ore_tutoraggio, c.ore_totali)
    if (!oreTutor || !c.ore_totali || Number(c.ore_totali) === 0) return sum
    return sum + Math.round(oreTutor * (oreComp / Number(c.ore_totali)))
  }, 0)

  const corsiAssegnati = filteredCorsi.filter(c => c.formatore_id !== null)
  const nCorsiAssegnati = corsiAssegnati.length
  const oreTotaliAssegnate = corsiAssegnati.reduce((s, c) => s + c.ore_totali, 0)
  const oreFormazione = filteredCorsi.reduce((s, c) => s + Number(c.ore_totali), 0)
  const oreDaAssegnare = oreFormazione - oreTotaliAssegnate
  // Da erogare: per corso, senza andare in negativo se le ore erogate superano quelle previste
  const oreDaErogare = filteredCorsi.reduce(
    (s, c) => s + Math.max(0, Number(c.ore_totali) - (oreCompletatePerCorso[c.id] ?? 0)),
    0,
  )
  const orePianificateAssegnate = corsiAssegnati.reduce((s, c) => s + (orePianificatePerCorso[c.id] ?? 0), 0)
  const oreErogateAssegnate = corsiAssegnati.reduce((s, c) => s + (oreCompletatePerCorso[c.id] ?? 0), 0)

  const corsiDaPianificare = filteredCorsi.filter(c => {
    const orePian = orePianificatePerCorso[c.id] ?? 0
    return c.formatore_id && orePian < c.ore_totali
  }).length

  const corsiDaInviare = filteredCorsi.filter(c => {
    const orePian = orePianificatePerCorso[c.id] ?? 0
    return orePian >= c.ore_totali && !c.calendario_inviato_at
  }).length

  const corsiInAttesaConferma = filteredCorsi.filter(c =>
    c.calendario_inviato_at && !c.calendario_confermato
  ).length

  const corsiCalendarioConfermati = filteredCorsi.filter(c => c.calendario_confermato).length

  const corsiInAttesa = filteredCorsi.filter(c => c.stato_assegnazione === 'in_attesa').length

  const [nCorsiDaAssegnare, nProgettiDaAssegnare] = useMemo(() => {
    const activeOrPendingIds = new Set(filteredProjects.filter(p => p.status === 'active' || p.status === 'pending').map(p => p.id))  // cancelled esclusi
    const daAssegnare = filteredCorsi.filter(c => c.formatore_id === null && activeOrPendingIds.has(c.project_id))
    return [daAssegnare.length, new Set(daAssegnare.map(c => c.project_id)).size]
  }, [filteredCorsi, filteredProjects])

  const corsiRifiutatiMese = filteredCorsi.filter(c =>
    c.stato_assegnazione === 'rifiutato' &&
    c.accettazione_risposta_at != null &&
    c.accettazione_risposta_at >= thisMonthStart
  ).length

  const oreErogatePerProgettoFiltered = useMemo(() => {
    const result: Record<string, number> = {}
    for (const c of filteredCorsi) {
      const ore = oreCompletatePerCorso[c.id] ?? 0
      if (ore > 0) result[c.project_id] = (result[c.project_id] ?? 0) + ore
    }
    return result
  }, [filteredCorsi, oreCompletatePerCorso])

  const selectCls = 'text-sm border border-gray-200 rounded-[7px] px-3 py-1.5 focus:outline-none focus:border-[#d64b55] bg-white'

  async function handleSollecitoPrivacy() {
    setPrivacySollecito('sending')
    try {
      const res = await fetch('/api/admin/sollecito-privacy', { method: 'POST' })
      setPrivacySollecito(res.ok ? 'done' : 'error')
    } catch {
      setPrivacySollecito('error')
    }
  }

  return (
    <div className="p-8 max-w-7xl mx-auto">
      {isSuperAdmin && formatoriSenzaPrivacy > 0 && !privacyBannerDismissed && (
        <div className="flex items-center justify-between gap-4 bg-amber-50 border border-amber-200 rounded-xl px-5 py-3 mb-6">
          <div className="flex items-center gap-2 text-sm text-amber-800">
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24">
              <path d="M12 9v4M12 17h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" stroke="currentColor" strokeWidth="1.5"/>
            </svg>
            <span>
              <strong>{formatoriSenzaPrivacy} {formatoriSenzaPrivacy === 1 ? 'utente non ha' : 'utenti non hanno'}</strong> ancora accettato la privacy policy.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {privacySollecito === 'done' && <span className="text-xs text-green-700">✓ Sollecito inviato</span>}
            {privacySollecito === 'error' && <span className="text-xs text-red-600">Errore nell&apos;invio</span>}
            {privacySollecito !== 'done' && (
              <button
                onClick={handleSollecitoPrivacy}
                disabled={privacySollecito === 'sending'}
                className="text-xs font-medium text-amber-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
              >
                {privacySollecito === 'sending' ? 'Invio…' : 'Invia sollecito →'}
              </button>
            )}
            <button
              onClick={() => setPrivacyBannerDismissed(true)}
              className="text-amber-500 hover:text-amber-700 p-0.5"
              aria-label="Chiudi"
            >
              <svg width="14" height="14" fill="none" viewBox="0 0 24 24">
                <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              </svg>
            </button>
          </div>
        </div>
      )}
      {sessioniNonFirmateCount > 0 && (
        <Link
          href="/dashboard/sessioni-non-firmate"
          className="flex items-center justify-between gap-4 bg-orange-50 border border-orange-200 rounded-xl px-5 py-3 mb-4 hover:bg-orange-100 transition-colors group"
        >
          <div className="flex items-center gap-3 text-sm text-orange-800">
            <svg width="18" height="18" fill="none" viewBox="0 0 24 24" className="shrink-0">
              <path d="M12 9v4M12 17h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" stroke="currentColor" strokeWidth="1.5"/>
            </svg>
            <span>
              <strong>{sessioniNonFirmateCount} session{sessioniNonFirmateCount === 1 ? 'e' : 'i'} passate ({sessioniNonFirmateOre}h)</strong> non ancora firmate dai formatori.
            </span>
          </div>
          <span className="text-xs font-medium text-orange-700 group-hover:text-orange-900 shrink-0 flex items-center gap-1">
            Visualizza dettaglio
            <svg width="14" height="14" fill="none" viewBox="0 0 24 24"><path d="M9 18l6-6-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </span>
        </Link>
      )}

      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
          <p className="text-sm text-gray-500 mt-1">Panoramica di tutti i progetti formativi</p>
        </div>
        {finanziamenti.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-500">Linea di finanziamento:</span>
            <select value={filterFinId} onChange={e => setFilterFinId(e.target.value)} className={selectCls}>
              <option value="">Tutti</option>
              {finanziamenti.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Riga 1: Riepilogo globale */}
      <div className="grid grid-cols-5 gap-4 mb-4">
        <StatCard
          label="Progetti totali"
          value={nProgetti}
          subtitle={
            <span className="flex flex-col gap-0.5 mt-0.5">
              <span><span className="text-green-500">●</span> Attivi: <strong>{nAttivi}</strong></span>
              <span><span className="text-yellow-400">●</span> In attesa: <strong>{nInAttesa}</strong></span>
              <span><span className="text-gray-400">●</span> Completati: <strong>{nCompletati}</strong></span>
            </span>
          }
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" stroke="currentColor" strokeWidth="1.5"/></svg>}
        />
        <StatCard
          label="Corsi totali"
          value={nCorsi}
          subtitle="in tutti i progetti"
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><path d="M12 3l9 4.5-9 4.5-9-4.5L12 3zM3 12l9 4.5 9-4.5M3 17l9 4.5 9-4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
        />
        <StatCard
          label="Ore formazione totali"
          value={`${oreFormazione}h`}
          subtitle={
            <div className="flex flex-col gap-0.5 mt-0.5">
              <span className="text-green-600">✅ Assegnate: {oreTotaliAssegnate}h</span>
              <span className="text-red-500">🔴 Da assegnare: {oreDaAssegnare}h</span>
              <span className="text-blue-600">🟢 Erogate: {oreErogate}h</span>
              <span className="text-amber-600">🟡 Da erogare: {oreDaErogare}h</span>
            </div>
          }
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5"/><path d="M12 7v5l3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>}
        />
        <StatCard
          label="Ore erogate"
          value={`${oreErogate}h`}
          subtitle="sessioni confermate"
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
        />
        <StatCard
          label="Completamento globale"
          value={`${pctGlobale}%`}
          subtitle="calendari pianificati"
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
        />
      </div>

      {/* Riga 2: Corsi assegnati + calendario */}
      <div className="grid grid-cols-5 gap-4 mb-4">
        <div className="bg-white rounded-xl p-5 flex flex-col gap-3" style={{ border: '0.5px solid #e5e5e5' }}>
          <div className="flex items-start justify-between">
            <span className="text-sm text-gray-500 font-medium">Corsi assegnati</span>
            <span className="text-gray-400">
              <svg width="20" height="20" fill="none" viewBox="0 0 24 24">
                <circle cx="9" cy="7" r="4" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M3 20a6 6 0 0112 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                <polyline points="17 11 19 13 23 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </span>
          </div>
          <div>
            <div className="text-3xl font-bold text-gray-900">{nCorsiAssegnati}</div>
            <div className="text-sm text-gray-400 mt-0.5">su {nCorsi} corsi totali</div>
          </div>
          {oreTotaliAssegnate > 0 ? (
            <>
              <DualProgressBar
                oreTotali={oreTotaliAssegnate}
                orePianificate={orePianificateAssegnate}
                oreErogate={oreErogateAssegnate}
              />
              <div className="text-xs text-gray-400">
                {orePianificateAssegnate}h pianificate su {oreTotaliAssegnate}h totali assegnate
              </div>
            </>
          ) : (
            <div className="text-xs text-gray-400">Nessun corso con ore assegnate</div>
          )}
        </div>
        <StatCard
          label="Da pianificare"
          value={corsiDaPianificare}
          subtitle="formatore assegnato, calendario incompleto"
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" stroke="currentColor" strokeWidth="1.5"/><path d="M3 9h18M8 2v4M16 2v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>}
        />
        <StatCard
          label="Da inviare"
          value={corsiDaInviare}
          subtitle="calendario completo, non inviato"
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
        />
        <StatCard
          label="In attesa conferma"
          value={corsiInAttesaConferma}
          subtitle="inviato, attesa risposta scuola"
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5"/><path d="M12 7v5l3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>}
        />
        <StatCard
          label="Confermati"
          value={corsiCalendarioConfermati}
          subtitle="calendario approvato dalla scuola"
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
        />
      </div>

      {/* Riga 3: Da assegnare + accettazione + rifiutati */}
      <div className={`grid grid-cols-3 gap-4 ${oreTutoraggioTotali > 0 ? 'mb-4' : 'mb-8'}`}>
        {nCorsiDaAssegnare > 0 ? (
          <Link href="/corsi/da-assegnare" className="block hover:opacity-90 transition-opacity">
            <StatCard
              label="Da assegnare"
              value={nCorsiDaAssegnare}
              subtitle={`${nProgettiDaAssegnare} progett${nProgettiDaAssegnare === 1 ? 'o coinvolto' : 'i coinvolti'} →`}
              icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><circle cx="9" cy="7" r="4" stroke="currentColor" strokeWidth="1.5"/><path d="M3 20a6 6 0 0112 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><path d="M16 11h6M19 8l3 3-3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
            />
          </Link>
        ) : (
          <StatCard
            label="Da assegnare"
            value={0}
            subtitle="tutti i corsi hanno un formatore"
            icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><circle cx="9" cy="7" r="4" stroke="currentColor" strokeWidth="1.5"/><path d="M3 20a6 6 0 0112 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><path d="M16 11h6M19 8l3 3-3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
          />
        )}
        {corsiInAttesa > 0 ? (
          <Link href="/progetti?in_attesa=1" className="block hover:opacity-90 transition-opacity">
            <StatCard
              label="In attesa di accettazione"
              value={corsiInAttesa}
              subtitle="clicca per vedere i progetti →"
              icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><path d="M12 9v4M12 17h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" stroke="currentColor" strokeWidth="1.5"/></svg>}
            />
          </Link>
        ) : (
          <StatCard
            label="In attesa di accettazione"
            value={0}
            subtitle="nessuna risposta in sospeso"
            icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><path d="M12 9v4M12 17h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" stroke="currentColor" strokeWidth="1.5"/></svg>}
          />
        )}
        <StatCard
          label="Rifiutati questo mese"
          value={corsiRifiutatiMese}
          subtitle={corsiRifiutatiMese > 0 ? 'da riassegnare' : 'nessun rifiuto'}
          icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>}
        />
      </div>

      {/* Riga 4: Tutoraggio (solo se presente) */}
      {oreTutoraggioTotali > 0 && (
        <div className="grid grid-cols-3 gap-4 mb-8">
          <StatCard
            label="Ore tutoraggio totali"
            value={`${oreTutoraggioTotali}h`}
            subtitle="corsi con tutor previsto"
            icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><circle cx="9" cy="7" r="4" stroke="currentColor" strokeWidth="1.5"/><path d="M3 20a6 6 0 0112 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><path d="M19 13v6M16 16h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>}
          />
          <StatCard
            label="Ore tutoraggio pianificate"
            value={`${oreTutor_aggioPianificate}h`}
            subtitle="proporzionale al completamento"
            icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" stroke="currentColor" strokeWidth="1.5"/><path d="M3 9h18M8 2v4M16 2v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>}
          />
          <StatCard
            label="Ore tutor erogate"
            value={`${oreTutorErogate}h`}
            subtitle="proporzionale alle sessioni completate"
            icon={<svg width="20" height="20" fill="none" viewBox="0 0 24 24"><circle cx="9" cy="7" r="4" stroke="currentColor" strokeWidth="1.5"/><path d="M3 20a6 6 0 0112 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><polyline points="16 13 18 15 22 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
          />
        </div>
      )}

      {/* Stato calendari + export */}
      <div className="bg-white rounded-xl mb-8" style={{ border: '0.5px solid #e5e5e5' }}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h2 className="font-semibold text-gray-900">Stato calendari</h2>
          <a
            href="/api/export/calendari"
            download
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-[7px] text-white transition-colors"
            style={{ backgroundColor: '#16a34a' }}
          >
            <svg width="13" height="13" fill="none" viewBox="0 0 24 24">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            Esporta Excel (tutti)
          </a>
        </div>
        <div className="grid grid-cols-4 divide-x divide-gray-100">
          <div className="px-6 py-4 text-center">
            <div className="text-2xl font-bold text-gray-900">{corsiDaInviare}</div>
            <div className="text-xs text-gray-500 mt-0.5">Pianificati non inviati</div>
          </div>
          <div className="px-6 py-4 text-center">
            <div className="text-2xl font-bold text-amber-600">{corsiInAttesaConferma}</div>
            <div className="text-xs text-gray-500 mt-0.5">Inviati in attesa conferma</div>
          </div>
          <div className="px-6 py-4 text-center">
            <div className="text-2xl font-bold text-green-600">{corsiCalendarioConfermati}</div>
            <div className="text-xs text-gray-500 mt-0.5">Confermati</div>
          </div>
          <div className="px-6 py-4 text-center">
            <div className="text-2xl font-bold text-gray-400">{corsiDaPianificare}</div>
            <div className="text-xs text-gray-500 mt-0.5">Da pianificare</div>
          </div>
        </div>
      </div>

      {/* Tabella progetti */}
      <div className="bg-white rounded-xl" style={{ border: '0.5px solid #e5e5e5' }}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h2 className="font-semibold text-gray-900">
            {filterFinId ? `Progetti — ${finanziamenti.find(f => f.id === filterFinId)?.nome}` : 'Tutti i progetti'}
          </h2>
          <Link href="/progetti" className="text-sm font-medium hover:underline" style={{ color: '#d64b55' }}>
            Vedi tutti →
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-100">
                <th className="text-left text-xs font-medium text-gray-400 px-6 py-3">SCUOLA</th>
                <th className="text-left text-xs font-medium text-gray-400 px-6 py-3">ANNO</th>
                <th className="text-center text-xs font-medium text-gray-400 px-6 py-3">CORSI</th>
                <th className="text-left text-xs font-medium text-gray-400 px-6 py-3 min-w-[180px]">PIANIFICAZIONE</th>
                <th className="text-left text-xs font-medium text-gray-400 px-6 py-3">CALENDARI</th>
                <th className="text-left text-xs font-medium text-gray-400 px-6 py-3">STATO</th>
                <th className="px-6 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filteredProjects.slice(0, 8).map((p) => {
                const corsiProgetto = filteredCorsi.filter(c => c.project_id === p.id)
                const calConfermati = corsiProgetto.filter(c => c.calendario_confermato).length
                const calAttesa = corsiProgetto.filter(c => c.calendario_inviato_at && !c.calendario_confermato).length
                const calPianNonInviati = corsiProgetto.filter(c => {
                  const orePian = orePianificatePerCorso[c.id] ?? 0
                  return orePian >= c.ore_totali && !c.calendario_inviato_at
                }).length
                return (
                <tr key={p.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-sm text-gray-900">{p.school_name}</span>
                      {(p as ProgettoConStats & { is_subappalto?: boolean | null }).is_subappalto && (
                        <span className="inline-block text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-orange-100 text-orange-700">Sub</span>
                      )}
                    </div>
                    <div className="text-xs text-gray-400">{p.address}</div>
                    {p.finanziamento_id && finMap.has(p.finanziamento_id) && (() => {
                      const nome = finMap.get(p.finanziamento_id!)!
                      const c = badgeColor(nome)
                      return (
                        <span className="inline-block text-xs font-medium px-2 py-0.5 rounded-md mt-1"
                          style={{ backgroundColor: c.bg, color: c.text }}>
                          {nome}
                        </span>
                      )
                    })()}
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">{p.anno_scolastico}</td>
                  <td className="px-6 py-4 text-center text-sm font-medium text-gray-700">{p.n_corsi}</td>
                  <td className="px-6 py-4">
                    <DualProgressBar
                      oreTotali={Number(p.ore_totali)}
                      orePianificate={Number(p.ore_pianificate)}
                      oreErogate={oreErogatePerProgettoFiltered[p.id] ?? 0}
                    />
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-col gap-1">
                      {calConfermati > 0 && <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-md bg-green-100 text-green-700">✓ {calConfermati} confermati</span>}
                      {calAttesa > 0 && <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-md bg-amber-100 text-amber-700">⏳ {calAttesa} in attesa</span>}
                      {calPianNonInviati > 0 && <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-md bg-blue-100 text-blue-700">📤 {calPianNonInviati} da inviare</span>}
                      {calConfermati === 0 && calAttesa === 0 && calPianNonInviati === 0 && <span className="text-xs text-gray-400">—</span>}
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <StatusBadge variant={p.status} size="sm" />
                  </td>
                  <td className="px-6 py-4">
                    <Link href={`/progetti/${p.id}`} className="text-xs text-gray-400 hover:text-gray-700 transition-colors">
                      Dettagli →
                    </Link>
                  </td>
                </tr>
                )
              })}
              {filteredProjects.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-sm text-gray-400">
                    Nessun progetto trovato.{' '}
                    <Link href="/progetti" className="underline" style={{ color: '#d64b55' }}>
                      Crea il primo progetto
                    </Link>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
