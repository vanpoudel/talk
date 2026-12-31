import { ThemeToggle } from './theme'
import { Recorder } from './components/Recorder'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  type Folder,
  type FolderColor,
  type Script,
  type VideoStatus,
  VIDEO_STATUSES,
  deleteFolder,
  deleteScript,
  exportBackup,
  importBackup,
  listFolders,
  listScripts,
  putFolder,
  putScript,
  uid,
} from './db'
import { Icon } from './components/Icon'
import { Prompter } from './components/Prompter'
import { CardDeck } from './components/CardDeck'
import { Crm } from './components/Crm'
import { cardStats, parseCards, parseIdeas, toPlainCards } from './cards'
import { Remote } from './components/Remote'
import { IdeaStudio } from './components/IdeaStudio'
import { type Idea, ideaNotes, loadPrefs, savePrefs } from './ideas'
import { InboxError, syncInbox } from './inbox'
import { openDisplayWindow } from './link'
import { countWords, readTime } from './speed'

type Filter = { kind: 'all' } | { kind: 'unfiled' } | { kind: 'crm' } | { kind: 'folder'; id: string }
type Pane = 'folders' | 'scripts' | 'editor'

const SAMPLE = `Welcome to Talk.

This is a word-for-word script. Press Roll it to start scrolling.

Press Space or tap the screen to pause. Use the up and down arrow keys to change the speed, and plus or minus to change the text size.

Replace this text with your own script, or switch to Cue cards to record from bullet points instead.`

const SAMPLE_CARDS = `# Hook
- Most people read their scripts word for word
- There is an easier way to sound natural

# What cue cards are
- One card per subtopic
- A title and three or four bullet points
- You talk freely around each point

# How to move between cards
- Arrow keys, Space or a presentation clicker
- Mouse wheel or a swipe also works

# Wrap up
- Recap the one idea to remember
- Tell viewers what to watch next`

function useIsNarrow() {
  const q = '(max-width: 860px)'
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const fn = () => setNarrow(m.matches)
    m.addEventListener('change', fn)
    return () => m.removeEventListener('change', fn)
  }, [])
  return narrow
}

export default function App() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const fn = () => setHash(location.hash)
    window.addEventListener('hashchange', fn)
    return () => window.removeEventListener('hashchange', fn)
  }, [])
  const displayPath = hash.startsWith('#display/') ? hash.slice('#display/'.length) : null
  const [displayId, displayView] = displayPath ? displayPath.split('/') : [null, null]
  if (hash === '#record') return <Recorder />
  return displayId ? <DisplayWindow key={displayPath} scriptId={displayId} ideas={displayView === 'ideas'} /> : <Library />
}

/** The window that sits on the second screen (e.g. an Elgato Prompter) in two-screen mode. */
function DisplayWindow({ scriptId, ideas }: { scriptId: string; ideas: boolean }) {
  const [script, setScript] = useState<Script | null | undefined>(undefined)
  useEffect(() => {
    document.title = 'Talk · Prompter screen'
    listScripts().then((all) => {
      const s = all.find((x) => x.id === scriptId) ?? null
      setScript(s && ideas ? asIdeas(s) : s)
    })
  }, [scriptId])
  if (script === undefined) return null
  if (!script)
    return (
      <div className="empty empty--display">
        <p className="empty__title">This script could not be found.</p>
        <p className="empty__body">Close this window and press “On my Prompter” again.</p>
      </div>
    )
  return script.mode === 'cards' || script.mode === 'ideas' ? (
    <CardDeck script={script} linked onExit={() => window.close()} />
  ) : (
    <Prompter script={script} linked onExit={() => window.close()} />
  )
}

