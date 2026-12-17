/**
 * Supabase/PostgREST restituisce al massimo 1000 righe per query (limite di default),
 * senza errore: oltre quella soglia i dati vengono troncati in silenzio.
 * Questo helper legge tutte le righe a blocchi con .range().
 *
 * Uso:
 *   const rows = await fetchAll<Riga>((from, to) =>
 *     admin.from('tabella').select('...').order('created_at', { ascending: false }).order('id').range(from, to)
 *   )
 *
 * IMPORTANTE: la query deve avere un ordinamento deterministico (es. data + id),
 * altrimenti righe con lo stesso valore possono comparire in due blocchi o in nessuno.
 */
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000,
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build(from, from + pageSize - 1)
    if (error) throw new Error(error.message)
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < pageSize) break
  }
  return out
}
