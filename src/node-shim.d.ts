// The worker runs in Node; Orca's typings carry no Node types, so these name what it uses.
declare module 'node:fs/promises' {
  export function readdir(path: string): Promise<string[]>
  export function stat(path: string): Promise<{ size: number; mtimeMs: number }>
  export function open(path: string, flags: string): Promise<{
    read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }>
}
declare module 'node:os' {
  export function homedir(): string
}
declare module 'node:path' {
  export function join(...parts: string[]): string
}
declare module 'node:child_process' {
  export function execFile(file: string, args: string[], callback: (error: Error | null) => void): void
}
declare const process: { env: Record<string, string | undefined> }
