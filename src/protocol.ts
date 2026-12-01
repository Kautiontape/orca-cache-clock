// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Board } from './cache'

declare module 'orca' {
  interface PluginRequests {
    /** Every open or recent Claude chat as of now. */
    'cache.get': { output: Board }
    /** Shows a workspace in Orca, as clicking it in the sidebar does. */
    'cache.goto': { input: { workspaceId: string }; output: { opened: boolean } }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel each time the worker re-reads the chats. */
    'cache.changed': Board
  }
}
