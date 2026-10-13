export const REDACTED = '<redacted>';

type Replacement = string | ((match: string, ...groups: string[]) => string);

const SECRET_PARAMETER = /key|token|secret|sig|password|auth/i;

// Backstop for a secret in what Node-RED returns: debug output, context, statuses and error text,
// where flows and the services they call put whatever they like. Key, token-prefix, bearer and
// JWT shapes, and credentials inside URLs. Applied in sequence, so earlier replacements decide the
// wording ("Bearer sk-…" keeps "Bearer"), never whether a secret survives. Only distinctive
// shapes: a generic "long random string" rule would also eat ids, hashes and data URIs.
//
// This runs over every result, debug output an attacker can write included, so each rule must
// stay linear in the input: a match may start only where no earlier attempt could have run
// through, and no character class may contain its own rule's start. The URL rule therefore
// anchors on "://" instead of the scheme, and the parameter rule matches every parameter and
// decides by name in code. Neither class takes a backslash, so a quote escaped inside JSON text
// ends the match instead of being swallowed with it.
const LEAKS: Array<[RegExp, Replacement]> = [
  [/\bsk-[A-Za-z0-9_-]{8,}/g, REDACTED],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, REDACTED],
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{35}/g, REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, REDACTED],
  [/:\/\/([^\s/@:"'\\]+):[^\s/@"'\\]+@/g, `://$1:${REDACTED}@`],
  [
    /([?&;])([^=&#;?\s"'\\]*)=[^&#;\s"'\\]+/g,
    (match, separator = '', name = '') =>
      SECRET_PARAMETER.test(name) ? `${separator}${name}=${REDACTED}` : match
  ]
];

export function scrub(text: string): string {
  return LEAKS.reduce(
    (out, [pattern, replacement]) =>
      typeof replacement === 'string'
        ? out.replace(pattern, replacement)
        : out.replace(pattern, replacement),
    text
  );
}
