'use client'
import { useMemo, useState } from 'react'
import { normalizza, type CorsoCandidato } from '@/lib/attestati-recupero'

// Recupero degli attestati richiesti in Fluent Forms ma mai generati.
// L'export CSV viene letto solo nel browser: i dati dei partecipanti non vengono salvati,
// se non nell'attestato generato (come per la generazione manuale).

interface AttestatoEsistente { corso_id: string | null; email: string }

interface Richiesta {
  entryId: string
  inviatoIl: string
  nome: string
  cognome: string
  email: string
  formatore: string
  scuola: string
  titolo: string
  corsoIdModulo: string
  chiaveGruppo: string
}

type Esito = { stato: 'ok' | 'email_non_inviata' | 'errore'; messaggio?: string }

const COLOR = '#d64b55'

function trovaColonna(header: string[], ...parole: string[]): string | undefined {
  return header.find(h => {
    const n = normalizza(h)
    return parole.every(p => n.includes(p))
  })
}

async function leggiCsv(file: File): Promise<Record<string, string>[]> {
  const XLSX = await import('xlsx')
  const testo = await file.text()
  const wb = XLSX.read(testo, { type: 'string', raw: true })
  const sh = wb.Sheets[wb.SheetNames[0]]
  return XLSX.utils.sheet_to_json<Record<string, string>>(sh, { defval: '', raw: false })
}

function chiaveDi(formatore: string, scuola: string, titolo: string) {
  return [normalizza(formatore), normalizza(scuola), normalizza(titolo)].join('|')
}

