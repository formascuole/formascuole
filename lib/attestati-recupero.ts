// Funzioni condivise dal recupero degli attestati da export di Fluent Forms
// (pagina Statistiche > Questionari, scheda Attestati, e API /api/attestati/recupero/abbina).

export interface CorsoCandidato {
  id: string
  title: string
  school_name: string
  formatore: string
  ultima_sessione: string | null
  scuola_coincide: boolean
}

/** Minuscole, senza accenti né punteggiatura: per confrontare nomi, titoli e scuole scritti in modo diverso. */
export function normalizza(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function scuolaCoincide(a: string, b: string): boolean {
  const na = normalizza(a)
  const nb = normalizza(b)
  if (!na || !nb) return false
  return na.includes(nb) || nb.includes(na)
}
