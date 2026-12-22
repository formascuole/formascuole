import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { AppLayout } from '@/components/layout/AppLayout'
import { ProgettoConStats } from '@/lib/types'
import { getUnreadNotificheCount } from '@/lib/notifiche-utils'
import { DashboardClient, type DashCorso } from './DashboardClient'
import { fetchAll } from '@/lib/fetch-all'

export default async function DashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).single()
  if (!profile || !['admin','super_admin'].includes(profile.role)) redirect('/formatore')

  const admin = createAdminClient()

  const thisMonthStart = new Date()
  thisMonthStart.setDate(1)
  thisMonthStart.setHours(0, 0, 0, 0)

  const isSuperAdmin = profile.role === 'super_admin'

  const today = new Date().toISOString().slice(0, 10)

  const [
    { data: progettiRaw },
    corsiRaw,
    sessioniRaw,
    { data: finanziamentiRaw },
    notifiche,
    privacyCountResult,
    sessioniNonFirmateResult,
  ] = await Promise.all([
    admin.from('progetti_con_stats').select('*').order('created_at', { ascending: false }),
    // Lettura a blocchi: PostgREST tronca in silenzio a 1000 righe e falsava le ore erogate
    fetchAll((from, to) =>
      admin.from('corsi')
        .select('id, project_id, formatore_id, tutor_previsto, ore_tutoraggio, ore_totali, calendario_inviato_at, calendario_confermato, stato_assegnazione, accettazione_risposta_at, finanziamento_id')
        .order('id')
        .range(from, to)
    ),
    fetchAll((from, to) =>
      admin.from('sessioni')
        .select('corso_id, ore, completata')
        .order('id')
        .range(from, to)
    ),
    admin.from('finanziamenti').select('id, nome').eq('attivo', true).order('nome'),
    getUnreadNotificheCount(supabase, user.id),
    isSuperAdmin
      ? admin.from('profiles').select('id', { count: 'exact', head: true }).in('role', ['formatore', 'tutor']).eq('privacy_accettata', false)
      : Promise.resolve({ count: 0, error: null }),
    admin.from('sessioni')
      .select('id, corso_id, ore, corsi!corso_id(corso_completato)', { count: 'exact', head: false })
      .lt('data', today)
      .or('completata.is.null,completata.eq.false'),
  ])

  const privacyResult = privacyCountResult as { count: number | null; error?: unknown }
  if (privacyResult.error) console.error('[dashboard] privacy count error:', privacyResult.error)
  const formatoriSenzaPrivacyCount = privacyResult.count ?? 0

  // Conta sessioni passate non firmate, escludendo corsi completati
  const sessioniNonFirmate = ((sessioniNonFirmateResult.data as Array<{ ore: number; corsi: { corso_completato?: boolean } | null }>) || [])
    .filter(s => !s.corsi?.corso_completato)
  const sessioniNonFirmateCount = sessioniNonFirmate.length
  const sessioniNonFirmateOre = sessioniNonFirmate.reduce((s, r) => s + Number(r.ore), 0)

  const progetti = (progettiRaw || []) as ProgettoConStats[]

  const activeOrPendingProjectIds = new Set(
    progetti.filter(p => p.status === 'active' || p.status === 'pending').map(p => p.id)  // cancelled esclusi
  )
  const daAssegnareCount = (corsiRaw || []).filter(
    c => c.formatore_id === null && activeOrPendingProjectIds.has(c.project_id as string)
  ).length

  const oreCompletatePerCorso: Record<string, number> = {}
  const orePianificatePerCorso: Record<string, number> = {}
  for (const s of sessioniRaw || []) {
    const id = s.corso_id as string
    const ore = Number(s.ore)
    orePianificatePerCorso[id] = (orePianificatePerCorso[id] ?? 0) + ore
    if (s.completata) {
      oreCompletatePerCorso[id] = (oreCompletatePerCorso[id] ?? 0) + ore
    }
  }

  const oreErogatePerProgetto: Record<string, number> = {}
  for (const c of corsiRaw || []) {
    const ore = oreCompletatePerCorso[c.id as string] ?? 0
    if (ore > 0) oreErogatePerProgetto[c.project_id as string] = (oreErogatePerProgetto[c.project_id as string] ?? 0) + ore
  }

  const corsi: DashCorso[] = (corsiRaw || []).map(c => ({
    id: c.id as string,
    project_id: c.project_id as string,
    finanziamento_id: (c.finanziamento_id as string | null) ?? null,
    formatore_id: (c.formatore_id as string | null) ?? null,
    ore_totali: Number(c.ore_totali),
    ore_tutoraggio: c.ore_tutoraggio != null ? Number(c.ore_tutoraggio) : null,
    tutor_previsto: Boolean(c.tutor_previsto),
    calendario_inviato_at: (c.calendario_inviato_at as string | null) ?? null,
    calendario_confermato: (c.calendario_confermato as boolean | null) ?? null,
    stato_assegnazione: (c.stato_assegnazione as string | null) ?? null,
    accettazione_risposta_at: (c.accettazione_risposta_at as string | null) ?? null,
  }))

  return (
    <AppLayout
      role={profile.role}
      nome={profile.nome}
      email={profile.email}
      avatarInitials={profile.avatar_initials}
      notificheBadge={notifiche}
      daAssegnareCount={daAssegnareCount}
    >
      <DashboardClient
        progetti={progetti}
        corsi={corsi}
        finanziamenti={finanziamentiRaw || []}
        oreCompletatePerCorso={oreCompletatePerCorso}
        orePianificatePerCorso={orePianificatePerCorso}
        oreErogatePerProgetto={oreErogatePerProgetto}
        thisMonthStart={thisMonthStart.toISOString()}
        isSuperAdmin={isSuperAdmin}
        formatoriSenzaPrivacy={formatoriSenzaPrivacyCount ?? 0}
        sessioniNonFirmateCount={sessioniNonFirmateCount}
        sessioniNonFirmateOre={sessioniNonFirmateOre}
      />
    </AppLayout>
  )
}