export function RecuperoAttestati({ attestati }: { attestati: AttestatoEsistente[] }) {
  const [open, setOpen] = useState(false)
  const [errore, setErrore] = useState('')
  const [caricando, setCaricando] = useState(false)
  const [richieste, setRichieste] = useState<Richiesta[]>([])
  const [dal, setDal] = useState('')
  const [candidati, setCandidati] = useState<Record<string, CorsoCandidato[]>>({})
  const [sceltaCorso, setSceltaCorso] = useState<Record<string, string>>({})
  const [esclusi, setEsclusi] = useState<Set<string>>(new Set())
  const [esiti, setEsiti] = useState<Record<string, Esito>>({})
  const [generando, setGenerando] = useState(false)
  const [confermaAperta, setConfermaAperta] = useState(false)

  const giaEmessi = useMemo(() => {
    const s = new Set<string>()
    for (const a of attestati) if (a.corso_id) s.add(`${a.corso_id}|${a.email.trim().toLowerCase()}`)
    return s
  }, [attestati])

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    setErrore(''); setRichieste([]); setCandidati({}); setSceltaCorso({}); setEsclusi(new Set()); setEsiti({})
    setCaricando(true)
    try {
      const righe = await leggiCsv(file)
      if (righe.length === 0) throw new Error('Il file non contiene righe')
      const header = Object.keys(righe[0])
      const col = {
        attestato: trovaColonna(header, 'attestato'),
        nome: header.find(h => normalizza(h) === 'nome'),
        cognome: header.find(h => normalizza(h) === 'cognome'),
        email: trovaColonna(header, 'mail'),
        corso: trovaColonna(header, 'corso id'),
        formatore: header.find(h => normalizza(h) === 'formatore'),
        scuola: header.find(h => normalizza(h) === 'scuola'),
        titolo: trovaColonna(header, 'titolo', 'corso'),
        entry: trovaColonna(header, 'entry id'),
        data: trovaColonna(header, 'created at'),
      }
      const mancanti = Object.entries(col).filter(([, v]) => !v).map(([k]) => k)
      if (mancanti.length > 0) throw new Error(`Colonne non trovate nel file: ${mancanti.join(', ')}. Serve l'export completo del questionario.`)

      const out: Richiesta[] = []
      for (const r of righe) {
        const vuole = normalizza(r[col.attestato!])
        if (!['si', 'yes', 'true', '1'].includes(vuole)) continue
        const email = String(r[col.email!] ?? '').trim()
        const nome = String(r[col.nome!] ?? '').trim()
        const cognome = String(r[col.cognome!] ?? '').trim()
        if (!email || !nome || !cognome) continue
        const formatore = String(r[col.formatore!] ?? '').trim()
        const scuola = String(r[col.scuola!] ?? '').trim()
        const titolo = String(r[col.titolo!] ?? '').trim()
        out.push({
          entryId: String(r[col.entry!] ?? ''),
          inviatoIl: String(r[col.data!] ?? ''),
          nome, cognome, email, formatore, scuola, titolo,
          corsoIdModulo: String(r[col.corso!] ?? '').trim(),
          chiaveGruppo: chiaveDi(formatore, scuola, titolo),
        })
      }

      // Corsi candidati per le richieste arrivate senza corso_id
      const gruppi = new Map<string, { chiave: string; formatore: string; scuola: string; titolo: string }>()
      for (const r of out) {
        if (!r.corsoIdModulo && !gruppi.has(r.chiaveGruppo)) {
          gruppi.set(r.chiaveGruppo, { chiave: r.chiaveGruppo, formatore: r.formatore, scuola: r.scuola, titolo: r.titolo })
        }
      }
      let trovati: Record<string, CorsoCandidato[]> = {}
      if (gruppi.size > 0) {
        const res = await fetch('/api/attestati/recupero/abbina', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gruppi: [...gruppi.values()] }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Errore nella ricerca dei corsi')
        trovati = data.risultati ?? {}
      }
      // Scelta automatica solo se c'è un unico corso della stessa scuola
      const scelte: Record<string, string> = {}
      for (const [k, lista] of Object.entries(trovati)) {
        const stessaScuola = lista.filter(c => c.scuola_coincide)
        if (stessaScuola.length === 1) scelte[k] = stessaScuola[0].id
      }
      setCandidati(trovati)
      setSceltaCorso(scelte)
      setRichieste(out)
    } catch (e) {
      setErrore(e instanceof Error ? e.message : String(e))
    } finally {
      setCaricando(false)
    }
  }

  // Corso finale di ogni richiesta e stato rispetto agli attestati già emessi
  const righe = useMemo(() => {
    const visti = new Set<string>()
    return richieste
      .filter(r => !dal || r.inviatoIl.substring(0, 10) >= dal)
      .map(r => {
        const corsoId = r.corsoIdModulo || sceltaCorso[r.chiaveGruppo] || ''
        const chiave = corsoId ? `${corsoId}|${r.email.toLowerCase()}` : ''
        let stato: 'emesso' | 'doppione' | 'senza_corso' | 'da_generare'
        if (!corsoId) stato = 'senza_corso'
        else if (giaEmessi.has(chiave)) stato = 'emesso'
        else if (visti.has(chiave)) stato = 'doppione'
        else { stato = 'da_generare'; visti.add(chiave) }
        return { ...r, corsoId, stato }
      })
  }, [richieste, dal, sceltaCorso, giaEmessi])

  const daGenerare = righe.filter(r => r.stato === 'da_generare' && !esclusi.has(r.entryId) && !esiti[r.entryId])
  const conteggi = {
    totale: righe.length,
    emessi: righe.filter(r => r.stato === 'emesso').length,
    doppioni: righe.filter(r => r.stato === 'doppione').length,
    senzaCorso: righe.filter(r => r.stato === 'senza_corso').length,
    daGenerare: righe.filter(r => r.stato === 'da_generare').length,
  }

  const gruppiDaScegliere = useMemo(() => {
    const m = new Map<string, { esempio: Richiesta; n: number }>()
    for (const r of righe) {
      if (r.corsoIdModulo) continue
      const lista = candidati[r.chiaveGruppo] ?? []
      const auto = lista.filter(c => c.scuola_coincide).length === 1
      if (auto && sceltaCorso[r.chiaveGruppo] === lista.find(c => c.scuola_coincide)?.id) continue
      const prev = m.get(r.chiaveGruppo)
      m.set(r.chiaveGruppo, { esempio: prev?.esempio ?? r, n: (prev?.n ?? 0) + 1 })
    }
    return [...m.entries()]
  }, [righe, candidati, sceltaCorso])

  const generaTutti = async () => {
    setConfermaAperta(false)
    setGenerando(true)
    // Una richiesta alla volta: ogni generazione crea il PDF e invia un'email
    for (const r of daGenerare) {
      try {
        const res = await fetch('/api/attestati/genera', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            corso_id: r.corsoId,
            attestato_nome: r.nome,
            attestato_cognome: r.cognome,
            attestato_email: r.email,
          }),
        })
        const data = await res.json().catch(() => ({}))
        const esito: Esito = !res.ok
          ? { stato: 'errore', messaggio: data.error || `HTTP ${res.status}` }
          : data.email_inviata === false
            ? { stato: 'email_non_inviata', messaggio: data.email_errore || undefined }
            : { stato: 'ok' }
        setEsiti(e => ({ ...e, [r.entryId]: esito }))
      } catch (err) {
        setEsiti(e => ({ ...e, [r.entryId]: { stato: 'errore', messaggio: err instanceof Error ? err.message : String(err) } }))
      }
    }
    setGenerando(false)
  }

  const nOk = Object.values(esiti).filter(e => e.stato === 'ok').length
  const nEmail = Object.values(esiti).filter(e => e.stato === 'email_non_inviata').length
  const nErr = Object.values(esiti).filter(e => e.stato === 'errore').length

  return (
    <div className="mb-4 bg-white rounded-xl overflow-hidden" style={{ border: '0.5px solid #e5e5e5' }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2 px-5 py-3.5 hover:bg-gray-50 transition-colors text-left"
      >
        <svg width="15" height="15" fill="none" viewBox="0 0 24 24" className="text-[#d64b55] shrink-0">
          <path d="M4 4v6h6M20 20v-6h-6M5.6 15A8 8 0 0018.4 15M18.4 9A8 8 0 005.6 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        <span className="text-sm font-semibold text-gray-800">Recupera attestati da export Fluent Forms</span>
        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" className={`ml-auto text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>

      {open && (
        <div className="px-5 pb-5 pt-1 border-t border-gray-100 space-y-4">
          <p className="text-xs text-gray-400">
            Carica l&apos;export CSV del questionario. Il file viene letto solo nel browser e non viene salvato.
            Vengono proposte solo le richieste di attestato che non risultano già emesse per lo stesso corso e la stessa email.
          </p>

          <div className="flex items-end gap-4 flex-wrap">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Export CSV</label>
              <input type="file" accept=".csv,text/csv" disabled={caricando || generando}
                onChange={e => handleFile(e.target.files?.[0])}
                className="text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Solo risposte dal</label>
              <input type="date" value={dal} onChange={e => setDal(e.target.value)} disabled={generando}
                className="text-sm border border-gray-200 rounded-[7px] px-3 py-1.5 focus:outline-none focus:border-[#d64b55]" />
            </div>
          </div>

          {caricando && <p className="text-sm text-gray-500">Lettura del file e ricerca dei corsi…</p>}
          {errore && <p className="text-sm text-red-600 bg-red-50 px-3 py-2 rounded-[7px]">{errore}</p>}

          {richieste.length > 0 && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                {[
                  ['Richieste', conteggi.totale],
                  ['Già emessi', conteggi.emessi],
                  ['Doppioni', conteggi.doppioni],
                  ['Corso da scegliere', conteggi.senzaCorso],
                  ['Da generare', conteggi.daGenerare],
                ].map(([l, v]) => (
                  <div key={l as string} className="rounded-[8px] bg-gray-50 px-3 py-2">
                    <div className="text-lg font-semibold text-gray-900">{v}</div>
                    <div className="text-xs text-gray-500">{l}</div>
                  </div>
                ))}
              </div>

              {gruppiDaScegliere.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold text-gray-800 mb-2">Corsi da abbinare ({gruppiDaScegliere.length})</h4>
                  <p className="text-xs text-gray-400 mb-2">Risposte arrivate senza corso. Scegli l&apos;edizione giusta; quelle senza scelta non vengono generate.</p>
                  <div className="space-y-2">
                    {gruppiDaScegliere.map(([k, { esempio, n }]) => {
                      const lista = candidati[k] ?? []
                      return (
                        <div key={k} className="rounded-[8px] border border-gray-100 px-3 py-2">
                          <div className="text-sm text-gray-800">
                            <span className="font-medium">{esempio.titolo}</span>
                            <span className="text-gray-400"> · {esempio.formatore} · {esempio.scuola} · {n} richieste</span>
                          </div>
                          {lista.length === 0 ? (
                            <p className="text-xs text-amber-700 mt-1">Nessun corso trovato con questo titolo e formatore: usa la generazione manuale.</p>
                          ) : (
                            <select
                              value={sceltaCorso[k] ?? ''}
                              disabled={generando}
                              onChange={e => setSceltaCorso(s => ({ ...s, [k]: e.target.value }))}
                              className="mt-1 w-full text-sm border border-gray-200 rounded-[7px] px-2 py-1.5 focus:outline-none focus:border-[#d64b55]"
                            >
                              <option value="">Non generare</option>
                              {lista.map(c => (
                                <option key={c.id} value={c.id}>
                                  {c.title} — {c.school_name}{c.ultima_sessione ? ` — ultima sessione ${c.ultima_sessione.split('-').reverse().join('/')}` : ''}{c.scuola_coincide ? '' : ' (altra scuola)'}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              <div>
                <h4 className="text-sm font-semibold text-gray-800 mb-2">Da generare</h4>
                <div className="max-h-80 overflow-y-auto rounded-[8px] border border-gray-100">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50 text-xs text-gray-500 uppercase">
                        <th className="px-3 py-2 w-8"></th>
                        <th className="text-left px-3 py-2">Risposta</th>
                        <th className="text-left px-3 py-2">Partecipante</th>
                        <th className="text-left px-3 py-2">Corso</th>
                        <th className="text-left px-3 py-2">Esito</th>
                      </tr>
                    </thead>
                    <tbody>
                      {righe.filter(r => r.stato === 'da_generare').map(r => {
                        const esito = esiti[r.entryId]
                        return (
                          <tr key={r.entryId} className="border-t border-gray-50">
                            <td className="px-3 py-1.5">
                              <input type="checkbox" disabled={generando || !!esito}
                                checked={!esclusi.has(r.entryId)}
                                onChange={e => setEsclusi(s => {
                                  const n = new Set(s)
                                  if (e.target.checked) n.delete(r.entryId); else n.add(r.entryId)
                                  return n
                                })} />
                            </td>
                            <td className="px-3 py-1.5 text-gray-500">#{r.entryId} · {r.inviatoIl.substring(0, 10).split('-').reverse().join('/')}</td>
                            <td className="px-3 py-1.5">{r.nome} {r.cognome}<div className="text-xs text-gray-400">{r.email}</div></td>
                            <td className="px-3 py-1.5 text-gray-600">{r.titolo}<div className="text-xs text-gray-400">{r.scuola}</div></td>
                            <td className="px-3 py-1.5 text-xs">
                              {!esito ? <span className="text-gray-400">—</span>
                                : esito.stato === 'ok' ? <span className="text-green-700">Inviato</span>
                                : esito.stato === 'email_non_inviata' ? <span className="text-amber-700">Generato, email non inviata</span>
                                : <span className="text-red-600">Errore: {esito.messaggio}</span>}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {Object.keys(esiti).length > 0 && (
                <p className="text-sm text-gray-700">
                  Inviati {nOk}{nEmail > 0 ? `, generati senza email ${nEmail}` : ''}{nErr > 0 ? `, errori ${nErr}` : ''}.
                  {nEmail > 0 && ' Gli attestati senza email si reinviano dall’elenco qui sotto.'}
                </p>
              )}

              <div className="flex justify-end items-center gap-3">
                {confermaAperta ? (
                  <>
                    <span className="text-sm text-gray-700">Verranno generati {daGenerare.length} attestati e inviate {daGenerare.length} email. L&apos;invio non si può annullare.</span>
                    <button type="button" onClick={() => setConfermaAperta(false)}
                      className="text-sm px-4 py-2 rounded-[7px] border border-gray-200 text-gray-600 hover:bg-gray-50">Annulla</button>
                    <button type="button" onClick={generaTutti}
                      className="text-sm font-semibold px-5 py-2 rounded-[7px] text-white" style={{ backgroundColor: COLOR }}>Conferma e invia</button>
                  </>
                ) : (
                  <button type="button" disabled={generando || daGenerare.length === 0} onClick={() => setConfermaAperta(true)}
                    className="text-sm font-semibold px-5 py-2 rounded-[7px] text-white disabled:opacity-50" style={{ backgroundColor: COLOR }}>
                    {generando ? `Generazione in corso… (${Object.keys(esiti).length})` : `Genera ${daGenerare.length} attestati`}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
