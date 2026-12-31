// Inbox: scripts and cue cards that Claude prepares from chat. Stored on the server
// (Cloudflare KV); the app pulls them into this device's library. Sending the same id
// again with a newer updatedAt updates the script here.

import { type Folder, type Script, type VideoStatus, listFolders, listScripts, putFolder, putScript, deleteScript, uid } from './db'
import { loadPrefs } from './ideas'

export interface InboxItem {
  id: string
  title: string
  body: string
  mode?: 'script' | 'cards'
  /** Optional: both versions of one video. */
  script?: string
  cards?: string
  ideas?: string
  /** Removes this item from the app. */
  deleted?: boolean
  folder?: string
  notes?: string
  status?: VideoStatus
  publishDate?: string
  updatedAt: number
}

const SEEN_KEY = 'tele24.inbox.seen'

function loadSeen(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}')
  } catch {
    return {}
  }
}

export class InboxError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/** Pulls new or updated items. Returns the scripts that were added or changed. */
export async function syncInbox(passcode = loadPrefs().passcode): Promise<{ added: Script[]; updated: Script[]; removed: Script[] }> {
  if (!passcode) throw new InboxError('no_passcode', 'Enter your passcode to sync.')
  const res = await fetch('/api/inbox', { headers: { 'x-tele24-passcode': passcode } })
  if (!res.ok) {
    let code = 'http'
    let message = `Sync failed (${res.status}).`
    try {
      const j = await res.json()
      code = j.error ?? code
      message = j.message ?? message
    } catch {
      /* keep */
    }
    throw new InboxError(code, message)
  }
  const { items } = (await res.json()) as { items: InboxItem[] }
  const seen = loadSeen()
  const fresh = (items ?? []).filter((i) => i && i.id && (typeof i.body === 'string' || i.deleted) && (seen[i.id] ?? 0) < (i.updatedAt ?? 1))
  if (!fresh.length) return { added: [], updated: [], removed: [] }

  const folders = await listFolders()
  const existing = new Map((await listScripts()).map((s) => [s.id, s]))
  const folderFor = async (name?: string): Promise<string | null> => {
    if (!name) return null
    let f: Folder | undefined = folders.find((x) => x.name.toLowerCase() === name.toLowerCase())
    if (!f) {
      f = { id: uid(), name, color: 'mint', emoji: '', createdAt: Date.now() }
      await putFolder(f)
      folders.push(f)
    }
    return f.id
  }

  const added: Script[] = []
  const updated: Script[] = []
  const removed: Script[] = []
  const now = Date.now()
  for (const item of fresh) {
    const prev = existing.get(item.id)
    seen[item.id] = item.updatedAt ?? 1
    if (item.deleted) {
      if (prev) {
        await deleteScript(item.id)
        removed.push(prev)
      }
      continue
    }
    const mode = item.mode === 'cards' ? 'cards' : 'script'
    const body = (mode === 'cards' ? item.cards : item.script) ?? item.body
    const alt = (mode === 'cards' ? item.script : item.cards) ?? prev?.altBody
    const s: Script = {
      id: item.id,
      title: item.title,
      body,
      altBody: alt,
      ideas: item.ideas ?? prev?.ideas,
      mode,
      notes: item.notes ?? prev?.notes,
      status: item.status ?? prev?.status,
      note: prev?.note,
      publishDate: item.publishDate ?? prev?.publishDate,
      folderId: prev ? prev.folderId : await folderFor(item.folder),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    }
    await putScript(s)
    ;(prev ? updated : added).push(s)
  }
  localStorage.setItem(SEEN_KEY, JSON.stringify(seen))
  return { added, updated, removed }
}
