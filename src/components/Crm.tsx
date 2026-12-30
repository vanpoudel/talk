import { useEffect, useMemo, useRef, useState } from 'react'
import { type Folder, type Script, type VideoStatus, VIDEO_STATUSES } from '../db'
import { Icon } from './Icon'

type SortKey = 'manual' | 'updated' | 'status' | 'title' | 'publish'

const STATUS_HELP: Record<VideoStatus, string> = {
  idea: 'Just a title for now',
  planning: 'Working out the points',
  ready: 'Script or cards ready',
  recorded: 'Filmed, not edited',
  editing: 'In the edit',
  published: 'Live on YouTube',
}

const statusOf = (s: Script): VideoStatus => s.status ?? 'idea'
const label = (s: VideoStatus) => VIDEO_STATUSES.find((x) => x.id === s)?.label ?? s

function typeLabel(s: Script) {
  const both = !!s.body.trim() && !!s.altBody?.trim()
  if (both) return 'Script + cards'
  return s.mode === 'cards' ? 'Cue cards' : 'Script'
}

function shortDate(ms: number) {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/** A cell that edits in place and saves on Enter or when you click away. */
function CellInput(props: {
  value: string
  placeholder?: string
  className?: string
  onSave: (v: string) => void
  onEnter?: () => void
  ariaLabel: string
  dataRow?: number
}) {
  const [v, setV] = useState(props.value)
  useEffect(() => setV(props.value), [props.value])
  const commit = () => {
    if (v !== props.value) props.onSave(v)
  }
  return (
    <input
      className={`cell-input ${props.className ?? ''}`}
      value={v}
      placeholder={props.placeholder}
      aria-label={props.ariaLabel}
      data-row={props.dataRow}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
          props.onEnter?.()
        } else if (e.key === 'Escape') {
          setV(props.value)
          ;(e.target as HTMLInputElement).blur()
        }
      }}
    />
  )
}

