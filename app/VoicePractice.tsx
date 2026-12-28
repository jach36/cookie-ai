'use client'
import { useEffect, useRef, useState } from 'react'
import type { Device } from '@twilio/voice-sdk'

type Recognition = {
  start(): void; abort(): void; lang: string
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onend: () => void; onerror: () => void
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}

type PracticeReply = { tools?: string[]; session?: string; reply?: string; end?: boolean; waiting?: boolean; source?: string }
type Engine = 'classic' | 'native' | 'structured'
async function post<T = PracticeReply>(body: object): Promise<T> {
  const res = await fetch('/practice', {
    method: 'POST', headers: { 'Content-Type':'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(40000),
  })
  if (!res.ok) throw new Error('Practice unavailable')
  return res.json() as Promise<T>
}

export default function VoicePractice() {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [engine, setEngine] = useState<Engine>('structured')
  const [text, setText] = useState('')
  const [reply, setReply] = useState('Try “How many cookies come in a 20 dollar bag?”')
  const [status, setStatus] = useState('Ready')
  const [busy, setBusy] = useState(false)
  const [paid, setPaid] = useState(false)
  const [speak, setSpeak] = useState(false)
  const [listening, setListening] = useState(false)
  const mic = useRef<Recognition | null>(null)
  const session = useRef<string | undefined>(undefined)
  const device = useRef<Device | null>(null)
  const generation = useRef(0)

  useEffect(() => {
    const activeGeneration = generation
    void post<{enabled:boolean}>({ op:'status' }).then(r => setEnabled(r.enabled)).catch(() => {})
    return () => {
      activeGeneration.current++
      mic.current?.abort()
      device.current?.destroy()
      window.speechSynthesis?.cancel()
    }
  }, [])

  function reset() {
    generation.current++
    mic.current?.abort()
    window.speechSynthesis?.cancel()
    if (session.current) void post({ op:'end', session:session.current }).catch(() => {})
    session.current = undefined
    setText(''); setBusy(false); setStatus('Ready'); setReply('How can I help?')
  }

  async function ask(message: string) {
    if (!message.trim()) return
    const n = ++generation.current
    setBusy(true); setText(''); setStatus('Cookie is thinking…')
    window.speechSynthesis?.cancel()
    try {
      let input: string | undefined = message
      while (generation.current === n) {
        const r = await post({ session:session.current, text:input, engine})
        if (generation.current !== n) return
        session.current = r.end ? undefined : r.session
        if (r.reply) {
          setReply(r.reply)
          if (speak && window.speechSynthesis) window.speechSynthesis.speak(new SpeechSynthesisUtterance(r.reply))
        }
        if (!r.waiting) {
          const tools = r.tools?.join(', ')
          const sourceLabels: Record<string, string> = {
            FAST_PATH: 'Fast path · Rule-based',
            CONTEXT: 'Context · Conversation memory',
            OLLAMA: 'AI · Ollama',
            FALLBACK: 'Fallback · AI unavailable',
            NATIVE_FALLBACK: 'Native agent · Fallback',
            NATIVE: 'Native agent'
          }

          setStatus(
            tools
              ? 'Tools used · ' + tools
              : sourceLabels[r.source ?? ''] ?? 'Ready'
          )
          break
        }
        setStatus('Waiting for the counter…')
        input = undefined
        await new Promise(resolve => setTimeout(resolve, 1800))
      }
    } catch {
      if (generation.current === n) setStatus('Could not reach Cookie. Reset and try again.')
    } finally {
      if (generation.current === n) setBusy(false)
    }
  }

  function listen() {
    const w = window as SpeechWindow
    const Recognizer = w.SpeechRecognition ?? w.webkitSpeechRecognition
    if (!Recognizer) return setStatus('Microphone recognition unavailable. Type your question instead.')
    window.speechSynthesis?.cancel()
    const recognition = new Recognizer()
    mic.current = recognition
    recognition.lang = 'en-US'
    recognition.onresult = event => setText(event.results[0][0].transcript)
    recognition.onend = () => setListening(false)
    recognition.onerror = () => setStatus('Could not hear you. Check microphone access or type instead.')
    setListening(true)
    recognition.start()
  }

  async function call() {
    if (!window.confirm('Start a billed Twilio browser call? Voice and speech charges apply.')) return
    reset()
    const n = generation.current
    setPaid(true); setStatus('Connecting to Twilio…')
    function stop(message: string) {
      if (generation.current !== n) return
      generation.current++
      const active = device.current
      device.current = null
      active?.destroy()
      setPaid(false); setStatus(message)
    }
    try {
      const { Device } = await import('@twilio/voice-sdk')
      const { token, ticket } = await post<{token:string; ticket:string}>({ op:'token' })
      if (generation.current !== n) return
      const client = new Device(token)
      device.current = client
      client.on('error', () => stop('Twilio connection failed.'))
      const connection = await client.connect({ params: { CookieTicket:ticket } })
      connection.on('accept', () => setStatus('Twilio call active · billed'))
      connection.on('error', () => stop('Call failed.'))
      for (const event of ['disconnect','cancel','reject']) connection.on(event, () => stop('Call ended.'))
    } catch { stop('Call failed. Check the SDK setup and microphone permission.') }
  }

  if (enabled === null) return null
  return <details className="practice">
    <summary>Practice with Cookie · No Twilio charges</summary>
    <p>Uses the local AI and demo counter. Your browser may send speech to its own provider. Use sample data only.</p>
    <label>
      AI Engine · Local practice only

      <select
        value={engine}
        disabled={busy || paid || listening}
        onChange={e => {
          reset()
          setEngine(e.target.value as Engine)
        }}
      >
        <option value="classic">
          Classic — Original Agent
        </option>

        <option value="native">
          Native — AI Tool Calling
        </option>

        <option value="structured">
          Structured — Phase 4
        </option>
      </select>
    </label>
    <blockquote aria-live="polite">{reply}</blockquote>
    <form onSubmit={e => { e.preventDefault(); void ask(text) }}>
      <input aria-label="Question for Cookie" placeholder="Ask Cookie…" value={text}
        onChange={e => setText(e.target.value)} disabled={busy || paid || listening} maxLength={260} />
      <button type="button" className="neutral" disabled={busy || paid || listening} onClick={listen}>{listening?'Listening…':'Dictate'}</button>
      <button disabled={!text.trim() || busy || paid || listening}>Send</button>
    </form>
    <label><input type="checkbox" checked={speak} onChange={e=>setSpeak(e.target.checked)} /> Read replies aloud</label>
    <p role="status">{status}</p>
    <button className="neutral" disabled={paid} onClick={reset}>Reset practice</button>
    {paid ? <button className="reject" onClick={() => {
      generation.current++; device.current?.destroy(); device.current=null; setPaid(false); setStatus('Call ended.')
    }}>Hang up</button> : enabled ?
      <button disabled={busy || listening} onClick={call}>Twilio test call · billed</button> :
      <p>Twilio SDK calls are disabled.</p>}
  </details>
}
