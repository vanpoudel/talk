import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { ThemeToggle } from '../theme'
import { type Script, listScripts } from '../db'
import { parseCards, parseIdeas } from '../cards'

// Records camera and microphone in the browser and writes the file straight to a folder
// on this computer. Nothing is uploaded: the video never leaves the machine.

type Quality = '720' | '1080' | '2160'
const QUALITIES: { id: Quality; label: string; w: number; h: number; mbps: number }[] = [
  { id: '720', label: '720p HD', w: 1280, h: 720, mbps: 8 },
  { id: '1080', label: '1080p Full HD', w: 1920, h: 1080, mbps: 16 },
  { id: '2160', label: '4K (if your camera can)', w: 3840, h: 2160, mbps: 45 },
]

interface Prefs {
  camId: string
  micId: string
  quality: Quality
  fps: 30 | 60
  mirror: boolean
  cleanVoice: boolean
}
const PREFS_KEY = 'talk.recorder'
const NOTES_KEY = 'talk.recorder.notes'
const NOTES_OPEN_KEY = 'talk.recorder.notesOpen'
const SIDE_OPEN_KEY = 'talk.recorder.sideOpen'
const NOTES_W_KEY = 'talk.recorder.notesWidth'
const NOTES_SIZE_KEY = 'talk.recorder.notesSize'

type Version = 'ideas' | 'cards' | 'script'
const VERSION_LABEL: Record<Version, string> = { ideas: 'Ideas', cards: 'Cue cards', script: 'Script' }

/** The versions a video has, with their text as notes. */
function versionsOf(s: Script): Version[] {
  const out: Version[] = []
  if (s.ideas?.trim()) out.push('ideas')
  const cards = s.mode === 'cards' ? s.body : s.altBody
  const script = s.mode === 'cards' ? s.altBody : s.body
  if (cards?.trim()) out.push('cards')
  if (script?.trim()) out.push('script')
  return out
}
function versionText(s: Script, v: Version) {
  if (v === 'ideas') return parseIdeas(s.ideas ?? '').map((t, i) => `${i + 1}. ${t}`).join('\n')
  const cards = s.mode === 'cards' ? s.body : (s.altBody ?? '')
  const script = s.mode === 'cards' ? (s.altBody ?? '') : s.body
  if (v === 'cards') return parseCards(cards).map((c) => [c.title, ...c.bullets.map((b) => `• ${b}`)].join('\n')).join('\n\n')
  return script
}
function loadPrefs(): Prefs {
  const d: Prefs = { camId: '', micId: '', quality: '1080', fps: 30, mirror: true, cleanVoice: false }
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }
  } catch {
    return d
  }
}

// ---- remembered save folder (File System Access API, Chrome and Edge) ----
interface DirHandle {
  name: string
  getFileHandle(name: string, o?: { create?: boolean }): Promise<FileHandle>
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>
}
interface FileHandle {
  name: string
  createWritable(): Promise<{ write(d: Blob): Promise<void>; close(): Promise<void> }>
  getFile(): Promise<File>
}
declare global {
  interface Window {
    showDirectoryPicker?: (o?: { id?: string; mode?: 'readwrite'; startIn?: string }) => Promise<DirHandle>
  }
}
const canPickFolder = typeof window !== 'undefined' && !!window.showDirectoryPicker

function idb<T>(fn: (s: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode = 'readonly'): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('talk-recorder', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('kv')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', mode)
      const req = fn(tx.objectStore('kv'))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    }
  })
}

function pickMime() {
  const list = [
    'video/mp4;codecs=avc1.640033,mp4a.40.2',
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.4d002a,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ]
  return list.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ?? ''
}

function formatLabel(mime: string) {
  if (mime.includes('avc1')) return 'MP4 (H.264), opens in any editor'
  if (mime.includes('mp4')) return 'MP4'
  return 'WebM'
}

