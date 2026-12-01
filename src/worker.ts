// Keeps the status bar item and the panel current: how long the prompt cache of each recent
// Claude chat stays warm. Reads the time, size and cache lifetime of each chat's last request
// from the end of Claude Code's own transcript files; never the conversation's text.
import { execFile } from 'node:child_process'
import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { describe, parseTail, rowOf, type Board, type Chat, type Group, type LastRequest, type Presence, type Row } from './cache'
import './protocol'

const ITEM = 'cache'
const PANEL = 'chats'
// Orca does not tell a worker its own key: a development folder's, then the published copy's.
const PLUGIN_KEYS = ['local.cache-clock', 'kautiontape.cache-clock']
const TICK_MS = 30_000
const RECENT_MS = 12 * 60 * 60 * 1000 // a chat idle longer than this is left off unless open
const MAX_CHATS = 60
const projects = join(homedir(), '.claude', 'projects')

const paths = new Map<string, string>() // session id -> transcript path
const tails = new Map<string, { mtimeMs: number; last: LastRequest | null }>()

async function findTranscript(sessionId: string): Promise<string | null> {
  const known = paths.get(sessionId)
  if (known) return known
  for (const dir of await readdir(projects).catch(() => [])) {
    const path = join(projects, dir, `${sessionId}.jsonl`)
    if (await stat(path).then(() => true, () => false)) {
      paths.set(sessionId, path)
      return path
    }
  }
  return null
}

/** The last request of a session, read from the transcript's end, re-read only when it grew. */
async function lastRequest(sessionId: string): Promise<LastRequest | null> {
  const path = await findTranscript(sessionId)
  if (!path) return null
  const { size, mtimeMs } = await stat(path)
  const cached = tails.get(sessionId)
  if (cached && cached.mtimeMs === mtimeMs) return cached.last
  const file = await open(path, 'r')
  let last: LastRequest | null = null
  try {
    // One big tool result can fill the end of the file: widen the window until a request shows.
    for (let want = 256 * 1024; last === null; want *= 4) {
      const length = Math.min(want, size)
      const buffer = new Uint8Array(length)
      await file.read(buffer, 0, length, size - length)
      last = parseTail(new TextDecoder().decode(buffer))
      if (length === size || want >= 16 * 1024 * 1024) break
    }
  } finally {
    await file.close()
  }
  tails.set(sessionId, { mtimeMs, last })
  return last
}

type Found = { sessionId: string; workspaceId: string | null; chat: Chat; presence: Presence }

