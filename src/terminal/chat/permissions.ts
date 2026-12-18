/**
 * Permission-preset shortcut and completion helpers.
 *
 * The terminal reads the host's `permissionPresets` service structurally so
 * the plugin keeps working when that optional service is absent or older.
 * DSH owns preset application, validation and session logging; this module
 * only selects the next name and shapes argument suggestions.
 *
 * @module dsh-pi/terminal/chat/permissions
 */

/** One catalog option exposed by the host permission-preset service. */
export interface PermissionPresetCatalogOption {
  readonly value: string
  readonly name?: string
  readonly description?: string
}

/** Minimal `ctx.permissionPresets` surface consumed by the terminal. */
export interface PermissionPresetsLike {
  readonly names?: readonly string[]
  catalog?(): { readonly options: readonly PermissionPresetCatalogOption[] }
  current?(session: unknown): string
  set?(session: unknown, name: string): void
}

/** One argument-completion row for `/permission <preset>`. */
export interface PermissionPresetChoice {
  readonly value: string
  readonly label: string
  readonly description: string
}

function catalogOptions(service: PermissionPresetsLike | undefined): readonly PermissionPresetCatalogOption[] {
  if (service === undefined) return []
  try {
    const catalog = service.catalog?.()
    if (catalog !== undefined && catalog.options.length > 0) return catalog.options
  } catch {
    // Fall back to the advertised names below when the catalog is not ready.
  }
  try {
    return (service.names ?? []).map(value => ({ value }))
  } catch {
    return []
  }
}

/**
 * List selectable presets in host order.
 * @param service - optional permission-preset service.
 * @returns preset keys with their display labels and descriptions.
 */
export function permissionPresetChoices(service: PermissionPresetsLike | undefined): PermissionPresetChoice[] {
  return catalogOptions(service)
    .filter(option => option.value !== '')
    .map(option => ({
      value: option.value,
      label: option.name ?? option.value,
      description: option.description ?? 'permission preset',
    }))
}

/**
 * Compute the next preset for Shift+Tab cycling.
 * @param service - optional permission-preset service.
 * @param current - the session's current preset key, or `undefined`/`custom`.
 * @returns the next preset name, or `undefined` when none are available.
 */
export function nextPermissionPreset(
  service: PermissionPresetsLike | undefined,
  current: string | undefined,
): string | undefined {
  const names = permissionPresetChoices(service).map(option => option.value)
  if (names.length === 0) return undefined
  const index = current === undefined ? -1 : names.indexOf(current)
  return names[(index + 1) % names.length]
}

/**
 * Read a session's current preset key without letting an unavailable service
 * break rendering or completion.
 * @param service - optional permission-preset service.
 * @param session - live session whose preset is read.
 * @returns the current key, or `undefined` when unavailable.
 */
export function currentPermissionPreset(
  service: PermissionPresetsLike | undefined,
  session: unknown,
): string | undefined {
  if (service === undefined || typeof service.current !== 'function') return undefined
  try {
    return service.current(session)
  } catch {
    return undefined
  }
}

/**
 * Shape `/permission` argument completions for the editor.
 * @param service - optional permission-preset service.
 * @param current - the session's current preset key.
 * @param argumentPrefix - text after `/permission `.
 * @returns matching preset suggestions; empty when the prefix names none.
 */
export function permissionPresetCompletions(
  service: PermissionPresetsLike | undefined,
  current: string | undefined,
  argumentPrefix: string,
): PermissionPresetChoice[] {
  const needle = argumentPrefix.trim().toLowerCase()
  if (/\s/u.test(needle)) return []
  return permissionPresetChoices(service)
    .filter(option =>
      option.value.toLowerCase().startsWith(needle)
      || option.label.toLowerCase().startsWith(needle))
    .map(option => ({
      value: option.value,
      label: option.label,
      description: option.value === current
        ? `current · ${option.description}`
        : option.description,
    }))
}
