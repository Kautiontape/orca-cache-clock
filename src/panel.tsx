// Every open or recent Claude chat with how long its prompt cache stays warm. Pressing a row
// shows the chat's workspace; Orca gives a plugin no way to pick the chat's own tab.
import { atom, Badge, Collapsible, EmptyState, IconButton, List, ListItem, plugin, read, Row, set, Stack, Text, type PanelContext, type Tone } from 'orca'
import type { Board, Phase, Row as ChatRow } from './cache'
import './protocol'

/** What the worker last reported; null until it answers. */
const board = atom<Board | null>(null)

const TONE: Record<Phase, Tone> = { live: 'accent', warm: 'success', soon: 'warning', cold: 'danger' }

const load = (): Promise<void> => plugin.request('cache.get').then((answer) => set(board, answer))
const goTo = (row: ChatRow): void => {
  if (row.workspaceId) void plugin.request('cache.goto', { workspaceId: row.workspaceId })
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('cache.changed', (payload) => set(board, payload)))
  void load()
}

const Chat = (row: ChatRow) => (
  <ListItem key={row.key} title={row.title} disabled={!row.workspaceId} onPress={() => goTo(row)}>
    <Row justify="between" align="center" gap="sm">
      <Text muted size="xs" truncate>
        {row.detail}
      </Text>
      <Badge tone={row.presence === 'closed' ? 'neutral' : TONE[row.phase]}>{row.label}</Badge>
    </Row>
  </ListItem>
)

export default function Panel() {
  const now = read(board)
  if (now === null) return <Text muted>Reading chats…</Text>
  if (now.open.length === 0 && now.closed.length === 0) {
    return <EmptyState icon="gauge" title="No Claude chats" description="Open chats, and ones used in the last 12 hours, show here." />
  }
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Text muted size="xs">A cold chat re-reads its whole context at full price on the next send. Press a chat to go to its workspace.</Text>
        <IconButton icon="refresh" label="Refresh" variant="ghost" size="sm" onPress={load} />
      </Row>
      {now.open.length === 0 ? <Text muted>No Claude chat is open in a tab.</Text> : null}
      {now.open.map((group) => (
        <Stack gap="xs" key={group.key}>
          <Text size="xs" weight="semibold" muted>
            {group.name.toUpperCase()}
          </Text>
          <List label={group.name}>{group.rows.map((row) => Chat(row))}</List>
        </Stack>
      ))}
      {now.closed.length > 0 ? (
        <Collapsible title={`Other recent chats (${now.closed.length})`} description="Orca reports no tab running these. Nothing is spent unless you resume one." defaultOpen={false}>
          <List label="Other recent chats">{now.closed.map((row) => Chat(row))}</List>
        </Collapsible>
      ) : null}
    </Stack>
  )
}
