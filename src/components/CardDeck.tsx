import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type PrompterSettings, type Script, loadSettings, saveSettings } from '../db'
import { deckCards } from '../cards'
import { type Command, type Message, channel } from '../link'
import { formatClock } from '../speed'
import { Icon } from './Icon'

const SCALE_MIN = 0.6
const SCALE_MAX = 1.8

/**
 * Cue cards for freestyle recording: one card at a time, a title and a few bullet points.
 * Next / previous with the arrow keys, Page Up/Down (presentation clickers), Space,
 * the mouse wheel, a click on either half of the screen, or a swipe.
 */
export function CardDeck({ script, onExit, linked = false }: { script: Script; onExit: () => void; linked?: boolean }) {
  const isIdeas = script.mode === 'ideas'
  const cards = useMemo(() => deckCards(script), [script])
  const listRef = useRef<HTMLOListElement>(null)
  const [index, setIndex] = useState(0)
  const [dir, setDir] = useState<1 | -1>(1)
  const [settings, setSettings] = useState<PrompterSettings>(loadSettings)
  const [chrome, setChrome] = useState(true)
  const [elapsed, setElapsed] = useState(0)
  const startedAt = useRef(Date.now())
  const total = cards.length
  const card = cards[index]
  const next = cards[index + 1]

  const update = useCallback((patch: Partial<PrompterSettings>) => {
    setSettings((s) => {
      const n = { ...s, ...patch }
      saveSettings(n)
      return n
    })
  }, [])

  const go = useCallback(
    (delta: number) => {
      setIndex((i) => {
        const n = Math.max(0, Math.min(total - 1, i + delta))
        if (n !== i) setDir(delta > 0 ? 1 : -1)
        return n
      })
    },
    [total],
  )

  const goto = useCallback(
    (n: number) => {
      setIndex((i) => {
        const t = Math.max(0, Math.min(total - 1, n))
        if (t !== i) setDir(t > i ? 1 : -1)
        return t
      })
    },
    [total],
  )

  const size = useCallback(
    (delta: number) => {
      update({ cardScale: Math.round(Math.max(SCALE_MIN, Math.min(SCALE_MAX, settingsRef.current.cardScale + delta * 0.1)) * 10) / 10 })
    },
    [update],
  )
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  const exit = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    if (linked) window.close()
    onExit()
  }, [linked, onExit])

  const fsSupported = !!document.documentElement.requestFullscreen
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    else document.documentElement.requestFullscreen().catch(() => {})
  }

  // Recording clock.
  useEffect(() => {
    const t = window.setInterval(() => setElapsed((Date.now() - startedAt.current) / 1000), 1000)
    return () => window.clearInterval(t)
  }, [])

  // Controls fade away after a moment of stillness.
  const hide = useRef(0)
  const wake = useCallback(() => {
    setChrome(true)
    window.clearTimeout(hide.current)
    hide.current = window.setTimeout(() => setChrome(false), 2500)
  }, [])
  useEffect(() => {
    wake()
    return () => window.clearTimeout(hide.current)
  }, [wake])

  // Keyboard and presentation clickers.
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, select, textarea')) return
      const k = e.key
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n'].includes(k)) {
        e.preventDefault()
        go(1)
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(k)) {
        e.preventDefault()
        go(-1)
      } else if (k === 'Home') goto(0)
      else if (k === 'End') goto(total - 1)
      else if (k === '+' || k === '=') size(1)
      else if (k === '-' || k === '_') size(-1)
      else if (k === 'm') update({ mirror: !settingsRef.current.mirror })
      else if (k === 't') update({ theme: settingsRef.current.theme === 'night' ? 'paper' : 'night' })
      else if (k === 'f') toggleFullscreen()
      else if (k === 'Escape' && !document.fullscreenElement) exit()
      else if (/^[1-9]$/.test(k)) goto(Number(k) - 1)
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go, goto, size, update, exit, total])

  // Mouse wheel / trackpad: one card per gesture.
  const wheelLock = useRef(0)
  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaY) < 25) return
    const now = Date.now()
    if (now < wheelLock.current) return
    wheelLock.current = now + 550
    go(e.deltaY > 0 ? 1 : -1)
  }

  // Click either half, or swipe.
  const down = useRef<{ x: number; y: number } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    // On the second screen, the first click fills the screen (no box over the text).
    if (linked && !document.fullscreenElement && fsSupported) {
      document.documentElement.requestFullscreen().catch(() => {})
      down.current = null
      return
    }
    down.current = { x: e.clientX, y: e.clientY }
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const d = down.current
    down.current = null
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1)
    else if (Math.hypot(dx, dy) < 8) go(e.clientX > window.innerWidth / 2 ? 1 : -1)
  }

  // Keep the screen awake and lock page scroll.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    navigator.wakeLock
      ?.request('screen')
      .then((l) => (lock = l))
      .catch(() => {})
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      lock?.release().catch(() => {})
      document.body.style.overflow = prev
    }
  }, [])

  // ---- two-screen link (Elgato Prompter) ----
  const bc = useRef<BroadcastChannel | null>(null)
  const handlers = useRef<(c: Command) => void>(() => {})
  handlers.current = (c) => {
    if (c.type === 'card') go(c.delta)
    else if (c.type === 'goto') goto(c.index)
    else if (c.type === 'size') size(c.delta)
    else if (c.type === 'settings') update(c.patch)
    else if (c.type === 'restart') goto(0)
    else if (c.type === 'close') window.close()
    else if (c.type === 'hello') sendStatus()
  }
  const sendStatus = () => {
    const msg: Message = {
      from: 'display',
      status: {
        scriptId: script.id,
        playing: false,
        ended: index === total - 1,
        count: null,
        progress: total > 1 ? index / (total - 1) : 1,
        secondsLeft: 0,
        settings: settingsRef.current,
        card: { index, total },
      },
    }
    bc.current?.postMessage(msg)
  }
  useEffect(() => {
    if (!linked) return
    const ch = channel()
    bc.current = ch
    if (!ch) return
    ch.onmessage = (e: MessageEvent<Message>) => {
      if (e.data.from === 'remote') handlers.current(e.data.cmd)
    }
    const bye = () => ch.postMessage({ from: 'display', bye: true } satisfies Message)
    window.addEventListener('pagehide', bye)
    return () => {
      bye()
      window.removeEventListener('pagehide', bye)
      ch.close()
      bc.current = null
    }
  }, [linked])
  useEffect(() => {
    if (linked) sendStatus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, index, settings])

  useEffect(() => {
    if (!isIdeas) return
    listRef.current?.querySelector<HTMLElement>(`[data-i="${index}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [isIdeas, index])

  const flip = `scale(${settings.mirror ? -1 : 1}, ${settings.flipVertical ? -1 : 1})`

  return (
    <div
      className={`deck theme-${settings.theme} ${chrome ? '' : 'is-quiet'} ${linked ? 'is-linked' : ''}`}
      style={{ ['--card-scale' as string]: settings.cardScale }}
      onPointerMove={wake}
    >
      <div
        className="deck__stage"
        style={{ transform: flip }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
      >
        {isIdeas && cards.length > 0 ? (
          <ol className="deck__ideas" ref={listRef}>
            {cards.map((c, i) => (
              <li key={i} className={i === index ? 'is-on' : i < index ? 'is-past' : ''} data-i={i}>
                <span className="deck__ideas-num">{i + 1}</span>
                <span>{c.title}</span>
              </li>
            ))}
          </ol>
        ) : card ? (
          <article key={index} className={`deck__card ${dir > 0 ? 'from-right' : 'from-left'}`}>
            {card.title && <h1 className="deck__title">{card.title}</h1>}
            {card.bullets.length > 0 && (
              <ul className="deck__bullets">
                {card.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            )}
          </article>
        ) : (
          <div className="deck__card deck__empty">
            <h1 className="deck__title">{isIdeas ? 'No ideas yet' : 'No cards yet'}</h1>
            <p>{isIdeas ? 'Add one idea per line, then come back.' : 'Add a card with a title and a few points, then come back.'}</p>
          </div>
        )}

        <footer className="deck__foot">
          <div className="deck__progress">
            {total > 0 && (
              <span className="deck__num">
                {index + 1}
                <span> / {total}</span>
              </span>
            )}
          <div className="deck__dots" aria-hidden="true">
            {cards.map((_, i) => (
              <span key={i} className={i === index ? 'is-on' : i < index ? 'is-past' : ''} />
            ))}
          </div>
          </div>
          <div className="deck__next">{next ? <>Next: {next.title || `Card ${index + 2}`}</> : total ? 'Last card' : ''}</div>
        </footer>
      </div>

      <div className="deck__top">
        <button className="p-btn" onClick={exit} aria-label="Back to scripts" title="Back (Esc)">
          <Icon name="back" />
        </button>
        <div className="deck__name truncate">{script.title || (isIdeas ? 'Ideas' : 'Untitled cards')}</div>
        <button className="deck__clock" onClick={() => (startedAt.current = Date.now(), setElapsed(0))} title="Recording time. Click to reset.">
          {formatClock(elapsed)}
        </button>
      </div>


      <div className="dock deck__dock" onPointerDown={(e) => e.stopPropagation()}>
        <button className="p-btn" onClick={() => go(-1)} disabled={index === 0} aria-label="Previous card" title="Previous (←)">
          <Icon name="back" />
        </button>
        <div className="deck__count">
          <b>
            {total ? index + 1 : 0} / {total}
          </b>
          <small>{isIdeas ? 'idea' : 'card'}</small>
        </div>
        <button className="p-btn" onClick={() => go(1)} disabled={index >= total - 1} aria-label="Next card" title="Next (→)">
          <span style={{ display: 'inline-flex', transform: 'scaleX(-1)' }}>
            <Icon name="back" />
          </span>
        </button>
        <span className="dock__sep" />
        <button className="p-btn" onClick={() => size(-1)} aria-label="Smaller text" title="Smaller (−)">
          <span className="aa aa--sm">A</span>
        </button>
        <button className="p-btn" onClick={() => size(1)} aria-label="Bigger text" title="Bigger (+)">
          <span className="aa aa--lg">A</span>
        </button>
        <span className="dock__sep" />
        <button
          className={`p-btn ${settings.mirror ? 'is-on' : ''}`}
          onClick={() => update({ mirror: !settings.mirror })}
          aria-pressed={settings.mirror}
          aria-label="Mirror"
          title="Mirror for glass rigs (M). Leave off for the Elgato Prompter."
        >
          <Icon name="mirror" />
        </button>
        <button
          className="p-btn"
          onClick={() => update({ theme: settings.theme === 'night' ? 'paper' : 'night' })}
          aria-label="Switch black or white background"
          title="Black or white background (T)"
        >
          <span className="theme-dot" />
        </button>
        {fsSupported && (
          <button className="p-btn" onClick={toggleFullscreen} aria-label="Full screen" title="Full screen (F)">
            <Icon name="expand" />
          </button>
        )}
      </div>
    </div>
  )
}
