import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient, checkIsSuperAdmin } from '@/lib/supabase/admin'
import { generaNotula } from '@/lib/notule-genera'
import { sendEmail } from '@/lib/email'

// POST /api/notule/[id]/rigenera
// Rigenera la notula con i dati correnti del formatore (es. IBAN aggiornato):
// crea la nuova notula (stato 'bozza', stesso numero e stessi corsi) e, a rigenerazione
// riuscita, elimina la vecchia (record, righe pivot e PDF).
// Permessi:
//  - formatore: solo le proprie notule in stato 'bozza' o 'rifiutata'
//  - admin: qualsiasi stato tranne 'accettata'
//  - super_admin: qualsiasi stato
// Avvisi email: se rigenera un admin si avvisa il formatore; se la notula era già
// 'inviata' o 'accettata' si avvisa anche amministrazione.
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: callerProfile } = await supabase.from('profiles').select('role, nome').eq('id', user.id).single()
  const isAdmin = ['admin', 'super_admin'].includes(callerProfile?.role ?? '')

  const admin = createAdminClient()

  const { data: vecchia } = await admin
    .from('notule')
    .select('id, numero, stato, formatore_id, pdf_url, corsi:notule_corsi(corso_id)')
    .eq('id', id)
    .single()
  if (!vecchia) return NextResponse.json({ error: 'Notula non trovata' }, { status: 404 })

  if (!isAdmin) {
    if (vecchia.formatore_id !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    if (!['bozza', 'rifiutata'].includes(vecchia.stato as string)) {
      return NextResponse.json(
        { error: 'Puoi rigenerare solo notule in bozza o rifiutate. Per le altre contatta l\'amministrazione.' },
        { status: 403 },
      )
    }
  } else if (vecchia.stato === 'accettata' && !(await checkIsSuperAdmin(user.id))) {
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

  // 3. Avvisi email (best effort: un errore di invio non annulla la rigenerazione)
  const statoPrecedente = vecchia.stato as string
  const { data: formatore } = await admin
    .from('profiles').select('nome, email').eq('id', vecchia.formatore_id).single()

  if (isAdmin && formatore?.email) {
    sendEmail({
      to: formatore.email,
      subject: `Notula rigenerata — n. ${vecchia.numero}`,
      body: `Gentile ${formatore.nome},

la tua notula n. ${vecchia.numero} è stata rigenerata dall'amministrazione con i dati aggiornati del tuo profilo (IBAN, banca, anagrafica).

Accedi alla piattaforma, sezione Notule: troverai la nuova notula in bozza. Controlla il PDF e inviala quando è corretta.

Grazie,
Il team Formascuole`,
    }).catch(console.error)
  }

  if (['inviata', 'accettata'].includes(statoPrecedente)) {
    const chi = isAdmin ? (callerProfile?.nome ?? 'un amministratore') : (formatore?.nome ?? 'il formatore')
    sendEmail({
      to: 'amministrazione@formascuole.it',
      subject: `Notula rigenerata — n. ${vecchia.numero} (${formatore?.nome ?? 'Formatore'})`,
      body: `La notula n. ${vecchia.numero} di ${formatore?.nome ?? 'un formatore'} (stato precedente: ${statoPrecedente}) è stata rigenerata da ${chi}.

La versione precedente è stata eliminata e i relativi link di accettazione/rifiuto non sono più validi.
La nuova notula è in stato bozza: arriverà una nuova email quando verrà reinviata.`,
    }).catch(console.error)
  }

  return NextResponse.json({ notula: result.notula })
}
