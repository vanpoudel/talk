// Cue cards: a light text format kept in a script's body, so backups and imports
// keep working unchanged.
//
//   # Card title
//   - bullet point
//   - another point
//
//   # Next card
//   - ...
//
// Lines that start with "#" begin a card. Every other non-empty line is a bullet
// ("-", "*", "•" or "1." prefixes are optional).

export interface Card {
  title: string
  bullets: string[]
}

/** What the card editor holds while typing: bullets as raw lines, blank lines allowed. */
export interface CardDraft {
  title: string
  text: string
}

export function parseCards(body: string): Card[] {
  const cards: Card[] = []
  let cur: Card | null = null
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('#')) {
      cur = { title: line.replace(/^#+\s*/, ''), bullets: [] }
      cards.push(cur)
      continue
    }
    if (!cur) {
      cur = { title: '', bullets: [] }
      cards.push(cur)
    }
    cur.bullets.push(line.replace(/^([-*•]|\d+[.)])\s+/, ''))
  }
  return cards
}

export function draftsFromBody(body: string): CardDraft[] {
  return parseCards(body).map((c) => ({ title: c.title, text: c.bullets.join('\n') }))
}

export function serializeDrafts(drafts: CardDraft[]): string {
  return drafts
    .map((d) => {
      const bullets = d.text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `- ${l.replace(/^([-*•]|\d+[.)])\s+/, '')}`)
      if (!d.title.trim() && !bullets.length) return ''
      return [`# ${d.title.trim()}`, ...bullets].join('\n')
    })
    .filter(Boolean)
    .join('\n\n')
}

/** A simple freestyle outline to start from. */
export const STARTER_CARDS: CardDraft[] = [
  { title: 'Hook', text: '' },
  { title: 'Why it matters', text: '' },
  { title: 'Main point', text: '' },
  { title: 'Example', text: '' },
  { title: 'Wrap up and call to action', text: '' },
]

export function cardStats(body: string) {
  const cards = parseCards(body)
  const points = cards.reduce((n, c) => n + c.bullets.length, 0)
  return { cards: cards.length, points }
}
