import type { createAdminClient } from '@/lib/supabase/admin'

/**
 * Porta il progetto da «Attivo» a «Completato» quando TUTTI i suoi corsi risultano
 * dichiarati completati (il pulsante «Corso completato» verifica già che le ore
 * erogate coprano le ore totali).
 *
 * Tocca solo i progetti «Attivo»: «In attesa», «Annullato» e «Completato» restano
 * invariati. Un progetto senza corsi non cambia stato. Restituisce true se lo stato
 * è stato aggiornato.
 */
export async function completaProgettoSeTuttiICorsiSonoCompletati(
  admin: ReturnType<typeof createAdminClient>,
  projectId: string,
): Promise<boolean> {
  const [{ data: progetto }, { data: corsi }] = await Promise.all([
    admin.from('progetti').select('status').eq('id', projectId).single(),
    admin.from('corsi').select('corso_completato').eq('project_id', projectId),
  ])

  if (!progetto || progetto.status !== 'active') return false
  if (!corsi || corsi.length === 0) return false
  if (!corsi.every(c => c.corso_completato === true)) return false

  // .eq('status','active') evita di sovrascrivere un cambio di stato fatto nel frattempo
  const { error } = await admin
    .from('progetti')
    .update({ status: 'completed' })
    .eq('id', projectId)
    .eq('status', 'active')

  return !error
}
