import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll } from '@/lib/fetch-all'
import { normalizza, scuolaCoincide, type CorsoCandidato } from '@/lib/attestati-recupero'

// POST /api/attestati/recupero/abbina
// Riceve i gruppi (formatore, scuola, titolo) delle richieste di attestato arrivate senza corso_id
// e restituisce per ciascuno i corsi candidati. Non riceve né salva dati dei partecipanti.

interface Gruppo { chiave: string; formatore: string; scuola: string; titolo: string }

interface CorsoRow {
  id: string
  title: string
  formatore_id: string | null
  co_formatore_id: string | null
  progetti: { school_name: string } | { school_name: string }[] | null
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (!['admin', 'super_admin'].includes(profile?.role ?? '')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await req.json().catch(() => ({})) as { gruppi?: Gruppo[] }
  const gruppi = Array.isArray(body.gruppi) ? body.gruppi : []
  if (gruppi.length === 0) return NextResponse.json({ risultati: {} })

  const admin = createAdminClient()

  // Formatori citati nei gruppi, cercati per nome normalizzato
  const profili = await fetchAll<{ id: string; nome: string }>((from, to) =>
    admin.from('profiles').select('id, nome').order('id').range(from, to)
  )
  const nomeById = new Map(profili.map(p => [p.id, p.nome]))
  const idsByNome = new Map<string, string[]>()
  for (const p of profili) {
    const k = normalizza(p.nome)
    idsByNome.set(k, [...(idsByNome.get(k) ?? []), p.id])
  }

  const formatoreIds = new Set<string>()
  for (const g of gruppi) for (const id of idsByNome.get(normalizza(g.formatore)) ?? []) formatoreIds.add(id)
  if (formatoreIds.size === 0) {
    return NextResponse.json({ risultati: Object.fromEntries(gruppi.map(g => [g.chiave, []])) })
  }

  const ids = [...formatoreIds]
  const [comeFormatore, comeCoFormatore] = await Promise.all([
    fetchAll<CorsoRow>((from, to) =>
      admin.from('corsi').select('id, title, formatore_id, co_formatore_id, progetti(school_name)')
        .in('formatore_id', ids).order('id').range(from, to)),
    fetchAll<CorsoRow>((from, to) =>
      admin.from('corsi').select('id, title, formatore_id, co_formatore_id, progetti(school_name)')
        .in('co_formatore_id', ids).order('id').range(from, to)),
  ])
  const corsi = new Map<string, CorsoRow>()
  for (const c of [...comeFormatore, ...comeCoFormatore]) corsi.set(c.id, c)

  // Ultima sessione di ciascun corso, utile per scegliere tra più edizioni
  const corsoIds = [...corsi.keys()]
  const ultima = new Map<string, string>()
  for (let i = 0; i < corsoIds.length; i += 200) {
    const blocco = corsoIds.slice(i, i + 200)
    const sessioni = await fetchAll<{ corso_id: string; data: string }>((from, to) =>
      admin.from('sessioni').select('corso_id, data').in('corso_id', blocco).order('id').range(from, to))
    for (const s of sessioni) {
      const prev = ultima.get(s.corso_id)
      if (!prev || s.data > prev) ultima.set(s.corso_id, s.data)
    }
  }

  const risultati: Record<string, CorsoCandidato[]> = {}
  for (const g of gruppi) {
    const fIds = new Set(idsByNome.get(normalizza(g.formatore)) ?? [])
    const titolo = normalizza(g.titolo)
    const candidati: CorsoCandidato[] = []
    for (const c of corsi.values()) {
      const delFormatore = (c.formatore_id && fIds.has(c.formatore_id)) || (c.co_formatore_id && fIds.has(c.co_formatore_id))
      if (!delFormatore) continue
      const t = normalizza(c.title)
      if (!titolo || !(t === titolo || t.startsWith(titolo) || titolo.startsWith(t))) continue
      const progetto = Array.isArray(c.progetti) ? c.progetti[0] : c.progetti
      const school = progetto?.school_name ?? ''
      candidati.push({
        id: c.id,
        title: c.title,
        school_name: school,
        formatore: (c.formatore_id && nomeById.get(c.formatore_id)) || '',
        ultima_sessione: ultima.get(c.id) ?? null,
        scuola_coincide: scuolaCoincide(school, g.scuola),
      })
    }
    // Prima i corsi della stessa scuola, poi per ultima sessione più recente
    candidati.sort((a, b) =>
      Number(b.scuola_coincide) - Number(a.scuola_coincide) ||
      (b.ultima_sessione ?? '').localeCompare(a.ultima_sessione ?? ''))
    risultati[g.chiave] = candidati
  }

  return NextResponse.json({ risultati })
}
