export interface DshInvocation {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
}

export function dshInvocation(args: string[], env?: NodeJS.ProcessEnv): DshInvocation
export function compatibleDshVersion(version: string): boolean
