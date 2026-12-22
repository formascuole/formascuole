import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient, checkIsSuperAdmin } from '@/lib/supabase/admin'
import { AppLayout } from '@/components/layout/AppLayout'
import { getUnreadNotificheCount } from '@/lib/notifiche-utils'
import { fetchAll } from '@/lib/fetch-all'
import { calcFinancials, calcCommissionePartner, type RegimeFiscale } from '@/lib/economia-utils'
import {
  COSTO_VUOTO,
  costoRigaDa,
  oreTutoraggioEffettive,
  sommaCosti,
  type CorsoProgettoRow,
  type ProgettoCompletatoRow,
} from '@/lib/progetti-completati'
import { ProgettiCompletatiClient } from './ProgettiCompletatiClient'

export const dynamic = 'force-dynamic'

type ProfiloEcon = {
  id: string
  nome: string | null
  tariffa_oraria_formatore: number | null
  tariffa_oraria_tutor: number | null
  regime_fiscale: string | null
  rivalsa_iva: boolean | null
  ha_partita_iva: boolean | null
  inps_gestione_separata: boolean | null
}

type CorsoRaw = {
  id: string
  project_id: string
  title: string
  tipo: string
  formatore_id: string | null
  tutor_id: string | null
  ore_totali: number | null
  corso_completato: boolean | null
  corso_completato_at: string | null
  tariffa_oraria: number | null
  tariffa_oraria_tutor: number | null
  ore_tutoraggio: number | null
}

type SessioneRaw = { id: string; corso_id: string; ore: number; data: string | null }

