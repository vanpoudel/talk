// Cue cards are plain text kept in a script's body.
//
//   First line of a card (shown as its heading)
//   a point
//   another point
//
//   First line of the next card
//   ...
//
// An empty line starts a new card. The first line of each card is its heading and
// the rest are its points. A line holding only a number (1, 2. or 3)) also
// starts a new card, so numbered sections split by themselves. Older decks written as "# Title" / "- point" still work.

export interface Card {
  title: string
  bullets: string[]
}

const BULLET = /^([-*•]|\d+[.)])\s+/

function isLegacy(body: string) {
  return /^\s*#/m.test(body)
}

function parseLegacy(body: string): Card[] {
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
    cur.bullets.push(line.replace(BULLET, ''))
  }
  return cards
}

export function parseCards(body: string): Card[] {
  if (isLegacy(body)) return parseLegacy(body)
  return body
    .replace(/\r\n?/g, '\n')
    // A line holding only a section number ("1", "2." or "3)") also starts a new card.
    .replace(/^[ \t]*\d{1,2}[.):]?[ \t]*$/gm, '')
    .split(/\n[ \t]*\n/)
    .map((block) =>
      block
        .split('\n')
        .map((l) => l.trim().replace(BULLET, ''))
        .filter(Boolean),
    )
    .filter((lines) => lines.length > 0)
    .map(([title, ...bullets]) => ({ title, bullets }))
}

/** Plain text for the editor: older "# Title / - point" decks are rewritten once. */
export function toPlainCards(body: string): string {
  if (!isLegacy(body)) return body
  return parseLegacy(body)
    .map((c) => [c.title, ...c.bullets].filter(Boolean).join('\n'))
    .filter(Boolean)
    .join('\n\n')
}

export function cardStats(body: string) {
  const cards = parseCards(body)
  const points = cards.reduce((n, c) => n + c.bullets.length, 0)
  return { cards: cards.length, points }
}

/** Ideas only: one rough idea per line. Numbers and bullets at the start are dropped. */
export function parseIdeas(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim().replace(/^(\d{1,2}[.):-]?|[-*•])\s*/, '').trim())
    .filter(Boolean)
}

/** What a deck shows: cue cards, or each idea as its own line. */
export function deckCards(script: { mode?: string; body: string }): Card[] {
  return script.mode === 'ideas' ? parseIdeas(script.body).map((title) => ({ title, bullets: [] })) : parseCards(script.body)
}
