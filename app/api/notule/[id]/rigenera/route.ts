import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient, checkIsSuperAdmin } from '@/lib/supabase/admin'
import { generaNotula } from '@/lib/notule-genera'

// POST /api/notule/[id]/rigenera — solo admin.
// Rigenera la notula con i dati correnti del formatore (es. IBAN aggiornato):
// crea la nuova notula (stato 'bozza', stesso numero e stessi corsi) e, a rigenerazione
// riuscita, elimina la vecchia (record, righe pivot e PDF).
// Una notula 'accettata' può essere rigenerata solo da un super_admin.
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: callerProfile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (!['admin', 'super_admin'].includes(callerProfile?.role ?? '')) {
    return NextResponse.json({ error: 'Accesso riservato agli amministratori' }, { status: 403 })
  }

  const admin = createAdminClient()

  const { data: vecchia } = await admin
    .from('notule')
    .select('id, numero, stato, formatore_id, pdf_url, corsi:notule_corsi(corso_id)')
    .eq('id', id)
    .single()
  if (!vecchia) return NextResponse.json({ error: 'Notula non trovata' }, { status: 404 })

  if (vecchia.stato === 'accettata' && !(await checkIsSuperAdmin(user.id))) {
    return NextResponse.json(
      { error: 'Una notula già accettata può essere rigenerata solo da un super admin' },
      { status: 403 },
    )
  }

  const corsoIds = ((vecchia.corsi ?? []) as { corso_id: string }[]).map(c => c.corso_id)
  if (corsoIds.length === 0) {
    return NextResponse.json({ error: 'La notula non ha corsi associati' }, { status: 400 })
  }

  // 1. Genera la nuova notula (i corsi della vecchia sono considerati liberi)
  const result = await generaNotula({
    numero: vecchia.numero as string,
    corsoIds,
    formatoreId: vecchia.formatore_id as string,
    replaceNotulaId: id,
  })
  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status })

  // 2. Solo a generazione riuscita elimina la vecchia (notule_corsi cascade; corsi.notula_id
  //    ora punta già alla nuova notula, quindi il SET NULL non li tocca)
  await admin.from('notule').delete().eq('id', id)
  await admin.storage.from('notule').remove([`notule/${vecchia.formatore_id}/${id}.pdf`])

  return NextResponse.json({ notula: result.notula })
}