function Library() {
  const [folders, setFolders] = useState<Folder[]>([])
  const [scripts, setScripts] = useState<Script[]>([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState<Filter>({ kind: 'crm' })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [playing, setPlaying] = useState<Script | null>(null)
  const [remote, setRemote] = useState<{ script: Script; placed: string | null } | null>(null)
  const [studio, setStudio] = useState(false)
  const [askPass, setAskPass] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [syncRev, setSyncRev] = useState(0)
  const [pane, setPane] = useState<Pane>('scripts')
  const [folderDialog, setFolderDialog] = useState<Folder | 'new' | null>(null)
  const [confirm, setConfirm] = useState<{ title: string; body: string; action: () => void } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const narrow = useIsNarrow()

  const refresh = useCallback(async () => {
    const [f, s] = await Promise.all([listFolders(), listScripts()])
    setFolders(f)
    setScripts(s)
    return { f, s }
  }, [])

  // First load: add examples of both formats.
  useEffect(() => {
    ;(async () => {
      let { f, s } = await refresh()
      const now = Date.now()
      let firstId: string | null = s[0]?.id ?? null
      if (s.length === 0 && !localStorage.getItem('tele24.seeded')) {
        const folder: Folder = { id: uid(), name: 'Getting started', color: 'mint', emoji: '', createdAt: now }
        await putFolder(folder)
        const script: Script = { id: uid(), title: 'Welcome to Talk', body: SAMPLE, folderId: folder.id, createdAt: now, updatedAt: now }
        await putScript(script)
        f = [folder]
        firstId = script.id
        localStorage.setItem('tele24.seeded', '1')
      }
      if (!localStorage.getItem('tele24.seededCards')) {
        const home = f.find((x) => x.name === 'Getting started')
        const cards: Script = {
          id: uid(),
          title: 'Example: cue cards',
          body: SAMPLE_CARDS,
          mode: 'cards',
          folderId: home?.id ?? null,
          createdAt: now + 1,
          updatedAt: now + 1,
        }
        await putScript(cards)
        localStorage.setItem('tele24.seededCards', '1')
        firstId = cards.id
      }
      await refresh()
      if (firstId) setSelectedId(firstId)
      setLoaded(true)
    })()
  }, [refresh])

  const flash = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2400)
  }

  const syncNow = useCallback(
    async (opts: { quiet?: boolean; passcode?: string } = {}) => {
      if (syncing) return
      const pass = opts.passcode ?? loadPrefs().passcode
      if (!pass) {
        if (!opts.quiet) setAskPass(true)
        return
      }
      setSyncing(true)
      try {
        const { added, updated, removed } = await syncInbox(pass)
        if (opts.passcode) savePrefs({ ...loadPrefs(), passcode: opts.passcode })
        setAskPass(false)
        if (added.length || updated.length || removed.length) {
          await refresh()
          setSyncRev((r) => r + 1)
          const first = added[0] ?? updated[0]
          if (first) setSelectedId(first.id)
          else if (removed.some((r) => r.id === selectedId)) setSelectedId(null)
          const parts = [
            added.length && `${added.length} new`,
            updated.length && `${updated.length} updated`,
            removed.length && `${removed.length} removed`,
          ].filter(Boolean)
          flash(`From Claude: ${parts.join(', ')}`)
        } else if (!opts.quiet) flash('Everything is up to date')
      } catch (e) {
        if (e instanceof InboxError && (e.code === 'bad_passcode' || e.code === 'no_passcode')) {
          if (!opts.quiet) setAskPass(true)
        } else if (!opts.quiet) flash(e instanceof Error ? e.message : 'Sync failed')
        if (opts.passcode) throw e
      } finally {
        setSyncing(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [syncing, refresh],
  )

  // Pick up anything new from Claude on open and whenever the tab comes back into view.
  useEffect(() => {
    if (!loaded) return
    syncNow({ quiet: true })
    const fn = () => {
      if (document.visibilityState === 'visible') syncNow({ quiet: true })
    }
    document.addEventListener('visibilitychange', fn)
    return () => document.removeEventListener('visibilitychange', fn)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return scripts.filter((s) => {
      if (filter.kind === 'unfiled' && s.folderId) return false
      if (filter.kind === 'folder' && s.folderId !== filter.id) return false
      if (!q) return true
      return s.title.toLowerCase().includes(q) || s.body.toLowerCase().includes(q)
    })
  }, [scripts, filter, query])

  const selected = scripts.find((s) => s.id === selectedId) ?? null

  const countFor = (f: Filter) =>
    f.kind === 'all'
      ? scripts.length
      : f.kind === 'crm'
        ? scripts.length
      : f.kind === 'unfiled'
        ? scripts.filter((s) => !s.folderId).length
        : scripts.filter((s) => s.folderId === f.id).length

  async function newScript(mode: 'script' | 'cards' = 'script') {
    const now = Date.now()
    const s: Script = {
      id: uid(),
      title: '',
      body: '',
      mode,
      folderId: filter.kind === 'folder' ? filter.id : null,
      createdAt: now,
      updatedAt: now,
    }
    await putScript(s)
    await refresh()
    setSelectedId(s.id)
    setQuery('')
    setPane('editor')
  }

  // Edits are applied to state immediately and saved shortly after typing stops.
  const saveTimer = useRef<number | null>(null)
  const pending = useRef<Script | null>(null)
  const flushSave = useCallback(async () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = null
    if (pending.current) {
      const s = pending.current
      pending.current = null
      await putScript(s)
    }
  }, [])

  function updateScript(patch: Partial<Script>, immediate = false) {
    if (!selected) return
    const next = { ...selected, ...patch, updatedAt: Date.now() }
    setScripts((all) => all.map((s) => (s.id === next.id ? next : s)))
    pending.current = next
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    if (immediate) flushSave()
    else saveTimer.current = window.setTimeout(flushSave, 350)
  }

  /** Changes a script that is not necessarily the one open in the editor (Content CRM). */
  async function patchScript(id: string, patch: Partial<Script>) {
    const cur = scripts.find((x) => x.id === id)
    if (!cur) return
    if (pending.current?.id === id) await flushSave()
    const next = { ...cur, ...patch, updatedAt: Date.now() }
    setScripts((all) => all.map((x) => (x.id === id ? next : x)))
    await putScript(next)
  }

  async function addVideos(titles: string[]) {
    const now = Date.now()
    for (let i = 0; i < titles.length; i++) {
      await putScript({ id: uid(), title: titles[i], body: '', mode: 'cards', status: 'idea', folderId: null, createdAt: now + i, updatedAt: now + i })
    }
    await refresh()
    flash(titles.length === 1 ? `Added “${titles[0]}”` : `Added ${titles.length} videos`)
  }

  useEffect(() => {
    const fn = () => {
      if (pending.current) flushSave()
    }
    window.addEventListener('beforeunload', fn)
    return () => window.removeEventListener('beforeunload', fn)
  }, [flushSave])

  async function removeScript(s: Script) {
    setConfirm({
      title: 'Delete this script?',
      body: `“${s.title || 'Untitled script'}” will be gone for good from this device.`,
      action: async () => {
        await flushSave()
        await deleteScript(s.id)
        const { s: rest } = await refresh()
        setSelectedId(rest[0]?.id ?? null)
        setPane('scripts')
        flash('Script deleted')
      },
    })
  }

  async function saveFolder(data: { name: string; color: FolderColor; emoji: string }, existing?: Folder) {
    const f: Folder = existing
      ? { ...existing, ...data }
      : { id: uid(), createdAt: Date.now(), ...data }
    await putFolder(f)
    await refresh()
    setFolderDialog(null)
    if (!existing) {
      setFilter({ kind: 'folder', id: f.id })
      if (narrow) setPane('scripts')
    }
    flash(existing ? 'Folder renamed' : `Folder “${f.name}” created`)
  }

  function removeFolder(f: Folder) {
    const n = scripts.filter((s) => s.folderId === f.id).length
    setConfirm({
      title: `Delete “${f.name}”?`,
      body: n
        ? `The folder goes, but its ${n} script${n === 1 ? '' : 's'} will stay in the Content CRM.`
        : 'It’s empty, so nothing else changes.',
      action: async () => {
        await deleteFolder(f.id)
        await refresh()
        setFilter({ kind: 'crm' })
        setFolderDialog(null)
        flash('Folder deleted')
      },
    })
  }

  async function doExport() {
    await flushSave()
    const data = await exportBackup()
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `tele24-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
    flash('Backup downloaded')
  }

  const fileInput = useRef<HTMLInputElement>(null)
  async function doImport(file: File) {
    try {
      const res = await importBackup(JSON.parse(await file.text()))
      await refresh()
      flash(`Imported ${res.scripts} script${res.scripts === 1 ? '' : 's'}`)
    } catch (e) {
      flash(e instanceof Error ? e.message : 'That file could not be read')
    }
  }

  async function play(s: Script, ideas = false) {
    await flushSave()
    setPlaying(ideas ? asIdeas(s) : s)
  }

  const DAILY = 'Daily ideas'
  const dailyFolder = folders.find((f) => f.name === DAILY)
  const recentTitles = dailyFolder
    ? scripts.filter((s) => s.folderId === dailyFolder.id).slice(0, 15).map((s) => s.title)
    : []

  async function saveIdeas(ideas: Idea[]): Promise<Script[]> {
    let folder = dailyFolder
    if (!folder) {
      folder = { id: uid(), name: DAILY, color: 'butter', emoji: '', createdAt: Date.now() }
      await putFolder(folder)
    }
    const now = Date.now()
    const made: Script[] = ideas.map((idea, i) => ({
      id: uid(),
      title: idea.title,
      body: idea.script.trim(),
      notes: ideaNotes(idea),
      folderId: folder!.id,
      createdAt: now + (ideas.length - i),
      updatedAt: now + (ideas.length - i),
    }))
    for (const m of made) await putScript(m)
    await refresh()
    setFilter({ kind: 'folder', id: folder.id })
    if (made[0]) setSelectedId(made[0].id)
    return made
  }

  async function sendToScreen(s: Script, ideas = false) {
    await flushSave()
    const { win, placed } = await openDisplayWindow(s.id, ideas ? 'ideas' : undefined)
    setRemote({ script: ideas ? asIdeas(s) : s, placed: win ? placed : null })
  }

  const filterLabel =
    filter.kind === 'all' || filter.kind === 'crm'
      ? 'All videos'
      : filter.kind === 'unfiled'
        ? 'Unfiled'
        : (folderById.get(filter.id)?.name ?? 'Folder')

  const pick = (f: Filter) => {
    setFilter(f)
    if (narrow) setPane('scripts')
  }

  const isCrm = filter.kind === 'crm'
  const show = (p: Pane) => !isCrm && (!narrow || pane === p)
  const showFolders = !narrow || pane === 'folders'

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo size={24} />
          <span className="brand__name">Talk</span>
        </div>
        <div className="topbar__actions">
          <ThemeToggle />
          <button className="btn btn--mint ideas-btn" onClick={() => setStudio(true)} title="Find viral video ideas and get fresh scripts">
            <Icon name="spark" size={16} /> <span>Today’s ideas</span>
          </button>
          <a className="btn btn--ghost" href="#record" target="_blank" rel="noopener" title="Record your camera and microphone to this computer">
            <i className="rec-dot" /> <span className="hide-sm">Record</span>
          </a>
          <button className="btn btn--ghost" onClick={() => syncNow()} disabled={syncing} title="Get scripts and cue cards Claude prepared for you">
            <Icon name="inbox" /> <span className="hide-sm">{syncing ? 'Syncing…' : 'Sync'}</span>
          </button>
          <button className="btn btn--ghost" onClick={() => fileInput.current?.click()} title="Import a backup file">
            <Icon name="upload" /> <span className="hide-sm">Import</span>
          </button>
          <button className="btn btn--ghost" onClick={doExport} title="Download a backup of everything">
            <Icon name="download" /> <span className="hide-sm">Backup</span>
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) doImport(f)
              e.target.value = ''
            }}
          />
        </div>
      </header>

      <main className={`layout ${narrow ? `layout--narrow pane-${pane}` : ''} ${isCrm ? 'is-crm' : ''}`}>
        {(isCrm ? showFolders : show('folders')) && (
          <aside className="panel folders">
            <div className="panel__head">
              <h2>Folders</h2>
              <button className="icon-btn" onClick={() => setFolderDialog('new')} aria-label="New folder" title="New folder">
                <Icon name="plus" />
              </button>
            </div>
            <nav className="folder-list">
              <FolderChip
                emoji={<Icon name="table" size={17} />}
                color="sky"
                label="Content CRM"
                count={countFor({ kind: 'crm' })}
                active={isCrm}
                onClick={() => {
                  setFilter({ kind: 'crm' })
                  if (narrow) setPane('scripts')
                }}
              />
              {folders.length > 0 && <div className="folder-list__rule" />}
              {folders.map((f) => (
                <FolderChip
                  key={f.id}
                  emoji={<Icon name="folder" size={17} />}
                  color={f.color}
                  label={f.name}
                  count={countFor({ kind: 'folder', id: f.id })}
                  active={filter.kind === 'folder' && filter.id === f.id}
                  onClick={() => pick({ kind: 'folder', id: f.id })}
                  onEdit={() => setFolderDialog(f)}
                />
              ))}
              <button className="folder-add" onClick={() => setFolderDialog('new')}>
                <Icon name="plus" size={16} /> Make a folder
              </button>
            </nav>
          </aside>
        )}

        {isCrm && (!narrow || pane !== 'folders') && (
          <Crm
            scripts={scripts}
            folders={folders}
            narrow={narrow}
            onShowFolders={() => setPane('folders')}
            onAdd={addVideos}
            onDelete={removeScript}
            onPatch={patchScript}
            onOpen={(sc) => {
              setFilter(sc.folderId && folderById.has(sc.folderId) ? { kind: 'folder', id: sc.folderId } : { kind: 'all' })
              setSelectedId(sc.id)
              setPane('editor')
            }}
          />
        )}

        {show('scripts') && (
          <section className="panel scripts">
            <div className="panel__head">
              {narrow && (
                <button className="icon-btn" onClick={() => setPane('folders')} aria-label="Show folders">
                  <Icon name="folder" />
                </button>
              )}
              <h2 className="truncate">{filterLabel}</h2>
              <div className="new-btns">
                <button className="btn btn--mint btn--sm" onClick={() => newScript('script')} title="New word-for-word script">
                  <Icon name="plus" size={15} /> Script
                </button>
                <button className="btn btn--ghost btn--sm" onClick={() => newScript('cards')} title="New cue cards for freestyle recording">
                  <Icon name="plus" size={15} /> Cards
                </button>
              </div>
            </div>
            <label className="search">
              <Icon name="search" size={16} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find a script…"
                aria-label="Search scripts"
              />
              {query && (
                <button className="search__clear" onClick={() => setQuery('')} aria-label="Clear search">
                  <Icon name="close" size={14} />
                </button>
              )}
            </label>
            <ul className="script-list">
              {visible.map((s) => {
                const words = countWords(s.body)
                const isCards = s.mode === 'cards'
                const cs = isCards ? cardStats(s.body) : null
                return (
                  <li key={s.id}>
                    <button
                      className={`script-card ${s.id === selectedId ? 'is-active' : ''}`}
                      onClick={() => {
                        setSelectedId(s.id)
                        if (narrow) setPane('editor')
                      }}
                    >
                      <span className="script-card__tab">
                        <Icon name={isCards ? 'cards' : 'text'} size={18} />
                      </span>
                      <span className="script-card__main">
                        <span className="script-card__title">{s.title || 'Untitled script'}</span>
                        <span className="script-card__snippet">
                          {(isCards
                            ? parseCards(s.body)
                                .map((c) => c.title)
                                .filter(Boolean)
                                .join(' · ')
                            : s.body.trim().slice(0, 90)) || 'Nothing here yet'}
                        </span>
                        <span className="script-card__meta">
                          {cs ? `Cue cards · ${cs.cards} cards · ${cs.points} points` : `${words} words · about ${readTime(words)}`}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {loaded && visible.length === 0 && (
              <div className="empty">
                <p className="empty__title">{query ? 'No matches' : 'Nothing here yet'}</p>
                <p className="empty__body">
                  {query ? 'Try another word, or clear the search.' : 'Create a script to read word for word, or cue cards to talk freely.'}
                </p>
                {!query && (
                  <div className="new-btns">
                    <button className="btn btn--mint" onClick={() => newScript('script')}>
                      <Icon name="plus" size={16} /> Script
                    </button>
                    <button className="btn btn--ghost" onClick={() => newScript('cards')}>
                      <Icon name="plus" size={16} /> Cue cards
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {show('editor') && (
          <section className="panel editor">
            {selected ? (
              <Editor
                key={`${selected.id}:${syncRev}`}
                script={selected}
                folders={folders}
                narrow={narrow}
                onBack={() => setPane('scripts')}
                onChange={updateScript}
                onDelete={() => removeScript(selected)}
                onPlay={(ideas) => play(selected, ideas)}
                onSendToScreen={(ideas) => sendToScreen(selected, ideas)}
              />
            ) : (
              <div className="empty empty--editor">
                <p className="empty__title">Select a script</p>
                <p className="empty__body">Or create a new one.</p>
                <div className="new-btns">
                  <button className="btn btn--mint" onClick={() => newScript('script')}>
                    <Icon name="plus" size={16} /> Script
                  </button>
                  <button className="btn btn--ghost" onClick={() => newScript('cards')}>
                    <Icon name="plus" size={16} /> Cue cards
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {folderDialog && (
        <FolderDialog
          folder={folderDialog === 'new' ? undefined : folderDialog}
          onClose={() => setFolderDialog(null)}
          onSave={saveFolder}
          onDelete={removeFolder}
        />
      )}

      {confirm && (
        <Modal onClose={() => setConfirm(null)}>
          <h3 className="modal__title">{confirm.title}</h3>
          <p className="modal__body">{confirm.body}</p>
          <div className="modal__actions">
            <button className="btn btn--ghost" onClick={() => setConfirm(null)}>
              Keep it
            </button>
            <button
              className="btn btn--danger"
              onClick={() => {
                confirm.action()
                setConfirm(null)
              }}
            >
              Delete
            </button>
          </div>
        </Modal>
      )}

      {askPass && <PasscodeDialog onClose={() => setAskPass(false)} onSubmit={(p) => syncNow({ passcode: p })} />}

      {toast && <div className="toast">{toast}</div>}

      {playing &&
        (playing.mode === 'cards' || playing.mode === 'ideas' ? (
          <CardDeck script={playing} onExit={() => setPlaying(null)} />
        ) : (
          <Prompter script={playing} onExit={() => setPlaying(null)} />
        ))}

      {studio && (
        <IdeaStudio
          recentTitles={recentTitles}
          saveIdeas={saveIdeas}
          onClose={() => setStudio(false)}
          onRoll={(sc) => {
            setStudio(false)
            setSelectedId(sc.id)
            setPlaying(sc)
          }}
          onOpen={(sc) => {
            setStudio(false)
            setSelectedId(sc.id)
            setPane('editor')
          }}
        />
      )}

      {remote && (
        <Remote
          script={remote.script}
          placed={remote.placed}
          onReopen={() => sendToScreen(remote.script)}
          onClose={() => setRemote(null)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

function FolderChip(props: {
  emoji: React.ReactNode
  color: FolderColor | 'none'
  label: string
  count: number
  active: boolean
  onClick: () => void
  onEdit?: () => void
}) {
  return (
    <div className={`folder-chip c-${props.color} ${props.active ? 'is-active' : ''}`}>
      <button className="folder-chip__main" onClick={props.onClick}>
        <span className="folder-chip__emoji">{props.emoji}</span>
        <span className="folder-chip__label">{props.label}</span>
        <span className="folder-chip__count">{props.count}</span>
      </button>
      {props.onEdit && (
        <button className="folder-chip__edit" onClick={props.onEdit} aria-label={`Edit ${props.label}`} title="Edit folder">
          <Icon name="edit" size={15} />
        </button>
      )}
    </div>
  )
}

function Editor(props: {
  script: Script
  folders: Folder[]
  narrow: boolean
  onBack: () => void
  onChange: (patch: Partial<Script>, immediate?: boolean) => void
  onDelete: () => void
  onPlay: (ideas?: boolean) => void
  onSendToScreen: (ideas?: boolean) => void
}) {
  const { script: s } = props
  const [ideasView, setIdeasView] = useState(() => viewFor(s.id) === 'ideas')
  const showIdeas = (on: boolean) => {
    setIdeasView(on)
    rememberView(s.id, on ? 'ideas' : null)
  }
  const isCards = !ideasView && s.mode === 'cards'
  const isScript = !ideasView && !isCards
  const words = countWords(s.body)
  const cs = cardStats(s.body)
  const ideaCount = parseIdeas(s.ideas ?? '').length
  const ready = ideasView ? ideaCount > 0 : isCards ? cs.cards > 0 : words > 0
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!isCards && !s.body && !s.title) bodyRef.current?.focus()
    // only on mount of a new script
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText()
      if (text) props.onChange({ body: s.body ? `${s.body}\n\n${text}` : text }, true)
    } catch {
      bodyRef.current?.focus()
    }
  }

  function setMode(mode: 'script' | 'cards') {
    showIdeas(false)
    if (mode === (s.mode ?? 'script')) return
    // Each video keeps both versions: switching shows the other one and keeps this one.
    const other = s.altBody ?? ''
    const body = other
    props.onChange({ mode, body, altBody: s.body }, true)
  }

  return (
    <div className="editor__inner">
      <div className="editor__bar">
        {props.narrow && (
          <button className="icon-btn" onClick={props.onBack} aria-label="Back to scripts">
            <Icon name="back" />
          </button>
        )}
        <div className="seg seg--mode" role="tablist" aria-label="Type">
          <button role="tab" aria-selected={isScript} className={isScript ? 'is-on' : ''} onClick={() => setMode('script')}>
            <Icon name="text" size={15} /> Script
            {!isScript && hasVersion(s, 'script') && <i className="seg__dot" title="This video has a script" />}
          </button>
          <button role="tab" aria-selected={isCards} className={isCards ? 'is-on' : ''} onClick={() => setMode('cards')}>
            <Icon name="cards" size={15} /> Cue cards
            {!isCards && hasVersion(s, 'cards') && <i className="seg__dot" title="This video has cue cards" />}
          </button>
          <button role="tab" aria-selected={ideasView} className={ideasView ? 'is-on' : ''} onClick={() => showIdeas(true)}>
            <Icon name="list" size={15} /> Ideas
            {!ideasView && !!s.ideas?.trim() && <i className="seg__dot" title="This video has ideas" />}
          </button>
        </div>
        <select
          className="select"
          value={s.folderId ?? ''}
          onChange={(e) => props.onChange({ folderId: e.target.value || null }, true)}
          aria-label="Folder"
        >
          <option value="">No folder</option>
          {props.folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <select
          className="select"
          value={s.status ?? 'idea'}
          onChange={(e) => props.onChange({ status: e.target.value as VideoStatus }, true)}
          aria-label="Status"
          title="Status in your Content CRM"
        >
          {VIDEO_STATUSES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
        <div className="spacer" />
        <button className="icon-btn" onClick={props.onDelete} aria-label="Delete" title="Delete">
          <Icon name="trash" />
        </button>
      </div>

      <input
        className="editor__title"
        value={s.title}
        placeholder={isCards ? 'Video idea' : 'Name your script'}
        onChange={(e) => props.onChange({ title: e.target.value })}
        aria-label="Title"
      />

      {ideasView ? (
        <div className="editor__paper">
          <textarea
            className="editor__body editor__body--ideas"
            value={s.ideas ?? ''}
            placeholder={'One rough idea per line.\n\n1 Nobody asks questions if nobody knows\n2 Make it for one stranger\n3 …'}
            onChange={(e) => props.onChange({ ideas: e.target.value })}
            aria-label="Ideas"
            autoFocus
          />
        </div>
      ) : isCards ? (
        <CardEditor key={s.id} body={s.body} onChange={(body) => props.onChange({ body })} />
      ) : (
        <div className="editor__paper">
          <textarea
            ref={bodyRef}
            className="editor__body"
            value={s.body}
            placeholder="Paste or type your script here."
            onChange={(e) => props.onChange({ body: e.target.value })}
            aria-label="Script text"
          />
          {!s.body && (
            <button className="paste-pill" onClick={pasteFromClipboard}>
              Paste from clipboard
            </button>
          )}
        </div>
      )}

      {s.notes && (
        <details className="notes">
          <summary>Research notes</summary>
          <pre className="notes__body">{s.notes}</pre>
        </details>
      )}

      <div className="editor__foot">
        <div className="stats">
          {ideasView ? (
            <span className="stat">
              <b>{ideaCount}</b> {ideaCount === 1 ? 'idea' : 'ideas'}
            </span>
          ) : isCards ? (
            <>
              <span className="stat">
                <b>{cs.cards}</b> cards
              </span>
              <span className="stat">
                <b>{cs.points}</b> points
              </span>
            </>
          ) : (
            <>
              <span className="stat">
                <b>{words}</b> words
              </span>
              <span className="stat">
                <b>~{readTime(words)}</b> to read
              </span>
            </>
          )}
        </div>
        <div className="foot-actions">
          <button
            className="btn btn--ghost screen-btn"
            onClick={() => props.onSendToScreen(ideasView)}
            disabled={!ready}
            title="Show it on a second screen, such as an Elgato Prompter, and control it from here"
          >
            <Icon name="screen" size={20} />
            <span className="screen-btn__text">
              <b>On my Prompter</b>
              <small>Second screen</small>
            </span>
          </button>
          <button className="play-btn" onClick={() => props.onPlay(ideasView)} disabled={!ready}>
            <Icon name={ideasView ? 'list' : isCards ? 'cards' : 'play'} size={20} />
            <span>{isScript ? 'Roll it' : 'Present'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

/** Cue cards as one plain text box: an empty line starts a new card, and each card's first line is its heading. */
function CardEditor({ body, onChange }: { body: string; onChange: (body: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const plain = toPlainCards(body)
    if (plain !== body) onChange(plain)
    if (!body.trim()) ref.current?.focus()
    // only when a deck is first opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const text = toPlainCards(body)
  const cards = parseCards(text)

  async function paste() {
    try {
      const t = await navigator.clipboard.readText()
      if (t) onChange(text ? `${text}\n\n${t}` : t)
    } catch {
      ref.current?.focus()
    }
  }

  return (
    <div className="card-text">
      <div className="editor__paper">
        <textarea
          ref={ref}
          className="editor__body"
          value={text}
          placeholder={'Paste your script here.\n\nPress Enter twice to start a new card.\nThe first line of each card is its heading.'}
          onChange={(e) => onChange(e.target.value)}
          aria-label="Cue cards"
        />
        {!text && (
          <button className="paste-pill" onClick={paste}>
            Paste from clipboard
          </button>
        )}
      </div>
      <div className="card-text__foot">
        <ol className="card-text__chips" aria-label="Cards">
          {cards.map((c, i) => (
            <li key={i} title={[c.title, ...c.bullets].join('\n')}>
              <b>{i + 1}</b> {c.title}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

function Modal({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true">
        {children}
      </div>
    </div>
  )
}

function PasscodeDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (p: string) => Promise<void> }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!value.trim()) return
    setBusy(true)
    setError('')
    try {
      await onSubmit(value.trim())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal onClose={onClose}>
      <form onSubmit={submit}>
        <h3 className="modal__title modal__title--form">Connect to Claude</h3>
        <p className="modal__body" style={{ marginTop: -6, marginBottom: 14 }}>
          Enter your Talk passcode once. Scripts and cue cards Claude prepares for you will then appear here
          automatically.
        </p>
        <input
          className="input"
          type="password"
          autoFocus
          autoComplete="current-password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Passcode"
          aria-label="Passcode"
        />
        {error && <p className="form-error">{error}</p>}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--mint" disabled={busy || !value.trim()}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function FolderDialog(props: {
  folder?: Folder
  onClose: () => void
  onSave: (d: { name: string; color: FolderColor; emoji: string }, existing?: Folder) => void
  onDelete: (f: Folder) => void
}) {
  const [name, setName] = useState(props.folder?.name ?? '')
  const color: FolderColor = props.folder?.color ?? 'mint'
  const emoji = props.folder?.emoji ?? ''

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (name.trim()) props.onSave({ name: name.trim(), color, emoji }, props.folder)
  }

  return (
    <Modal onClose={props.onClose}>
      <form onSubmit={submit}>
        <h3 className="modal__title modal__title--form">{props.folder ? 'Rename folder' : 'New folder'}</h3>
        <input
          className="input"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Folder name"
          aria-label="Folder name"
          maxLength={40}
        />
        <div className="modal__actions">
          {props.folder && (
            <button type="button" className="btn btn--ghost btn--danger-text" onClick={() => props.onDelete(props.folder!)}>
              <Icon name="trash" size={16} /> Delete
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="btn btn--ghost" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--mint" disabled={!name.trim()}>
            {props.folder ? 'Save' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

/** Talk's mark: a speech bubble holding two lines of a script. */
/** The ideas version of a video, ready to present. */
function asIdeas(s: Script): Script {
  return { ...s, mode: 'ideas', body: s.ideas ?? '' }
}

function hasVersion(s: Script, v: 'script' | 'cards') {
  const cur = s.mode === 'cards' ? 'cards' : 'script'
  return !!(cur === v ? s.body : s.altBody)?.trim()
}

const VIEW_KEY = 'talk.view'
function viewFor(id: string): string | null {
  try {
    return JSON.parse(localStorage.getItem(VIEW_KEY) || '{}')[id] ?? null
  } catch {
    return null
  }
}
function rememberView(id: string, v: string | null) {
  try {
    const m = JSON.parse(localStorage.getItem(VIEW_KEY) || '{}')
    if (v) m[id] = v
    else delete m[id]
    localStorage.setItem(VIEW_KEY, JSON.stringify(m))
  } catch {
    /* ignore */
  }
}

function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg className="brand__mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill="currentColor" />
      <path
        d="M6.4 5.8h11.2a1.9 1.9 0 0 1 1.9 1.9v6.6a1.9 1.9 0 0 1-1.9 1.9h-6.3l-3.6 3v-3H6.4a1.9 1.9 0 0 1-1.9-1.9V7.7a1.9 1.9 0 0 1 1.9-1.9z"
        fill="var(--bg)"
      />
      <rect x="7.4" y="8.9" width="9.2" height="1.7" rx="0.85" fill="currentColor" />
      <rect x="7.4" y="11.9" width="5.6" height="1.7" rx="0.85" fill="currentColor" />
    </svg>
  )
}
