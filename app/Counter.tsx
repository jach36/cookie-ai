'use client'
import { useCallback, useEffect, useRef, useState } from 'react'

type Card = {
  flavor: string
  requestedQuantity: number
  needsExactCount: boolean
  increment: number
  version: string
  secondsRemaining: number
}
type Answer = { flavor: string; version: string; type: string; quantity?: number }

function FlavorCard({ card, disabled, send }: {
  card: Card; disabled: boolean; send: (answer: Answer) => void
}) {
  const { flavor, version, requestedQuantity, increment, needsExactCount } = card
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? (needsExactCount ? '' : String(requestedQuantity))
  const valid = /^\d+$/.test(value) && Number.isSafeInteger(Number(value))
  const adjust = (n: number) => setDraft(String(Math.max(0, (valid ? Number(value) : 0) + n)))
  const answer = (type: string) => send({ flavor, version, type })
  const editing = draft !== null
  return <article>
    <div className="timer"><span>Stock check</span><strong>{card.secondsRemaining}s left</strong></div>
    <h2>{flavor}</h2>
    <div className="target">{needsExactCount ? 'How many are left?' : <>Requested <b>{requestedQuantity}</b></>}</div>
    <fieldset disabled={disabled || card.secondsRemaining <= 0}>
      <legend>{needsExactCount ? 'Enter exact count to continue' : 'Count on hand'}</legend>
      <div className="stepper">
        <button aria-label={'Subtract ' + increment + ' ' + flavor} onClick={() => adjust(-increment)}>−{increment}</button>
        <input aria-label={flavor + ' count'} inputMode="numeric" value={value}
          onFocus={e => e.target.select()} onChange={e => setDraft(e.target.value)} />
        <button aria-label={'Add ' + increment + ' ' + flavor} onClick={() => adjust(increment)}>+{increment}</button>
      </div>
      {editing || needsExactCount ? <>
        <button disabled={!valid || (!editing && needsExactCount)}
          onClick={() => send({ flavor, version, type:'EXACT', quantity:Number(value) })}>
          Send exact count
        </button>
        {editing && <button className="neutral" onClick={() => setDraft(null)}>Reset</button>}
      </> : <>
        <div className="pair">
          <button onClick={() => answer('CONFIRMED')}>Confirm</button>
          <button className="reject" onClick={() => answer('REJECTED')}>Reject</button>
          <button className="neutral" onClick={() => answer('GREATER_THAN')}>&gt; {requestedQuantity}</button>
          <button className="neutral" disabled={requestedQuantity <= 1} onClick={() => answer('LESS_THAN')}>&lt; {requestedQuantity}</button>
        </div>
        <button className="neutral" onClick={() => setDraft(String(requestedQuantity))}>Enter exact count</button>
      </>}
      <button className="empty" onClick={() => answer('SOLD_OUT')}>Sold out</button>
    </fieldset>
  </article>
}

export default function Counter() {
  const [cards, setCards] = useState<Card[]>([])
  const [message, setMessage] = useState('Connecting…')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [sound, setSound] = useState(false)
  const audio = useRef<AudioContext | null>(null)
  const sending = useRef(false)
  const revision = useRef(0)
  const seen = useRef(new Set<string>())

  const ding = useCallback(() => {
    const a = audio.current
    if (!a) return
    const o = a.createOscillator(), g = a.createGain()
    o.frequency.value = 700
    g.gain.value = .09
    o.connect(g).connect(a.destination)
    o.start()
    o.stop(a.currentTime + .25)
  }, [])

  const sync = useCallback(async (answer?: Answer) => {
    if (sending.current) return
    if (answer) {
      sending.current = true
      setBusy(true)
      setNotice('')
    }
    const n = ++revision.current
    try {
      const response = await fetch('/counter', {
        cache:'no-store', signal:AbortSignal.timeout(8000),
        ...(answer && { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(answer) }),
      })
      if (n !== revision.current) return
      if (response.headers.get('X-Counter-Status') === 'paused') {
        setCards([])
        seen.current.clear()
        setNotice('')
        setMessage('Live counter paused')
        return
      }
      if (response.status === 409) {
        setNotice('The request changed. Review the updated counts.')
        setCards([])
        return
      }
      if (!response.ok) {
        setMessage(response.status === 404 ? 'Sign in as the owner to open the counter.' : 'Unable to load requests. Retrying…')
        setCards([])
        return
      }
      const next: Card[] = await response.json()
      if (n !== revision.current) return
      if (next.some(c => !seen.current.has(c.version))) ding()
      seen.current = new Set(next.map(c => c.version))
      setCards(next)
      setMessage(next.length ? 'Waiting for a count' : 'Ready for calls')
    } catch {
      if (n === revision.current) {
        setMessage('Connection lost. Retrying…')
        if (answer) setNotice('Could not verify your reply. Check the queue before retrying.')
      }
    } finally {
      if (answer) { sending.current = false; setBusy(false) }
    }
  }, [ding])

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      await sync()
      if (active) timer = setTimeout(poll, 1500)
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [sync])

  if (message === 'Live counter paused') return <p role="status">{message}</p>

  return <>
    <div className="toolbar">
      <span role="status">{busy ? 'Sending…' : message}</span>
      <button className="neutral" onClick={() => {
        audio.current ??= new AudioContext()
        void audio.current.resume()
        setSound(true)
        ding()
      }}>{sound ? 'Test chime' : 'Enable chime'}</button>
    </div>
    {notice && <p role="alert">{notice}</p>}
    {cards.length ? <>
      <div className="cards">{cards.map(card =>
        <FlavorCard key={card.flavor + card.version} card={card} disabled={busy} send={sync} />
      )}</div>
      <p>Confirm means enough for the request. Reject means too few. Tap a count to enter the exact number left.</p>
    </> : <p>Keep this screen open. Each requested flavor will appear here.</p>}
  </>
}
