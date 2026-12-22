import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const projectId = searchParams.get('project_id')

  let query = supabase
    .from('corsi_con_ore')
    .select('*, formatore:profiles!formatore_id(id,nome,email,avatar_initials)')
    .order('created_at')

  if (projectId) query = query.eq('project_id', projectId)

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (!['admin','super_admin'].includes(profile?.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = await request.json()
  const { project_id, title, tipo, ore_totali, modalita, tutor_previsto, tutor_nome, ore_tutoraggio, descrizione, link_scheda, edizione, note, location, ore_presenza, ore_online } = body

  if (!project_id || !title || !tipo || !ore_totali) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  }
  if ((tipo === 'PF' || tipo === 'PF+Lab') && !modalita) {
    return NextResponse.json({ error: 'La modalità è obbligatoria per i corsi PF' }, { status: 400 })
  }

  const insertData: Record<string, unknown> = {
    project_id, title, tipo, ore_totali: Number(ore_totali),
    tutor_previsto: Boolean(tutor_previsto),
  }
  if (modalita) insertData.modalita = modalita
  if (tutor_previsto && tutor_nome) insertData.tutor_nome = tutor_nome
  if (tutor_previsto) insertData.ore_tutoraggio = Number(ore_tutoraggio) > 0 ? Number(ore_tutoraggio) : Number(ore_totali)
  if (descrizione) insertData.descrizione = descrizione.trim() || null
  if (link_scheda) insertData.link_scheda = link_scheda.trim() || null
  if (edizione) insertData.edizione = edizione.trim() || null
  if (note) insertData.note = note.trim() || null
  if (location) insertData.location = location.trim() || null
  if (ore_presenza != null && ore_presenza !== '') insertData.ore_presenza = Number(ore_presenza)
  if (ore_online != null && ore_online !== '') insertData.ore_online = Number(ore_online)

  // Pre-populate referente corso from the project's main referente, inherit finanziamento_id
  const { data: progetto } = await supabase
    .from('progetti')
    .select('ref_name, ref_email, ref_tel, ref_ruolo, finanziamento_id')
    .eq('id', project_id)
    .single()
  if (progetto?.ref_name) insertData.referente_corso_nome = progetto.ref_name
  if (progetto?.ref_email) insertData.referente_corso_email = progetto.ref_email
  if (progetto?.ref_tel) insertData.referente_corso_telefono = progetto.ref_tel
  if (progetto?.ref_ruolo) insertData.referente_corso_ruolo = progetto.ref_ruolo
  if (progetto?.finanziamento_id) insertData.finanziamento_id = progetto.finanziamento_id

  // For DM 38/2026: auto-populate tariffe from finanziamento
  if (progetto?.finanziamento_id) {
    const { data: fin } = await supabase
      .from('finanziamenti')
      .select('nome, tariffa_formatore_ora, tariffa_tutor_ora')
      .eq('id', progetto.finanziamento_id)
      .single()
    if (fin?.nome?.includes('38')) {
      if (fin.tariffa_formatore_ora != null) insertData.tariffa_oraria = fin.tariffa_formatore_ora
      if (fin.tariffa_tutor_ora != null) insertData.tariffa_oraria_tutor = fin.tariffa_tutor_ora
    }
  }

  const { data, error } = await supabase
    .from('corsi')
    .insert(insertData)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data, { status: 201 })
}
