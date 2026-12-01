# Cache Clock

An [Orca](https://github.com/stablyai/orca) plugin that shows how long the prompt cache of each
Claude chat stays warm.

A warm cache makes the next message cheap. Once it expires (an hour after the chat's last request,
or five minutes on some plans), the next message re-reads the whole conversation at full price.
With a 300k-token chat, that is worth knowing before you type "keep going".

## What you get

- **Status bar item** for the workspace you are in: `Cache 42m left`, `Cache cold 3h 20m`, or
  `Cache 2 warm · 1 cold` with several chats. Hover for one line per chat.
- **Cache Clock panel** in the right sidebar: every Claude chat Orca has open, grouped by
  workspace, with its context size, when its cache expires or expired, and whether it is working,
  waiting on you or idle. Press a chat to go to its workspace. Chats used in the last 12 hours
  that no tab is running sit in a collapsed section at the bottom.
- Pressing the status bar item opens the panel.

## Install

```sh
orca plugin install Kautiontape/orca-cache-clock
```

Orca asks you to approve it, since it runs its own code. It asks to read your workspaces and
agent status, read your list of past agent sessions, and open workspaces (used only when you
press a chat).

## How it works

`src/worker.ts` asks Orca which Claude chats are open, then reads the end of each chat's Claude
Code transcript in `~/.claude/projects` for the time, size and cache lifetime of its last
request. It refreshes every 30 seconds and when an agent's status changes. `src/cache.ts` is the
logic, tested by `src/worker.test.ts`; `src/panel.tsx` is the panel.

## Limits

- Claude Code chats only, on the machine Orca runs on. Developed and tested on Linux.
- Orca names the session behind a tab only while that tab's agent process is running. A tab it
  does not name is not shown as open; it is usually an empty or cleared chat.
- A plugin cannot select a chat's own tab, close a chat, or draw a popover, so a press takes you
  to the workspace and the list lives in the sidebar.
- It shows the state; it does not stop a send. A warning at send time needs a Claude Code hook.

## Develop

```sh
orca plugin validate .
orca plugin test .
orca plugin dev watch .    # loads this folder into Orca and prints its logs and reloads
```
