import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { generaNotula } from '@/lib/notule-genera'

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json()
  const numero: string = (body.numero as string)?.trim()
  const corsoIds: string[] = body.corso_ids ?? []
  const formatoreId: string = body.formatore_id

  if (!numero) return NextResponse.json({ error: 'Numero ricevuta obbligatorio' }, { status: 400 })
  if (!corsoIds.length) return NextResponse.json({ error: 'Almeno un corso obbligatorio' }, { status: 400 })
  if (!formatoreId) return NextResponse.json({ error: 'Formatore obbligatorio' }, { status: 400 })

  // Verify caller is the formatore or admin
  const { data: callerProfile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  const isAdmin = ['admin', 'super_admin'].includes(callerProfile?.role ?? '')
  if (!isAdmin && user.id !== formatoreId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const result = await generaNotula({ numero, corsoIds, formatoreId })
  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ notula: result.notula })
}
