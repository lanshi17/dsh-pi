/** Shared matching for the editor, durable history and session secret references. */
export type SecretKind = 'key' | 'token' | 'private key' | 'credential'

const keys = /\b(?:(?:sk|rk)-[A-Za-z0-9_-]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35,}|(?:AKIA|ASIA)[0-9A-Z]{16}|(?:tvly|xai|pplx)-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_-]{20,})/u
const tokens = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36,}|hf_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{50,}|ya29\.[0-9A-Za-z_-]{20,}|SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|xapp-[0-9]-[A-Za-z0-9-]{10,}|whsec_[A-Za-z0-9]{20,}|SK[0-9a-fA-F]{32}|dop_v1_[a-f0-9]{64}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/u
const privateKey = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/u
const bearer = /\b((?:[Bb][Ee][Aa][Rr][Ee][Rr]|[Bb][Aa][Ss][Ii][Cc])[ \t]+)([A-Za-z0-9._~+\/-]{12,}=*)/u
const urlAuth = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]{6,})(?=@)/gu
const labeled = /((?:\b(?:[\w-]+[_-])?(?:api[ _-]?key|access[ _-]?key|secret[ _-]?key|private[ _-]?key|(?:access[ _-]?|refresh[ _-]?)?token|secret|password|passwd|passphrase)\b|密钥|私钥|令牌|密码|口令)["']?[ \t]*[:=：][ \t]*)(?:"((?:[^"\\\r\n]|\\.)+)(?="|\r|\n|$)|'([^'\r\n]+)(?='|\r|\n|$)|(\$\{\w+\}|[^\s,;，。；&"'`<>\[\]{}()]+))/giu
const recognized = new RegExp(`(${privateKey.source})|${bearer.source}|${urlAuth.source}|(${keys.source})|(${tokens.source})`, 'gu')

/** A single value can have both a field label and a provider prefix. Replace it once. */
export function replaceSecrets(text: string, replace: (value: string, kind: SecretKind) => string): string {
  const standalone = (plain: string) => plain.replace(recognized, (whole, pem, authPrefix, authValue, urlPrefix, urlPass, key) => {
    if (authPrefix) return authPrefix + replace(authValue, 'credential')
    if (urlPrefix) return urlPrefix + replace(urlPass, 'credential')
    return replace(whole, pem ? 'private key' : key ? 'key' : 'token')
  })
  let from = 0
  let result = ''
  for (const match of text.matchAll(labeled)) {
    const value = match[2] ?? match[3] ?? match[4]!
    if (/^\$(?:\w+|\{\w+\})$/u.test(value) || /^Bearer$/iu.test(value) || value === '-----BEGIN'
      || /^(?:\[secret DSH_CHAT_[A-F0-9]{16}\]|\[redacted\])$/u.test(value)) continue
    const offset = match.index + match[1]!.length + (match[4] ? 0 : 1)
    result += standalone(text.slice(from, offset)) + replace(value, 'credential')
    from = offset + value.length
  }
  return result + standalone(text.slice(from))
}

/** Replace recognized credentials with a fixed placeholder for persisted text. */
export function redactSecrets(text: string): string {
  return replaceSecrets(text, (_, kind) => kind === 'credential' ? '[redacted]' : `[redacted ${kind}]`)
}

/** Render before line wrapping so even a token crossing rows is fully masked. */
export function maskSecretDraft(text: string): string {
  const hide = (value: string) => value.replace(/[^\r\n]/g, '•')
  return replaceSecrets(text, hide)
    .replace(/\b(?:(?:sk|rk|tvly|xai|pplx|pypi)-|(?:sk|rk)_(?:live|test)_|gsk_|gh[pousr]_|github_pat_|glpat-|hf_|npm_|AIza|AKIA|ASIA|whsec_|dop_v1_|xox[abposr]-|xapp-[0-9]-)[A-Za-z0-9_-]*/gu, hide)
    .replace(/(\b(?:Bearer|Basic)[ \t]+)([A-Za-z0-9._~+\/-]+=*)/giu, (_, label: string, value: string) => label + hide(value))
    .replace(/^(\s*\/secrets\s+)([\s\S]*)$/iu, (_, command: string, args: string) => command + hide(args))
}
