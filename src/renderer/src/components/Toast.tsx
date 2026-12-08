import { useCallback, useEffect, useRef, useState } from 'react'
import Icon from './Icon'

export interface ToastData {
  text: string
  tone?: 'error'
  actions?: { label: string; run: () => void }[]
  ms?: number
}

/** Most messages that can wait behind an error. When full, the oldest non-error one is dropped. */
const MAX_WAITING = 4

const same = (a: ToastData, b: ToastData) => a.text === b.text && a.tone === b.tone

export function useToast() {
  const [toast, setToast] = useState<ToastData | null>(null)
  const cur = useRef<ToastData | null>(null)
  const waiting = useRef<ToastData[]>([])
  const timer = useRef<number>()

  // Put one message on screen. Errors stay until closed; others hide on their own, then the next in line shows.
  const put = useCallback((t: ToastData | null) => {
    window.clearTimeout(timer.current)
    cur.current = t
    setToast(t)
    if (t && t.tone !== 'error')
      timer.current = window.setTimeout(
        () => put(waiting.current.shift() ?? null),
        t.ms ?? (t.actions ? 7000 : 2600),
      )
  }, [])

  /** Close the current message and show the next one waiting, if any. */
  const hide = useCallback(() => put(waiting.current.shift() ?? null), [put])

  const show = useCallback(
    (text: string, o: Partial<ToastData> = {}) => {
      const t: ToastData = { text, tone: o.tone, actions: o.actions, ms: o.ms }
      const now = cur.current
      if (now?.tone === 'error') {
        // an error stays until the user closes it: everything else waits in line
        if (same(now, t) || waiting.current.some((w) => same(w, t))) return
        waiting.current.push(t)
        if (waiting.current.length > MAX_WAITING) {
          const i = waiting.current.findIndex((w) => w.tone !== 'error')
          waiting.current.splice(i >= 0 ? i : 0, 1)
        }
        return
      }
      put(t)
    },
    [put],
  )

  useEffect(() => () => window.clearTimeout(timer.current), [])
  return { toast, show, hide }
}

export function Toast({ t, onClose }: { t: ToastData | null; onClose: () => void }) {
  // remember the last toast so it can fade out for a moment after it is hidden
  const [shown, setShown] = useState<ToastData | null>(t)
  useEffect(() => {
    if (t) {
      setShown(t)
      return
    }
    const id = window.setTimeout(() => setShown(null), 140)
    return () => window.clearTimeout(id)
  }, [t])
  const cur = t ?? shown
  if (!cur) return null
  const err = cur.tone === 'error'
  return (
    <div
      className={`toast${err ? ' error' : ''}${t ? '' : ' out'}`}
      role={err ? 'alert' : 'status'}
    >
      <span>{cur.text}</span>
      {cur.actions?.map((a) => (
        <button
          key={a.label}
          onClick={() => {
            a.run()
            onClose()
          }}
        >
          {a.label}
        </button>
      ))}
      {err && (
        <button
          className="toast-x"
          onClick={onClose}
          title="Close"
          aria-label="Close message"
        >
          <Icon name="close" />
        </button>
      )}
    </div>
  )
}