function clock(s: number) {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

function fileName(base: string, ext: string) {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  const clean = base.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim().slice(0, 60)
  return `${clean ? `${clean} ` : ''}${stamp}.${ext}`
}

function sizeText(bytes: number) {
  if (bytes > 1e9) return `${(bytes / 1e9).toFixed(2)} GB`
  return `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`
}

interface Take {
  name: string
  seconds: number
  bytes: number
  url?: string // object URL to play back
  saved: 'folder' | 'download'
}

export function Recorder() {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs)
  const [cams, setCams] = useState<MediaDeviceInfo[]>([])
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState('')
  const [actual, setActual] = useState('')
  const [dir, setDir] = useState<DirHandle | null>(null)
  const [dirReady, setDirReady] = useState(false)
  const [name, setName] = useState('')
  const [state, setState] = useState<'idle' | 'recording' | 'paused' | 'saving'>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [bytes, setBytes] = useState(0)
  const [takes, setTakes] = useState<Take[]>([])
  const [level, setLevel] = useState(0)
  const [playing, setPlaying] = useState<Take | null>(null)
  const [notes, setNotes] = useState(() => localStorage.getItem(NOTES_KEY) ?? '')
  const [notesOpen, setNotesOpen] = useState(() => localStorage.getItem(NOTES_OPEN_KEY) !== '0')
  const [sideOpen, setSideOpen] = useState(() => localStorage.getItem(SIDE_OPEN_KEY) !== '0')
  const [notesW, setNotesW] = useState(() => Number(localStorage.getItem(NOTES_W_KEY)) || 300)
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const x0 = e.clientX
    const w0 = notesW
    let w = w0
    const move = (ev: PointerEvent) => {
      w = Math.round(Math.max(200, Math.min(Math.min(720, window.innerWidth * 0.5), w0 + ev.clientX - x0)))
      setNotesW(w)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('is-resizing')
      localStorage.setItem(NOTES_W_KEY, String(w))
    }
    document.body.classList.add('is-resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const nudgeNotesW = (d: number) =>
    setNotesW((w) => {
      const v = Math.max(200, Math.min(720, w + d))
      localStorage.setItem(NOTES_W_KEY, String(v))
      return v
    })
  const [notesSize, setNotesSize] = useState(() => Number(localStorage.getItem(NOTES_SIZE_KEY)) || 18)
  const [videos, setVideos] = useState<Script[]>([])

  const videoRef = useRef<HTMLVideoElement>(null)
  const recRef = useRef<MediaRecorder | null>(null)
  const startedAt = useRef(0)
  const pausedFor = useRef(0)
  const pausedAt = useRef(0)

  const update = (patch: Partial<Prefs>) =>
    setPrefs((p) => {
      const n = { ...p, ...patch }
      localStorage.setItem(PREFS_KEY, JSON.stringify(n))
      return n
    })

  useEffect(() => {
    document.title = 'Talk · Record'
    listScripts()
      .then((all) => setVideos(all.filter((v) => versionsOf(v).length > 0).sort((a, b) => b.updatedAt - a.updatedAt)))
      .catch(() => {})
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => localStorage.setItem(NOTES_KEY, notes), 300)
    return () => window.clearTimeout(t)
  }, [notes])
  const toggleNotes = (open: boolean) => {
    setNotesOpen(open)
    localStorage.setItem(NOTES_OPEN_KEY, open ? '1' : '0')
  }
  const toggleSide = (open: boolean) => {
    setSideOpen(open)
    localStorage.setItem(SIDE_OPEN_KEY, open ? '1' : '0')
  }
  const sizeNotes = (d: number) =>
    setNotesSize((n) => {
      const v = Math.max(13, Math.min(40, n + d))
      localStorage.setItem(NOTES_SIZE_KEY, String(v))
      return v
    })
  const fillFrom = (value: string) => {
    const [id, kind] = value.split('|')
    const v = videos.find((x) => x.id === id)
    if (!v) return
    const text = versionText(v, kind as Version)
    if (notes.trim() && !window.confirm('Replace your current notes?')) return
    setNotes(text)
    if (!name) setName(v.title)
  }

  // Remembered folder.
  useEffect(() => {
    if (!canPickFolder) return
    idb<DirHandle | undefined>((s) => s.get('dir') as IDBRequest<DirHandle | undefined>)
      .then(async (h) => {
        if (!h) return
        setDir(h)
        setDirReady((await h.queryPermission?.({ mode: 'readwrite' })) === 'granted')
      })
      .catch(() => {})
  }, [])

  const chooseFolder = async () => {
    try {
      const h = await window.showDirectoryPicker!({ id: 'talk-recordings', mode: 'readwrite', startIn: 'videos' })
      setDir(h)
      setDirReady(true)
      idb((s) => s.put(h, 'dir'), 'readwrite').catch(() => {})
    } catch {
      /* cancelled */
    }
  }

  const ensureFolder = async () => {
    if (!dir) return false
    if (dirReady) return true
    const p = (await dir.requestPermission?.({ mode: 'readwrite' })) ?? 'granted'
    setDirReady(p === 'granted')
    return p === 'granted'
  }

  // Camera and microphone.
  const listDevices = useCallback(async () => {
    const all = await navigator.mediaDevices.enumerateDevices()
    setCams(all.filter((d) => d.kind === 'videoinput'))
    setMics(all.filter((d) => d.kind === 'audioinput'))
  }, [])

  useEffect(() => {
    if (state !== 'idle') return
    let cancelled = false
    let s: MediaStream | null = null
    const q = QUALITIES.find((x) => x.id === prefs.quality)!
    navigator.mediaDevices
      .getUserMedia({
        video: {
          deviceId: prefs.camId ? { exact: prefs.camId } : undefined,
          width: { ideal: q.w },
          height: { ideal: q.h },
          frameRate: { ideal: prefs.fps },
        },
        audio: {
          deviceId: prefs.micId ? { exact: prefs.micId } : undefined,
          echoCancellation: prefs.cleanVoice,
          noiseSuppression: prefs.cleanVoice,
          autoGainControl: prefs.cleanVoice,
          sampleRate: 48000,
          channelCount: 1,
        },
      })
      .then((ms) => {
        if (cancelled) return ms.getTracks().forEach((t) => t.stop())
        s = ms
        setStream(ms)
        setError('')
        const st = ms.getVideoTracks()[0]?.getSettings()
        setActual(st?.width ? `${st.width}×${st.height} · ${Math.round(st.frameRate ?? 0)} fps` : '')
        listDevices()
      })
      .catch((e: Error) => {
        if (cancelled) return
        setStream(null)
        setError(
          e.name === 'NotAllowedError'
            ? 'Talk needs permission to use your camera and microphone. Allow it in the address bar, then reload.'
            : e.name === 'OverconstrainedError' || e.name === 'NotFoundError'
              ? 'That camera or microphone is not available. Pick another one.'
              : e.name === 'NotReadableError'
                ? 'Another app is using the camera or microphone. Close it (for example Meld or Zoom) and try again.'
                : e.message,
        )
        listDevices().catch(() => {})
      })
    return () => {
      cancelled = true
      s?.getTracks().forEach((t) => t.stop())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.camId, prefs.micId, prefs.quality, prefs.fps, prefs.cleanVoice])

  useEffect(() => {
    navigator.mediaDevices?.addEventListener('devicechange', listDevices)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', listDevices)
  }, [listDevices])

  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream
  }, [stream])

  // Microphone level meter.
  useEffect(() => {
    if (!stream || !stream.getAudioTracks().length) return
    const ctx = new AudioContext()
    const an = ctx.createAnalyser()
    an.fftSize = 1024
    ctx.createMediaStreamSource(stream).connect(an)
    const data = new Float32Array(an.fftSize)
    let raf = 0
    const tick = () => {
      an.getFloatTimeDomainData(data)
      let peak = 0
      for (const v of data) peak = Math.max(peak, Math.abs(v))
      setLevel((l) => Math.max(peak, l * 0.9))
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      cancelAnimationFrame(raf)
      ctx.close().catch(() => {})
    }
  }, [stream])

  // Clock while recording.
  useEffect(() => {
    if (state !== 'recording') return
    const t = window.setInterval(() => setElapsed((performance.now() - startedAt.current - pausedFor.current) / 1000), 250)
    return () => window.clearInterval(t)
  }, [state])

  // Keep the screen awake and warn before closing mid-recording.
  useEffect(() => {
    if (state === 'idle') return
    let lock: WakeLockSentinel | null = null
    navigator.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => {})
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      lock?.release().catch(() => {})
      window.removeEventListener('beforeunload', warn)
    }
  }, [state])

  const start = async () => {
    if (!stream) return
    const mime = pickMime()
    const ext = mime.includes('mp4') ? 'mp4' : 'webm'
    const fname = fileName(name, ext)
    const q = QUALITIES.find((x) => x.id === prefs.quality)!
    let writer: Awaited<ReturnType<FileHandle['createWritable']>> | null = null
    let handle: FileHandle | null = null
    if (dir && (await ensureFolder())) {
      try {
        handle = await dir.getFileHandle(fname, { create: true })
        writer = await handle.createWritable()
      } catch {
        writer = null
      }
    }
    const chunks: Blob[] = []
    let written = 0
    let queue = Promise.resolve()
    const rec = new MediaRecorder(stream, {
      mimeType: mime || undefined,
      videoBitsPerSecond: q.mbps * 1_000_000,
      audioBitsPerSecond: 192_000,
    })
    rec.ondataavailable = (e) => {
      if (!e.data.size) return
      written += e.data.size
      setBytes(written)
      if (writer) {
        const w = writer
        queue = queue.then(() => w.write(e.data))
      } else chunks.push(e.data)
    }
    rec.onstop = async () => {
      setState('saving')
      const seconds = (performance.now() - startedAt.current - pausedFor.current) / 1000
      let take: Take
      try {
        if (writer && handle) {
          await queue
          await writer.close()
          const file = await handle.getFile()
          take = { name: fname, seconds, bytes: file.size, url: URL.createObjectURL(file), saved: 'folder' }
        } else {
          const blob = new Blob(chunks, { type: mime || 'video/webm' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = fname
          a.click()
          take = { name: fname, seconds, bytes: blob.size, url, saved: 'download' }
        }
        setTakes((t) => [take, ...t])
      } catch (err) {
        setError(`The recording could not be saved: ${err instanceof Error ? err.message : String(err)}`)
      }
      setState('idle')
      setElapsed(0)
      setBytes(0)
    }
    recRef.current = rec
    startedAt.current = performance.now()
    pausedFor.current = 0
    setElapsed(0)
    setBytes(0)
    rec.start(1000)
    setState('recording')
  }

  const stop = () => recRef.current?.state !== 'inactive' && recRef.current?.stop()
  const pause = () => {
    recRef.current?.pause()
    pausedAt.current = performance.now()
    setState('paused')
  }
  const resume = () => {
    pausedFor.current += performance.now() - pausedAt.current
    recRef.current?.resume()
    setState('recording')
  }

  const busy = state !== 'idle'
  const q = QUALITIES.find((x) => x.id === prefs.quality)!
  const minutesPerGb = Math.round(8000 / q.mbps / 60)

  return (
    <div className="rec">
      <header className="rec__top">
        <a className="icon-btn" href="#" aria-label="Back to Talk" title="Back to Talk">
          <Icon name="back" />
        </a>
        <span className="rec__brand">Record</span>
        {!notesOpen && (
          <button className="btn btn--sm btn--ghost" onClick={() => toggleNotes(true)}>
            <Icon name="text" size={15} /> Show notes
          </button>
        )}
        <span className="rec__note">Saved on this computer only. Nothing is uploaded.</span>
        {!sideOpen && (
          <button className="btn btn--sm btn--ghost" onClick={() => toggleSide(true)}>
            <Icon name="settings" size={15} /> Show settings
          </button>
        )}
        <ThemeToggle />
      </header>

      <div className={`rec__body ${notesOpen ? 'has-notes' : ''} ${sideOpen ? 'has-side' : ''}`} style={{ ['--notes-w' as string]: `${notesW}px` }}>
        {notesOpen && (
          <aside className="rec__notes">
            <div
              className="rec__resize"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize notes"
              title="Drag to resize. Double-click to reset."
              tabIndex={0}
              onPointerDown={startResize}
              onDoubleClick={() => {
                setNotesW(300)
                localStorage.setItem(NOTES_W_KEY, '300')
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') nudgeNotesW(-20)
                if (e.key === 'ArrowRight') nudgeNotesW(20)
              }}
            />
            <div className="rec__notes-head">
              <span className="rec__label">Notes</span>
              <div className="rec__notes-tools">
                <button className="icon-btn icon-btn--sm" onClick={() => sizeNotes(-2)} aria-label="Smaller text" title="Smaller text">
                  <span className="aa aa--sm">A</span>
                </button>
                <button className="icon-btn icon-btn--sm" onClick={() => sizeNotes(2)} aria-label="Bigger text" title="Bigger text">
                  <span className="aa aa--lg">A</span>
                </button>
                <button className="icon-btn icon-btn--sm" onClick={() => toggleNotes(false)} aria-label="Hide notes" title="Hide notes">
                  <Icon name="close" size={15} />
                </button>
              </div>
            </div>
            {videos.length > 0 && (
              <select className="select" value="" onChange={(e) => fillFrom(e.target.value)} aria-label="Fill notes from a video">
                <option value="">Fill from a video in Talk…</option>
                {videos.map((v) => (
                  <optgroup key={v.id} label={v.title || 'Untitled'}>
                    {versionsOf(v).map((k) => (
                      <option key={k} value={`${v.id}|${k}`}>
                        {VERSION_LABEL[k]}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
            <textarea
              className="rec__notes-text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              style={{ fontSize: notesSize }}
              placeholder={'Type or paste your notes here.\n\nThey stay on this computer and are kept for next time.'}
              aria-label="Notes"
            />
          </aside>
        )}
        <div className="rec__stage">
          <div className={`rec__video ${state === 'recording' ? 'is-live' : ''}`}>
            {stream ? (
              <video ref={videoRef} autoPlay muted playsInline style={{ transform: prefs.mirror ? 'scaleX(-1)' : undefined }} />
            ) : (
              <div className="rec__placeholder">{error || 'Starting your camera…'}</div>
            )}
            {busy && (
              <div className="rec__badge">
                <i className={state === 'recording' ? 'is-on' : ''} />
                {state === 'saving' ? 'Saving…' : state === 'paused' ? `Paused · ${clock(elapsed)}` : clock(elapsed)}
              </div>
            )}
            {busy && bytes > 0 && <div className="rec__size">{sizeText(bytes)}</div>}
          </div>

          <div className="rec__meter" aria-label="Microphone level">
            <span style={{ transform: `scaleX(${Math.min(1, level * 1.4)})` }} className={level > 0.9 ? 'is-hot' : ''} />
          </div>

          <div className="rec__controls">
            {state === 'idle' && (
              <button className="rec__go" onClick={start} disabled={!stream}>
                <i /> Start recording
              </button>
            )}
            {(state === 'recording' || state === 'paused') && (
              <>
                {state === 'recording' ? (
                  <button className="btn btn--ghost" onClick={pause}>
                    <Icon name="pause" size={15} /> Pause
                  </button>
                ) : (
                  <button className="btn btn--ghost" onClick={resume}>
                    <Icon name="play" size={15} /> Resume
                  </button>
                )}
                <button className="rec__stop" onClick={stop}>
                  <i /> Stop and save
                </button>
              </>
            )}
            {state === 'saving' && <span className="rec__saving">Saving your video…</span>}
          </div>
          {error && stream && <p className="form-error">{error}</p>}
        </div>

        {sideOpen && (
        <aside className="rec__side">
          <div className="rec__notes-head">
            <span className="rec__label">Settings</span>
            <button className="icon-btn icon-btn--sm" onClick={() => toggleSide(false)} aria-label="Hide settings" title="Hide settings">
              <Icon name="close" size={15} />
            </button>
          </div>
          <label className="rec__field">
            <span>Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Do not tell anyone, take 1" disabled={busy} />
          </label>

          <label className="rec__field">
            <span>Camera</span>
            <select className="select" value={prefs.camId} onChange={(e) => update({ camId: e.target.value })} disabled={busy}>
              <option value="">Default camera</option>
              {cams.map((c, i) => (
                <option key={c.deviceId || i} value={c.deviceId}>
                  {c.label || `Camera ${i + 1}`}
                </option>
              ))}
            </select>
          </label>

          <label className="rec__field">
            <span>Microphone</span>
            <select className="select" value={prefs.micId} onChange={(e) => update({ micId: e.target.value })} disabled={busy}>
              <option value="">Default microphone</option>
              {mics.map((m, i) => (
                <option key={m.deviceId || i} value={m.deviceId}>
                  {m.label || `Microphone ${i + 1}`}
                </option>
              ))}
            </select>
          </label>

          <div className="rec__row">
            <label className="rec__field">
              <span>Quality</span>
              <select className="select" value={prefs.quality} onChange={(e) => update({ quality: e.target.value as Quality })} disabled={busy}>
                {QUALITIES.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="rec__field rec__field--sm">
              <span>Frame rate</span>
              <select className="select" value={prefs.fps} onChange={(e) => update({ fps: Number(e.target.value) as 30 | 60 })} disabled={busy}>
                <option value={30}>30 fps</option>
                <option value={60}>60 fps</option>
              </select>
            </label>
          </div>
          {actual && (
            <p className="rec__hint">
              Your camera is giving {actual}. Saves as {formatLabel(pickMime())}, about {minutesPerGb} minutes per GB.
            </p>
          )}

          <label className="rec__check">
            <input type="checkbox" checked={prefs.mirror} onChange={(e) => update({ mirror: e.target.checked })} />
            Mirror my preview (the saved video is not mirrored)
          </label>
          <label className="rec__check">
            <input type="checkbox" checked={prefs.cleanVoice} onChange={(e) => update({ cleanVoice: e.target.checked })} disabled={busy} />
            Reduce background noise (leave off for a good microphone)
          </label>

          <div className="rec__field">
            <span>Save to</span>
            {canPickFolder ? (
              <div className="rec__folder">
                <span className="truncate">{dir ? dir.name : 'No folder chosen'}</span>
                <button className="btn btn--sm btn--ghost" onClick={chooseFolder} disabled={busy}>
                  {dir ? 'Change' : 'Choose folder'}
                </button>
              </div>
            ) : (
              <p className="rec__hint">Your browser saves each video to Downloads. Use Chrome or Edge to pick a folder.</p>
            )}
            {canPickFolder && !dir && <p className="rec__hint">Without a folder, each video goes to Downloads.</p>}
            {canPickFolder && dir && !dirReady && <p className="rec__hint">Your browser will ask to use this folder again when you start.</p>}
          </div>

          {takes.length > 0 && (
            <div className="rec__takes">
              <span className="rec__label">This session</span>
              <ul>
                {takes.map((t, i) => (
                  <li key={i}>
                    <button className="rec__take" onClick={() => setPlaying(t)} title="Watch this take">
                      <Icon name="play" size={13} />
                      <span className="truncate">{t.name}</span>
                    </button>
                    <small>
                      {clock(t.seconds)} · {sizeText(t.bytes)} · {t.saved === 'folder' ? `in ${dir?.name ?? 'your folder'}` : 'in Downloads'}
                    </small>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
        )}
      </div>

      {playing?.url && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setPlaying(null)}>
          <div className="modal rec__player">
            <video src={playing.url} controls autoPlay />
            <div className="modal__actions">
              <span className="truncate rec__hint">{playing.name}</span>
              <button className="btn" onClick={() => setPlaying(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