export default async function ProgettiCompletatiPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).single()
  if (!profile || !['admin', 'super_admin'].includes(profile.role)) redirect('/formatore')

  const isSuperAdmin = await checkIsSuperAdmin(user.id)
  const notifiche = await getUnreadNotificheCount(supabase, user.id)

  const admin = createAdminClient()

  // Le tabelle grandi vanno lette a blocchi: PostgREST tronca in silenzio a 1000 righe.
  const [corsiRaw, sessioniRaw, { data: progettiRaw }, { data: profilesRaw }, { data: finanziamentiRaw }, { data: partnersRaw }] =
    await Promise.all([
      fetchAll<CorsoRaw>((from, to) =>
        admin.from('corsi')
          .select('id, project_id, title, tipo, ore_totali, formatore_id, tutor_id, corso_completato, corso_completato_at, tariffa_oraria, tariffa_oraria_tutor, ore_tutoraggio')
          .order('id')
          .range(from, to)
      ),
      fetchAll<SessioneRaw>((from, to) =>
        admin.from('sessioni')
          .select('id, corso_id, ore, data')
          .eq('completata', true)
          .order('id')
          .range(from, to)
      ),
      admin.from('progetti')
        .select('id, school_name, finanziamento_id, partner_id, quota_progettazione, is_subappalto, subappalto_tariffa_formatore, subappalto_tariffa_tutor')
        .eq('status', 'completed')
        .order('school_name'),
      admin.from('profiles')
        .select('id, nome, tariffa_oraria_formatore, tariffa_oraria_tutor, regime_fiscale, rivalsa_iva, ha_partita_iva, inps_gestione_separata'),
      admin.from('finanziamenti').select('id, nome, tariffa_formatore_ora, tariffa_tutor_ora'),
      admin.from('partners').select('id, nome').order('nome'),
    ])

  const profiles = (profilesRaw ?? []) as ProfiloEcon[]
  const profilesMap = new Map(profiles.map(p => [p.id, p]))
  const finanziamenti = finanziamentiRaw ?? []
  const finMap = new Map(finanziamenti.map(f => [f.id as string, f]))
  const partners = partnersRaw ?? []
  const partnersMap = new Map(partners.map(p => [p.id as string, p]))

  // Ore erogate e data ultima sessione per corso
  const oreByCorso = new Map<string, { ore: number; ultima: string | null }>()
  for (const s of sessioniRaw) {
    const cur = oreByCorso.get(s.corso_id) ?? { ore: 0, ultima: null }
    cur.ore += Number(s.ore)
    if (s.data && (!cur.ultima || s.data > cur.ultima)) cur.ultima = s.data
    oreByCorso.set(s.corso_id, cur)
  }

  const corsiByProgetto = new Map<string, CorsoRaw[]>()
  for (const c of corsiRaw) {
    const arr = corsiByProgetto.get(c.project_id) ?? []
    arr.push(c)
    corsiByProgetto.set(c.project_id, arr)
  }

  const righe: ProgettoCompletatoRow[] = (progettiRaw ?? []).map(p => {
    const pid = p.id as string
    const tuttiICorsi = corsiByProgetto.get(pid) ?? []
    // Contano i corsi con formatore dichiarati completati oppure con ore erogate al 100%
    // (il formatore può aver dimenticato di premere «Corso completato»)
    const corsiContati = tuttiICorsi.filter(c => {
      if (!c.formatore_id) return false
      if (c.corso_completato) return true
      const oreTot = Number(c.ore_totali ?? 0)
      return oreTot > 0 && (oreByCorso.get(c.id)?.ore ?? 0) >= oreTot
    })

    const finId = (p.finanziamento_id as string | null) ?? null
    const fin = finId ? finMap.get(finId) : undefined
    const partnerId = (p.partner_id as string | null) ?? null
    const partner = partnerId ? partnersMap.get(partnerId) : undefined
    const isSub = !!p.is_subappalto
    const tariffaScuolaF = fin ? (fin.tariffa_formatore_ora as number | null) : null
    const tariffaScuolaT = fin ? (fin.tariffa_tutor_ora as number | null) : null
    const tariffaSubF = Number((p.subappalto_tariffa_formatore as number | null) ?? 0)
    const tariffaSubT = Number((p.subappalto_tariffa_tutor as number | null) ?? 0)
    const quota = Number((p.quota_progettazione as number | null) ?? 0)

    const corsi: CorsoProgettoRow[] = corsiContati.map(c => {
      const formatore = profilesMap.get(c.formatore_id as string)
      const tutor = c.tutor_id ? profilesMap.get(c.tutor_id) : undefined
      const agg = oreByCorso.get(c.id) ?? { ore: 0, ultima: null }
      const dati_mancanti: string[] = []

      // Formatore
      const regime = ((formatore?.regime_fiscale ?? 'notula') as RegimeFiscale)
      const tariffa = c.tariffa_oraria ?? formatore?.tariffa_oraria_formatore ?? null
      if (agg.ore > 0 && tariffa == null) dati_mancanti.push('tariffa formatore')
      const finF = tariffa != null && agg.ore > 0
        ? calcFinancials(agg.ore, tariffa, regime, !!formatore?.rivalsa_iva, !!formatore?.inps_gestione_separata, !!formatore?.ha_partita_iva)
        : null

      // Tutor: solo corsi PF / PF+Lab con tutor assegnato (stessa regola di Estratti conto)
      const hasTutor = !!c.tutor_id && (c.tipo === 'PF' || c.tipo === 'PF+Lab')
      const oreTutor = hasTutor ? oreTutoraggioEffettive(c.ore_tutoraggio, c.ore_totali) : 0
      const regimeTutor = hasTutor ? ((tutor?.regime_fiscale ?? 'notula') as RegimeFiscale) : null
      const tariffaTutor = hasTutor ? (c.tariffa_oraria_tutor ?? tutor?.tariffa_oraria_tutor ?? null) : null
      if (hasTutor && oreTutor > 0 && tariffaTutor == null) dati_mancanti.push('tariffa tutor')
      const finT = hasTutor && tariffaTutor != null && oreTutor > 0 && regimeTutor
        ? calcFinancials(oreTutor, tariffaTutor, regimeTutor, !!tutor?.rivalsa_iva, !!tutor?.inps_gestione_separata, !!tutor?.ha_partita_iva)
        : null

      // Ricavi del corso
      let fatturato_scuola = 0
      let imponibile_subappalto = 0
      if (isSub) {
        imponibile_subappalto = agg.ore * tariffaSubF + oreTutor * tariffaSubT
        if (tariffaSubF === 0 && agg.ore > 0) dati_mancanti.push('tariffa subappalto')
      } else {
        if (agg.ore > 0 && tariffaScuolaF == null) dati_mancanti.push('tariffa scuola')
        if (oreTutor > 0 && tariffaScuolaT == null) dati_mancanti.push('tariffa tutor scuola')
        fatturato_scuola = (tariffaScuolaF != null ? agg.ore * tariffaScuolaF : 0)
          + (tariffaScuolaT != null ? oreTutor * tariffaScuolaT : 0)
      }

      return {
        corso_id: c.id,
        title: c.title,
        tipo: c.tipo,
        formatore_nome: formatore?.nome ?? '—',
        regime,
        ore: agg.ore,
        tariffa,
        costo_formatore: finF ? costoRigaDa(finF) : COSTO_VUOTO,
        tutor_nome: hasTutor ? (tutor?.nome ?? null) : null,
        regime_tutor: regimeTutor,
        ore_tutor: oreTutor,
        tariffa_tutor: tariffaTutor,
        costo_tutor: finT ? costoRigaDa(finT) : COSTO_VUOTO,
        fatturato_scuola,
        imponibile_subappalto,
        dati_mancanti,
        non_dichiarato: !c.corso_completato,
      }
    })

    const fatturato_corsi = corsi.reduce((s, c) => s + c.fatturato_scuola, 0)
    const imponibile_subappalto = corsi.reduce((s, c) => s + c.imponibile_subappalto, 0)
    const costo_formatori = corsi.reduce((s, c) => sommaCosti(s, c.costo_formatore), COSTO_VUOTO)
    const costo_tutor = corsi.reduce((s, c) => sommaCosti(s, c.costo_tutor), COSTO_VUOTO)

    // Fee partner: solo progetti con partner e non in subappalto, calcolata su corsi + quota
    const comm = partnerId && !isSub
      ? calcCommissionePartner(fatturato_corsi + quota)
      : { totale_ivato: 0, imponibile: 0, iva: 0 }

    // Quota progetto: si incassa l'imponibile, l'IVA 22% la versa la scuola all'Erario (split payment)
    const ricavi = fatturato_corsi + imponibile_subappalto + quota
    const margine = ricavi - costo_formatori.totale - costo_tutor.totale - comm.totale_ivato

    const ultima = corsiContati
      .map(c => oreByCorso.get(c.id)?.ultima ?? c.corso_completato_at?.substring(0, 10) ?? null)
      .filter((d): d is string => !!d)
      .sort()
      .pop() ?? null

    return {
      id: pid,
      school_name: (p.school_name as string | null) ?? '—',
      finanziamento_id: finId,
      finanziamento_nome: (fin?.nome as string | null) ?? null,
      partner_id: partnerId,
      partner_nome: (partner?.nome as string | null) ?? null,
      is_subappalto: isSub,
      anno: ultima ? ultima.substring(0, 4) : null,
      n_corsi: corsiContati.length,
      n_corsi_totali: tuttiICorsi.length,
      ore_formazione: corsi.reduce((s, c) => s + c.ore, 0),
      ore_tutor: corsi.reduce((s, c) => s + c.ore_tutor, 0),
      fatturato_corsi,
      imponibile_subappalto,
      iva_subappalto: imponibile_subappalto * 0.22,
      quota_progetto: quota,
      iva_quota_split: quota * 0.22,
      ricavi,
      costo_formatori,
      costo_tutor,
      fee_partner: comm.totale_ivato,
      fee_partner_imponibile: comm.imponibile,
      fee_partner_iva: comm.iva,
      margine,
      margine_pct: ricavi > 0 ? (margine / ricavi) * 100 : null,
      corsi,
      corsi_con_avvisi: corsi.filter(c => c.dati_mancanti.length > 0).length,
    }
  })

  return (
    <AppLayout
      role={profile.role}
      nome={profile.nome}
      email={profile.email}
      avatarInitials={profile.avatar_initials}
      notificheBadge={notifiche}
      isSuperAdmin={isSuperAdmin}
    >
      <ProgettiCompletatiClient
        progetti={righe}
        finanziamenti={finanziamenti.map(f => ({ id: f.id as string, nome: f.nome as string })).sort((a, b) => a.nome.localeCompare(b.nome))}
        partners={partners.map(p => ({ id: p.id as string, nome: p.nome as string }))}
      />
    </AppLayout>
  )
}
