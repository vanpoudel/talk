import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Script } from '../db'
import { deckCards } from '../cards'
import { type Command, type Message, type Status, channel } from '../link'
import { formatClock } from '../speed'
import { Icon } from './Icon'

/**
 * Main-screen remote for two-screen mode. The prompter (or cue cards) runs in its own
 * window on the Elgato Prompter or any second monitor, and this panel drives it.
 */
export function Remote({
  script,
  placed,
  onReopen,
  onClose,
}: {
  script: Script
  placed: string | null
  onReopen: () => void
  onClose: () => void
}) {
  const isIdeas = script.mode === 'ideas'
  const isCards = script.mode === 'cards' || isIdeas
  const cards = useMemo(() => (isCards ? deckCards(script) : []), [isCards, script])
  const [status, setStatus] = useState<Status | null>(null)
  const [lost, setLost] = useState(false)
  const bc = useRef<BroadcastChannel | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)

  const send = useCallback((cmd: Command) => {
    bc.current?.postMessage({ from: 'remote', cmd } satisfies Message)
  }, [])

  useEffect(() => {
    const ch = channel()
    bc.current = ch
    if (!ch) return
    ch.onmessage = (e: MessageEvent<Message>) => {
      const m = e.data
      if (m.from !== 'display') return
      if ('bye' in m) {
        setLost(true)
        setStatus(null)
      } else if (m.status.scriptId === script.id) {
        setLost(false)
        setStatus(m.status)
      }
    }
    const ping = window.setInterval(() => send({ type: 'hello' }), 1000)
    send({ type: 'hello' })
    return () => {
      window.clearInterval(ping)
      ch.close()
      bc.current = null
    }
  }, [script.id, send])

  useEffect(() => {
    const el = previewRef.current
    if (el && status && !isCards) el.scrollTop = status.progress * (el.scrollHeight - el.clientHeight)
  }, [status, isCards])

  const stop = useCallback(() => {
    send({ type: 'close' })
    onClose()
  }, [send, onClose])

  // The keyboard on the main screen drives the second screen.
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, select, textarea')) return
      const k = e.key
      let cmd: Command | null = null
      if (isCards) {
        if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) cmd = { type: 'card', delta: 1 }
        else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) cmd = { type: 'card', delta: -1 }
        else if (k === 'Home') cmd = { type: 'goto', index: 0 }
        else if (/^[1-9]$/.test(k)) cmd = { type: 'goto', index: Number(k) - 1 }
      } else {
        if (k === ' ' || k === 'Enter' || k === 'k') cmd = { type: 'toggle' }
        else if (k === 'ArrowUp') cmd = { type: 'speed', delta: 1 }
        else if (k === 'ArrowDown') cmd = { type: 'speed', delta: -1 }
        else if (k === 'ArrowLeft' || k === 'PageUp') cmd = { type: 'nudge', lines: -2 }
        else if (k === 'ArrowRight' || k === 'PageDown') cmd = { type: 'nudge', lines: 2 }
        else if (k === 'r' || k === 'Home') cmd = { type: 'restart' }
      }
      if (k === '+' || k === '=') cmd = { type: 'size', delta: 1 }
      if (k === '-') cmd = { type: 'size', delta: -1 }
      if (cmd) {
        e.preventDefault()
        send(cmd)
      } else if (k === 'm' && status) {
        send({ type: 'settings', patch: { mirror: !status.settings.mirror } })
      } else if (k === 'Escape') {
        stop()
      }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [send, status, isCards, stop])

  // Mouse wheel or trackpad on this screen moves the prompter: scroll down to skip
  // ahead, up to go back. It keeps scrolling at its speed from the new place.
  const wheelLock = useRef(0)
  useEffect(() => {
    const fn = (e: WheelEvent) => {
      if ((e.target as HTMLElement)?.closest('input, select, textarea')) return
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      if (!dy) return
      e.preventDefault()
      if (isCards) {
        if (Math.abs(dy) < 25) return
        const now = Date.now()
        if (now < wheelLock.current) return
        wheelLock.current = now + 550
        send({ type: 'card', delta: dy > 0 ? 1 : -1 })
      } else {
        send({ type: 'nudge', lines: dy / 70 })
      }
    }
    window.addEventListener('wheel', fn, { passive: false })
    return () => window.removeEventListener('wheel', fn)
  }, [send, isCards])

  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    if (isCards) send({ type: 'goto', index: Math.round(ratio * Math.max(0, cards.length - 1)) })
    else send({ type: 'seek', ratio })
  }

  const s = status?.settings
  const connected = !!status
  const ci = status?.card?.index ?? 0
  const current = cards[ci]
  const upNext = cards[ci + 1]

  const stateText = connected
    ? isCards
      ? `${isIdeas ? 'Idea' : 'Card'} ${ci + 1} of ${cards.length}`
      : status!.playing
        ? 'Scrolling'
        : status!.ended
          ? 'Finished'
          : 'Ready'
    : lost
      ? 'Prompter window closed'
      : 'Waiting for the prompter window'

  return (
    <div className="remote">
      <div className="remote__card">
        <header className="remote__head">
          <div className="remote__titles">
            <div className="remote__kicker">
              <span className={`live-dot ${connected ? 'is-on' : ''}`} />
              {stateText}
            </div>
            <h2 className="truncate">{script.title || 'Untitled'}</h2>
          </div>
          <button className="btn btn--ghost btn--sm" onClick={stop} title="Close the prompter window (Esc)">
            End session
          </button>
        </header>

        {!connected && (
          <div className="remote__help">
            <p>
              {lost ? (
                'Open it again whenever you’re ready.'
              ) : placed ? (
                <>
                  The prompter window opened on <b>{placed}</b>. Click anywhere on it once to make it full screen.
                </>
              ) : (
                <>
                  Drag the new window onto your Elgato Prompter (it appears as a second monitor), then click anywhere on
                  it once to make it full screen.
                </>
              )}
            </p>
            <p className="remote__small">No window? Allow pop-ups for this site and try again.</p>
            <button className="btn btn--sm" onClick={onReopen}>
              <Icon name="screen" size={15} /> Open prompter window
            </button>
          </div>
        )}

        {isCards ? (
          <div className="remote__cards">
            <div className="remote__now">
              <span className="remote__label">On screen</span>
              <h3>{current?.title || (current ? `Card ${ci + 1}` : 'No cards')}</h3>
              {current && current.bullets.length > 0 && (
                <ul>
                  {current.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="remote__upnext">
              <span className="remote__label">Next</span>
              <p>{upNext ? upNext.title || `Card ${ci + 2}` : 'Last card'}</p>
            </div>
          </div>
        ) : (
          <div className="remote__preview" ref={previewRef} aria-hidden="true">
            <div className="remote__preview-text">{script.body}</div>
          </div>
        )}

        <div className="remote__scrub" onPointerDown={seek} role="slider" aria-label="Position" aria-valuenow={Math.round((status?.progress ?? 0) * 100)}>
          <div className="remote__scrub-fill" style={{ transform: `scaleX(${status?.progress ?? 0})` }} />
        </div>
        <div className="remote__time">
          <span>{isCards ? `${connected ? ci + 1 : 0} / ${cards.length} ${isIdeas ? 'ideas' : 'cards'}` : `${Math.round((status?.progress ?? 0) * 100)}%`}</span>
          <span>{!isCards && status ? `${formatClock(status.secondsLeft)} left` : ''}</span>
        </div>
        {connected && (
          <p className="remote__small remote__hint">
            {isCards
              ? isIdeas ? 'Scroll with your mouse to move between ideas.' : 'Scroll with your mouse to move between cards.'
              : 'Scroll with your mouse to skip ahead or go back. It keeps rolling from there.'}
          </p>
        )}

        <div className="remote__controls">
          {isCards ? (
            <>
              <button className="btn btn--ghost remote__big" onClick={() => send({ type: 'card', delta: -1 })} disabled={!connected || ci === 0}>
                <Icon name="back" size={18} /> Previous
              </button>
              <button className="btn remote__big" onClick={() => send({ type: 'card', delta: 1 })} disabled={!connected || ci >= cards.length - 1}>
                Next
                <span style={{ display: 'inline-flex', transform: 'scaleX(-1)' }}>
                  <Icon name="back" size={18} />
                </span>
              </button>
            </>
          ) : (
            <>
              <div className="stepper-row">
                <span className="stepper-row__label">Speed</span>
                <button className="icon-btn icon-btn--box" onClick={() => send({ type: 'speed', delta: -1 })} aria-label="Slower" disabled={!connected}>
                  <Icon name="minus" size={16} />
                </button>
                <b>{s?.speed ?? '–'}</b>
                <button className="icon-btn icon-btn--box" onClick={() => send({ type: 'speed', delta: 1 })} aria-label="Faster" disabled={!connected}>
                  <Icon name="plus" size={16} />
                </button>
              </div>
              <button
                className="btn remote__play"
                onClick={() => send({ type: 'toggle' })}
                disabled={!connected}
                aria-label={status?.playing ? 'Pause' : 'Play'}
              >
                <Icon name={status?.playing ? 'pause' : 'play'} size={18} />
                {status?.playing ? 'Pause' : 'Play'}
              </button>
            </>
          )}
          <div className="stepper-row">
            <span className="stepper-row__label">Text</span>
            <button className="icon-btn icon-btn--box" onClick={() => send({ type: 'size', delta: -1 })} aria-label="Smaller text" disabled={!connected}>
              <Icon name="minus" size={16} />
            </button>
            <b>{isCards ? `${Math.round((s?.cardScale ?? 1) * 100)}%` : `${s?.fontSize ?? '–'}`}</b>
            <button className="icon-btn icon-btn--box" onClick={() => send({ type: 'size', delta: 1 })} aria-label="Bigger text" disabled={!connected}>
              <Icon name="plus" size={16} />
            </button>
          </div>
        </div>

        <div className="remote__tools">
          {!isCards && (
            <>
              <button className="chip-btn" onClick={() => send({ type: 'nudge', lines: -3 })} disabled={!connected}>
                Back a bit
              </button>
              <button className="chip-btn" onClick={() => send({ type: 'restart' })} disabled={!connected}>
                From the top
              </button>
            </>
          )}
          {isCards && (
            <button className="chip-btn" onClick={() => send({ type: 'goto', index: 0 })} disabled={!connected}>
              First card
            </button>
          )}
          <button
            className={`chip-btn ${s?.mirror ? 'is-on' : ''}`}
            onClick={() => s && send({ type: 'settings', patch: { mirror: !s.mirror } })}
            disabled={!connected}
            title="The Elgato Prompter flips the image itself, so leave this off for it"
          >
            Mirror: {s?.mirror ? 'on' : 'off'}
          </button>
          <button
            className="chip-btn"
            onClick={() => s && send({ type: 'settings', patch: { theme: s.theme === 'night' ? 'paper' : 'night' } })}
            disabled={!connected}
          >
            Background: {s?.theme === 'paper' ? 'white' : 'black'}
          </button>
        </div>

        <p className="remote__keys">
          {isCards ? (
            <>
              Keyboard: <b>← →</b> or <b>Space</b> change card · <b>1–9</b> jump · <b>+ −</b> text size · <b>Esc</b> end
            </>
          ) : (
            <>
              Keyboard: <b>Space</b> play · <b>↑ ↓</b> speed · <b>+ −</b> size · <b>← →</b> jump · <b>Esc</b> end
            </>
          )}
        </p>
      </div>
    </div>
  )
}
