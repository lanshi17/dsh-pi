// OMP probes optional OS capabilities inside try/catch. Under Node the
// platform-independent fallback runs. Keep the genuine FFI when run by Bun.
const ffi = process.versions.bun ? require('bun:ffi') : undefined
export const FFIType = ffi?.FFIType ?? {}
export const CString = ffi?.CString
export const ptr = ffi?.ptr
export const dlopen = ffi?.dlopen ?? (() => { throw new Error('Bun FFI unavailable in the DSH host') })
