import { useMemo, useState } from 'react'
import { type Folder, type Script, type VideoStatus, VIDEO_STATUSES } from '../db'
import { Icon } from './Icon'

type SortKey = 'updated' | 'status' | 'title' | 'publish'

const STATUS_HELP: Record<VideoStatus, string> = {
  idea: 'Just a title for now',
  planning: 'Working out the points',
  ready: 'Script or cards ready',
  recorded: 'Filmed, not edited',
  editing: 'In the edit',
  published: 'Live on YouTube',
}

export function statusLabel(s: VideoStatus) {
  return VIDEO_STATUSES.find((x) => x.id === s)?.label ?? s
}

function shortDate(ms: number) {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/** Content CRM: every video idea in one table, with a status for each. */
export function Crm(props: {
  scripts: Script[]
  folders: Folder[]
  narrow: boolean
  onShowFolders: () => void
  onAdd: (title: string) => void
  onPatch: (id: string, patch: Partial<Script>) => void
  onOpen: (s: Script) => void
}) {
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState<VideoStatus | 'all'>('all')
  const [sort, setSort] = useState<SortKey>('updated')
  const [query, setQuery] = useState('')
  const folderName = useMemo(() => new Map(props.folders.map((f) => [f.id, f.name])), [props.folders])

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: props.scripts.length }
    for (const s of props.scripts) c[s.status ?? 'idea'] = (c[s.status ?? 'idea'] ?? 0) + 1
    return c
  }, [props.scripts])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const order = (s: Script) => VIDEO_STATUSES.findIndex((x) => x.id === (s.status ?? 'idea'))
    return props.scripts
      .filter((s) => status === 'all' || (s.status ?? 'idea') === status)
      .filter((s) => !q || s.title.toLowerCase().includes(q))
      .sort((a, b) => {
        if (sort === 'title') return (a.title || '').localeCompare(b.title || '')
        if (sort === 'status') return order(a) - order(b) || b.updatedAt - a.updatedAt
        if (sort === 'publish') return (a.publishDate || '9999').localeCompare(b.publishDate || '9999')
        return b.updatedAt - a.updatedAt
      })
  }, [props.scripts, status, sort, query])

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    const t = draft.trim()
    if (!t) return
    props.onAdd(t)
    setDraft('')
  }

  const th = (key: SortKey, label: string, className?: string) => (
    <th className={className}>
      <button className={`crm__sort ${sort === key ? 'is-on' : ''}`} onClick={() => setSort(key)}>
        {label}
        {sort === key && <Icon name="down" size={12} />}
      </button>
    </th>
  )

  return (
    <section className="panel crm">
      <div className="crm__head">
        {props.narrow && (
          <button className="icon-btn" onClick={props.onShowFolders} aria-label="Show folders">
            <Icon name="folder" />
          </button>
        )}
        <div className="crm__titles">
          <h2>Content CRM</h2>
          <p>Every video idea in one place. Set a status as each one moves along.</p>
        </div>
        <label className="search crm__search">
          <Icon name="search" size={16} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search titles…" aria-label="Search titles" />
        </label>
      </div>

      <form className="crm__add" onSubmit={add}>
        <Icon name="plus" size={16} />
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add a video title and press Enter"
          aria-label="New video title"
        />
        <button className="btn btn--mint btn--sm" type="submit" disabled={!draft.trim()}>
          Add
        </button>
      </form>

      <div className="crm__filters" role="tablist" aria-label="Status">
        <button role="tab" aria-selected={status === 'all'} className={status === 'all' ? 'is-on' : ''} onClick={() => setStatus('all')}>
          All <span>{counts.all ?? 0}</span>
        </button>
        {VIDEO_STATUSES.map((s) => (
          <button
            key={s.id}
            role="tab"
            aria-selected={status === s.id}
            className={status === s.id ? 'is-on' : ''}
            onClick={() => setStatus(s.id)}
            title={STATUS_HELP[s.id]}
          >
            <i className={`dot dot--${s.id}`} />
            {s.label} <span>{counts[s.id] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="crm__table-wrap">
        {rows.length ? (
          <table className="crm__table">
            <thead>
              <tr>
                {th('title', 'Title')}
                {th('status', 'Status')}
                <th className="crm__col-type">Type</th>
                <th className="crm__col-folder">Folder</th>
                {th('publish', 'Publish date', 'crm__col-date')}
                {th('updated', 'Updated')}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className="crm__title">
                    <button onClick={() => props.onOpen(s)} title="Open">
                      {s.title || 'Untitled'}
                    </button>
                  </td>
                  <td>
                    <label className={`status-select status--${s.status ?? 'idea'}`}>
                      <i className={`dot dot--${s.status ?? 'idea'}`} />
                      <select
                        value={s.status ?? 'idea'}
                        onChange={(e) => props.onPatch(s.id, { status: e.target.value as VideoStatus })}
                        aria-label={`Status of ${s.title || 'Untitled'}`}
                      >
                        {VIDEO_STATUSES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </td>
                  <td className="crm__muted crm__col-type">{s.mode === 'cards' ? 'Cue cards' : 'Script'}</td>
                  <td className="crm__muted crm__col-folder">{(s.folderId && folderName.get(s.folderId)) || '—'}</td>
                  <td className="crm__col-date">
                    <input
                      type="date"
                      className="crm__date"
                      value={s.publishDate ?? ''}
                      onChange={(e) => props.onPatch(s.id, { publishDate: e.target.value || undefined })}
                      aria-label={`Publish date of ${s.title || 'Untitled'}`}
                    />
                  </td>
                  <td className="crm__muted">{shortDate(s.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="empty">
            <p className="empty__title">{props.scripts.length ? 'Nothing in this status' : 'No videos yet'}</p>
            <p className="empty__body">
              {props.scripts.length ? 'Pick another status above.' : 'Type a video title above and press Enter.'}
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
