import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll } from '@/lib/fetch-all'

export interface UtenteStats {
  n_corsi_formatore: number
  ore_formatore: number
  n_corsi_tutor: number
  ore_tutor: number
  ore_totale: number
  ore_pianificate: number
  ore_erogate: number
  pct: number
  tasso_accettazione: number | null  // null = no data yet
}

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (!['admin', 'super_admin'].includes(profile?.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const admin = createAdminClient()

  // Escludi corsi appartenenti a progetti cancelled
  const { data: cancelledProgetti } = await admin.from('progetti').select('id').eq('status', 'cancelled')
  const cancelledIds = new Set((cancelledProgetti || []).map(p => p.id as string))

  let corsiAll: Awaited<ReturnType<typeof fetchAll<{ id: string; formatore_id: string | null; tutor_id: string | null; ore_totali: number | null; stato_assegnazione: string | null; project_id: string }>>> = []
  let sessioni: { corso_id: string; ore: number | string; completata: boolean | null }[] = []
  let corsiError: { message: string } | null = null
  let sessioniError: { message: string } | null = null
  try {
    corsiAll = await fetchAll((from, to) =>
      admin.from('corsi').select('id, formatore_id, tutor_id, ore_totali, stato_assegnazione, project_id').order('id').range(from, to))
  } catch (e) { corsiError = { message: e instanceof Error ? e.message : String(e) } }
  try {
    sessioni = await fetchAll((from, to) =>
      admin.from('sessioni').select('corso_id, ore, completata').order('id').range(from, to))
  } catch (e) { sessioniError = { message: e instanceof Error ? e.message : String(e) } }
  const corsi = (corsiAll || []).filter(c => !cancelledIds.has(c.project_id as string))

  if (corsiError) return NextResponse.json({ error: corsiError.message }, { status: 500 })
  if (sessioniError) return NextResponse.json({ error: sessioniError.message }, { status: 500 })

  const orePianMap = new Map<string, number>()
  const oreErogMap = new Map<string, number>()
  for (const s of sessioni || []) {
    orePianMap.set(s.corso_id, (orePianMap.get(s.corso_id) ?? 0) + Number(s.ore))
    if (s.completata) oreErogMap.set(s.corso_id, (oreErogMap.get(s.corso_id) ?? 0) + Number(s.ore))
  }

  type Accum = {
    n_corsi_formatore: number; ore_formatore: number
    n_corsi_tutor: number; ore_tutor: number
    tot_ore: number; tot_pian: number; tot_erog: number
    accettati: number; rifiutati: number
  }
  const acc = new Map<string, Accum>()
  const empty = (): Accum => ({
    n_corsi_formatore: 0, ore_formatore: 0,
    n_corsi_tutor: 0, ore_tutor: 0,
    tot_ore: 0, tot_pian: 0, tot_erog: 0,
    accettati: 0, rifiutati: 0,
  })

  for (const c of corsi || []) {
    const oreTot = Number(c.ore_totali)
    const orePian = orePianMap.get(c.id) ?? 0
    const oreErog = oreErogMap.get(c.id) ?? 0

    if (c.formatore_id) {
      const s = acc.get(c.formatore_id) ?? empty()
      s.n_corsi_formatore++
      s.ore_formatore += oreTot
      s.tot_ore += oreTot
      s.tot_pian += orePian
      s.tot_erog += oreErog
      if (c.stato_assegnazione === 'accettato') s.accettati++
      acc.set(c.formatore_id, s)
    }

    if (c.tutor_id) {
      const s = acc.get(c.tutor_id) ?? empty()
      s.n_corsi_tutor++
      s.ore_tutor += oreTot
      s.tot_ore += oreTot
      s.tot_pian += orePian
      s.tot_erog += oreErog
      acc.set(c.tutor_id, s)
    }
  }

  // Also count rifiutati (formatore_id is null after rejection — use a separate query)
  const { data: rifiutati } = await admin
    .from('corsi')
    .select('id, rifiuto_motivazione')
    .eq('stato_assegnazione', 'rifiutato')

  // For rifiutati, we can't get formatore_id (it was nulled). We'll rely on solleciti_log
  // to associate the refusal with the original formatore.
  const { data: rifiutiLog } = await admin
    .from('solleciti_log')
    .select('corso_id, formatore_id')
    .eq('tipo', 'assegnazione')
    .in('corso_id', (rifiutati || []).map(r => r.id))

  for (const log of rifiutiLog || []) {
    if (!log.formatore_id) continue
    const s = acc.get(log.formatore_id) ?? empty()
    s.rifiutati++
    acc.set(log.formatore_id, s)
  }

  const result: Record<string, UtenteStats> = {}
  for (const [uid, s] of acc) {
    const totRisposte = s.accettati + s.rifiutati
    result[uid] = {
      n_corsi_formatore: s.n_corsi_formatore,
      ore_formatore: s.ore_formatore,
      n_corsi_tutor: s.n_corsi_tutor,
      ore_tutor: s.ore_tutor,
      ore_totale: s.tot_ore,
      ore_pianificate: s.tot_pian,
      ore_erogate: s.tot_erog,
      pct: s.tot_ore > 0 ? Math.round((s.tot_pian / s.tot_ore) * 100) : 0,
      tasso_accettazione: totRisposte > 0 ? Math.round((s.accettati / totRisposte) * 100) : null,
    }
  }

  return NextResponse.json(result)
}