/** Content CRM: every video in one sheet, with a status for each. */
export function Crm(props: {
  scripts: Script[]
  folders: Folder[]
  narrow: boolean
  onShowFolders: () => void
  onAdd: (titles: string[]) => void
  onPatch: (id: string, patch: Partial<Script>) => void
  onOpen: (s: Script) => void
  onDelete: (s: Script) => void
}) {
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState<VideoStatus | 'all'>('all')
  const [sort, setSort] = useState<SortKey>('manual')
  const [query, setQuery] = useState('')
  const tableRef = useRef<HTMLTableElement>(null)
  const folderName = useMemo(() => new Map(props.folders.map((f) => [f.id, f.name])), [props.folders])

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: props.scripts.length }
    for (const s of props.scripts) c[statusOf(s)] = (c[statusOf(s)] ?? 0) + 1
    return c
  }, [props.scripts])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const order = (s: Script) => VIDEO_STATUSES.findIndex((x) => x.id === statusOf(s))
    return props.scripts
      .filter((s) => status === 'all' || statusOf(s) === status)
      .filter((s) => !q || s.title.toLowerCase().includes(q) || (s.note ?? '').toLowerCase().includes(q))
      .sort((a, b) => {
        if (sort === 'title') return (a.title || '').localeCompare(b.title || '')
        if (sort === 'status') return order(a) - order(b) || a.createdAt - b.createdAt
        if (sort === 'publish') return (a.publishDate || '9999').localeCompare(b.publishDate || '9999')
        if (sort === 'updated') return b.updatedAt - a.updatedAt
        return a.createdAt - b.createdAt // the order you added them
      })
  }, [props.scripts, status, sort, query])

  const addLines = (text: string) => {
    const titles = text
      .split(/\r?\n/)
      .map((t) => t.replace(/^\s*(\d+[.)]|[-*•])\s+/, '').trim())
      .filter(Boolean)
    if (titles.length) props.onAdd(titles)
  }

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    addLines(draft)
    setDraft('')
  }

  const focusRow = (row: number) => {
    const el = tableRef.current?.querySelector<HTMLInputElement>(`input.crm__title-input[data-row="${row}"]`)
    el?.focus()
    el?.select()
  }

  const exportCsv = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
    const head = ['#', 'Title', 'Status', 'Publish date', 'Note', 'Type', 'Folder', 'Updated']
    const lines = rows.map((s, i) =>
      [
        String(i + 1),
        s.title,
        label(statusOf(s)),
        s.publishDate ?? '',
        s.note ?? '',
        typeLabel(s),
        (s.folderId && folderName.get(s.folderId)) || '',
        new Date(s.updatedAt).toISOString().slice(0, 10),
      ]
        .map(esc)
        .join(','),
    )
    const blob = new Blob(['\ufeff' + [head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `talk-content-crm-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const th = (key: SortKey, text: string, className?: string) => (
    <th className={className}>
      <button className={`crm__sort ${sort === key ? 'is-on' : ''}`} onClick={() => setSort(sort === key ? 'manual' : key)}>
        {text}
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
          <p>
            {props.scripts.length} videos · {counts.published ?? 0} published · {counts.ready ?? 0} ready to record
          </p>
        </div>
        <label className="search crm__search">
          <Icon name="search" size={16} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search titles and notes…" aria-label="Search" />
        </label>
        <button className="btn btn--sm" onClick={exportCsv} title="Download as a CSV file for Excel or Google Sheets">
          <Icon name="download" size={15} /> <span className="hide-sm">Export CSV</span>
        </button>
      </div>

      <form className="crm__add" onSubmit={add}>
        <Icon name="plus" size={16} />
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text')
            if (text.includes('\n')) {
              e.preventDefault()
              addLines(text)
            }
          }}
          placeholder="Add a video title and press Enter, or paste a list to add many"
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
          <table className="crm__table" ref={tableRef}>
            <thead>
              <tr>
                <th className="crm__num">#</th>
                {th('title', 'Title')}
                {th('status', 'Status')}
                {th('publish', 'Publish date', 'crm__col-date')}
                <th className="crm__col-note">Note</th>
                <th className="crm__col-type">Type</th>
                {th('updated', 'Updated', 'crm__col-updated')}
                <th className="crm__actions" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((s, i) => (
                <tr key={s.id}>
                  <td className="crm__num">{i + 1}</td>
                  <td className="crm__title">
                    <CellInput
                      className="crm__title-input"
                      value={s.title}
                      placeholder="Untitled"
                      ariaLabel={`Title, row ${i + 1}`}
                      dataRow={i}
                      onSave={(v) => props.onPatch(s.id, { title: v })}
                      onEnter={() => focusRow(i + 1)}
                    />
                  </td>
                  <td>
                    <label className={`status-select status--${statusOf(s)}`}>
                      <i className={`dot dot--${statusOf(s)}`} />
                      <select
                        value={statusOf(s)}
                        onChange={(e) => props.onPatch(s.id, { status: e.target.value as VideoStatus })}
                        aria-label={`Status, row ${i + 1}`}
                      >
                        {VIDEO_STATUSES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </td>
                  <td className="crm__col-date">
                    <input
                      type="date"
                      className="crm__date"
                      value={s.publishDate ?? ''}
                      onChange={(e) => props.onPatch(s.id, { publishDate: e.target.value || undefined })}
                      aria-label={`Publish date, row ${i + 1}`}
                    />
                  </td>
                  <td className="crm__col-note">
                    <CellInput
                      value={s.note ?? ''}
                      placeholder="Add a note"
                      ariaLabel={`Note, row ${i + 1}`}
                      onSave={(v) => props.onPatch(s.id, { note: v || undefined })}
                    />
                  </td>
                  <td className="crm__muted crm__col-type">{typeLabel(s)}</td>
                  <td className="crm__muted crm__col-updated">{shortDate(s.updatedAt)}</td>
                  <td className="crm__actions">
                    <button className="icon-btn icon-btn--sm" onClick={() => props.onOpen(s)} title="Open cards or script" aria-label={`Open row ${i + 1}`}>
                      <Icon name="edit" size={14} />
                    </button>
                    <button className="icon-btn icon-btn--sm" onClick={() => props.onDelete(s)} title="Delete" aria-label={`Delete row ${i + 1}`}>
                      <Icon name="trash" size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="empty">
            <p className="empty__title">{props.scripts.length ? 'Nothing here' : 'No videos yet'}</p>
            <p className="empty__body">
              {props.scripts.length ? 'Try another status or search.' : 'Type a video title above and press Enter.'}
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
