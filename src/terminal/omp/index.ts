/**
 * Public #omp-tui compatibility entry. Exposes the OMP 18-shaped component and
 * host API dsh-pi and its extensions consume, implemented over OMP 19.
 */
export * from './types.ts'
export * from './primitives.ts'
export * from './components.ts'
export * from './markdown.ts'
export * from './image.ts'
export * from './input.ts'
export * from './select-list.ts'
export * from './editor.ts'
export * from './terminal.ts'
export * from './tui.ts'

export { CombinedAutocompleteProvider } from '@oh-my-pi/pi-coding-agent/autocomplete/autocomplete'