export default function activate(orca: OrcaWorkerApi): void {
  let board: Board = { open: [], closed: [] }
  let shown = ''
  let running: Promise<void> | null = null

  /**
   * Every Claude chat that has a tab in Orca, and every one used lately, with its last request.
   * A tab counts only when Orca names the session it holds. One it does not name is most often
   * an empty or cleared chat, so guessing it holds the workspace's last session shows context
   * that is not there.
   */
  const gather = async (workspaceIds: readonly string[]): Promise<Found[]> => {
    const { sessions } = await orca.host.call('agent.listSessions', { limit: 200 })
    const claude = sessions.filter((s) => s.agent === 'claude').sort((a, b) => b.updatedAt - a.updatedAt)
    const presence = new Map<string, Presence>()
    for (const workspaceId of workspaceIds) {
      const { agents } = await orca.host.call('agents.list', { workspaceId }).catch(() => ({ agents: [] }))
      const tabs = agents.filter((a) => a.agent === 'claude')
      for (const tab of tabs) {
        if (tab.sessionId) presence.set(tab.sessionId, tab.state === 'working' ? 'working' : tab.state === 'done' ? 'open' : 'waiting')
      }
    }
    const now = Date.now()
    const found: Found[] = []
    for (const session of claude) {
      const where = presence.get(session.sessionId) ?? 'closed'
      if (where === 'closed' && now - session.updatedAt > RECENT_MS) continue
      const last = await lastRequest(session.sessionId).catch(() => null)
      if (!last) continue
      found.push({ sessionId: session.sessionId, workspaceId: session.workspaceId, presence: where, chat: { title: session.title, isWorking: where === 'working', last } })
      if (found.length === MAX_CHATS) break
    }
    return found.sort((a, b) => b.chat.last.at - a.chat.last.at)
  }

  const refreshNow = async (): Promise<void> => {
    try {
      const [context, { workspaces }] = await Promise.all([orca.host.call('workspace.readContext'), orca.host.call('workspace.list')])
      const found = await gather(workspaces.map((w) => w.id))
      const now = Date.now()
      const names = new Map(workspaces.map((w) => [w.id, w.project && w.project !== w.name ? `${w.project} / ${w.name}` : w.name]))
      const nameOf = (workspaceId: string | null) => names.get(workspaceId ?? '') ?? 'Other'
      const byWorkspace = new Map<string, Group>()
      const closed: Row[] = []
      for (const f of found) {
        const row = rowOf(f.sessionId, f.workspaceId, f.chat, f.presence, now)
        if (f.presence === 'closed') {
          closed.push({ ...row, detail: `${nameOf(f.workspaceId)} · ${row.detail}` })
          continue
        }
        const key = f.workspaceId ?? 'none'
        const group = byWorkspace.get(key) ?? { key, name: nameOf(f.workspaceId), rows: [] }
        group.rows.push(row)
        byWorkspace.set(key, group)
      }
      // The focused workspace's group leads, as its chats are the ones on screen.
      const focused = context?.workspaceId
      const open = [...byWorkspace.values()].sort((a, b) => Number(b.key === focused) - Number(a.key === focused))
      board = { open, closed }
      orca.panels.post('cache.changed', board)

      // The status bar counts only the focused workspace's open tabs: those are a send away.
      const status = describe(found.filter((f) => f.workspaceId === focused && f.presence !== 'closed').map((f) => f.chat), now)
      if (status.text !== shown) {
        shown = status.text
        orca.log(`${status.text} | ${status.lines.join(' | ')}`)
      }
      await orca.host.call('statusBar.update', { id: ITEM, text: status.text, tone: status.tone, tooltip: `${status.tooltip}\nClick for every chat` })
    } catch (error) {
      orca.log(`refresh failed: ${String(error)}`)
    }
  }
  /** One read at a time; a caller during a read waits for that one. */
  const refresh = (): Promise<void> => (running ??= refreshNow().finally(() => (running = null)))

  orca.panels.handle('cache.get', async () => {
    await refresh()
    return board
  })
  orca.panels.handle('cache.goto', async ({ workspaceId }) => {
    const { opened } = await orca.host.call('workspace.open', { workspaceId })
    return { opened }
  })
  // Pressing the status bar item opens the panel. A worker has no call for that, so it asks the
  // CLI, which is not on a worker's PATH: try where Orca keeps its own copy first.
  const cli = [process.env.ORCA_CLI_COMMAND, join(homedir(), '.config', 'orca', 'linux-orca-cli-shim', 'orca'), 'orca'].filter(
    (path): path is string => Boolean(path)
  )
  const attempts = cli.flatMap((command) => PLUGIN_KEYS.map((key) => ({ command, key })))
  const openPanel = (index = 0): void => {
    const attempt = attempts[index]
    if (!attempt) return orca.log('could not open the panel: no orca CLI opened it')
    execFile(attempt.command, ['plugin', 'open', attempt.key, '--panel', PANEL], (error) => {
      if (error) openPanel(index + 1)
    })
  }
  orca.commands.register('cache-clock.show', () => {
    void refresh()
    openPanel()
  })
  orca.events.on('workspace.changed', () => refresh())
  orca.events.on('agent.status.changed', () => refresh())
  setInterval(() => void refresh(), TICK_MS)
  void refresh()
}
