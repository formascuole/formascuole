import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient, checkIsSuperAdmin } from '@/lib/supabase/admin'
import { AppLayout } from '@/components/layout/AppLayout'
import { getUnreadNotificheCount } from '@/lib/notifiche-utils'
import { calcolaRanking, PESI, SOGLIE } from '@/lib/ranking-formatori'
import { RankingClient } from './RankingClient'

export const dynamic = 'force-dynamic'

const isData = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s)

export default async function RankingPage({ searchParams }: { searchParams: Promise<{ da?: string; a?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).single()
  if (!profile || !['admin', 'super_admin'].includes(profile.role)) redirect('/formatore')

  const sp = await searchParams
  const da = isData(sp.da) ? sp.da : undefined
  const a = isData(sp.a) ? sp.a : undefined

  const isSuperAdmin = await checkIsSuperAdmin(user.id)
  const notifiche = await getUnreadNotificheCount(supabase, user.id)
  const righe = await calcolaRanking(createAdminClient(), { da, a })

  return (
    <AppLayout
      role={profile.role}
      nome={profile.nome}
      email={profile.email}
      avatarInitials={profile.avatar_initials}
      notificheBadge={notifiche}
      isSuperAdmin={isSuperAdmin}
    >
      <RankingClient righe={righe} da={da ?? ''} a={a ?? ''} pesi={PESI} soglie={SOGLIE} />
    </AppLayout>
  )
}
