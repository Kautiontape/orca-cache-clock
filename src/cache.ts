// Pure logic: what a Claude Code transcript says about its prompt cache, and how to word it.

export const HOUR = 60 * 60 * 1000
export const FIVE_MIN = 5 * 60 * 1000
const SOON = 10 * 60 * 1000

/** The last main-loop request a transcript records. */
export type LastRequest = { at: number; tokens: number; ttl: number; model: string }

/** Where a chat stands in Orca: a tab that is working, waiting on the person or idle, or no tab Orca reports. */
export type Presence = 'working' | 'waiting' | 'open' | 'closed'
export type Chat = { title: string; isWorking: boolean; last: LastRequest }
export type Phase = 'live' | 'warm' | 'soon' | 'cold'
/** One chat as the panel draws it. */
export type Row = { key: string; workspaceId: string | null; title: string; presence: Presence; phase: Phase; label: string; detail: string }
/** A workspace's chats, newest request first. */
export type Group = { key: string; name: string; rows: Row[] }
/** What the panel draws: open tabs by workspace, then the chats with no tab, each named with its workspace. */
export type Board = { open: Group[]; closed: Row[] }
export type Tone = 'neutral' | 'success' | 'warning' | 'danger'
export type Status = { text: string; tone: Tone; tooltip: string; lines: string[] }

type Usage = {
  input_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  cache_creation?: { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number }
}

/**
 * Reads the end of a transcript (JSONL text, possibly starting mid-line) for the newest
 * main-loop assistant message. The cache's lifetime is the newest write's: 1 h or 5 min.
 */
export function parseTail(text: string): LastRequest | null {
  const lines = text.split('\n')
  let found: Omit<LastRequest, 'ttl'> | null = null
  let ttl: number | null = null
  for (let i = lines.length - 1; i >= 0 && (found === null || ttl === null); i--) {
    const line = lines[i]
    if (!line || !line.includes('"type":"assistant"')) continue
    let row: { type?: string; isSidechain?: boolean; timestamp?: string; message?: { model?: string; usage?: Usage } }
    try {
      row = JSON.parse(line)
    } catch {
      continue // the cut first line
    }
    const usage = row.message?.usage
    if (row.type !== 'assistant' || row.isSidechain || !usage || !row.timestamp) continue
    if (row.message?.model === '<synthetic>') continue
    if (found === null) {
      const at = Date.parse(row.timestamp)
      if (Number.isNaN(at)) continue
      found = {
        at,
        tokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
        model: row.message?.model ?? ''
      }
    }
    if (ttl === null) {
      if ((usage.cache_creation?.ephemeral_1h_input_tokens ?? 0) > 0) ttl = HOUR
      else if ((usage.cache_creation?.ephemeral_5m_input_tokens ?? 0) > 0) ttl = FIVE_MIN
    }
  }
  return found ? { ...found, ttl: ttl ?? HOUR } : null
}

export const span = (ms: number): string => {
  const m = Math.max(0, Math.floor(ms / 60000))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

const clock = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

const short = (title: string): string => (title.length > 42 ? `${title.slice(0, 41)}…` : title)

const phaseOf = (chat: Chat, now: number): Phase => {
  if (chat.isWorking) return 'live'
  const left = chat.last.at + chat.last.ttl - now
  return left <= 0 ? 'cold' : left < SOON ? 'soon' : 'warm'
}

const phrase = (chat: Chat, now: number): string => {
  const expires = chat.last.at + chat.last.ttl
  switch (phaseOf(chat, now)) {
    case 'live':
      return 'working now'
    case 'cold':
      return `cold, idle ${span(now - chat.last.at)}`
    default:
      return `${span(expires - now)} left (until ${clock(expires)})`
  }
}

/** The status bar item for the chats of the focused workspace. */
export function describe(chats: readonly Chat[], now: number): Status {
  if (chats.length === 0) {
    return { text: 'Cache –', tone: 'neutral', tooltip: 'Prompt cache: no Claude chat is open in this workspace', lines: [] }
  }
  const lines = chats.map((chat) => `${short(chat.title)}: ${phrase(chat, now)} · ${Math.round(chat.last.tokens / 1000)}k`)
  const phases = chats.map((chat) => phaseOf(chat, now))
  const count = (phase: Phase) => phases.filter((p) => p === phase).length
  const tooltip = lines.join('\n')

  if (chats.length === 1) {
    const [chat] = chats as [Chat]
    const [phase] = phases as [Phase]
    const expires = chat.last.at + chat.last.ttl
    const text =
      phase === 'live' ? 'Cache warm' : phase === 'cold' ? `Cache cold ${span(now - chat.last.at)}` : `Cache ${span(expires - now)} left`
    const tone: Tone = phase === 'cold' ? 'danger' : phase === 'soon' ? 'warning' : 'success'
    return { text, tone, tooltip, lines }
  }

  const warm = count('live') + count('warm')
  const parts = [
    warm > 0 ? `${warm} warm` : '',
    count('soon') > 0 ? `${count('soon')} ending` : '',
    count('cold') > 0 ? `${count('cold')} cold` : ''
  ].filter(Boolean)
  const tone: Tone = count('soon') > 0 ? 'warning' : count('cold') > 0 ? 'neutral' : 'success'
  return { text: `Cache ${parts.join(' · ')}`, tone, tooltip, lines }
}

const PRESENCE: Record<Presence, string> = { working: 'Working', waiting: 'Waiting on you', open: 'Open', closed: 'Not running' }

/** One chat's row: a short label for its badge and a line of detail under its title. */
export function rowOf(key: string, workspaceId: string | null, chat: Chat, presence: Presence, now: number): Row {
  const phase = phaseOf(chat, now)
  const expires = chat.last.at + chat.last.ttl
  const size = `${Math.round(chat.last.tokens / 1000)}k`
  const label =
    phase === 'live' ? 'working' : phase === 'cold' ? `cold ${span(now - chat.last.at)}` : `${span(expires - now)} left`
  const cache = phase === 'live' ? '' : phase === 'cold' ? ` · expired ${clock(expires)}` : ` · warm until ${clock(expires)}`
  return { key, workspaceId, title: chat.title, presence, phase, label, detail: `${PRESENCE[presence]} · ${size}${cache}` }
}
