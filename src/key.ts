// The OpenRouter key, read from the macOS Keychain item `openrouter-api-key` when first needed. It is never written
// to a log, a file or the console: the session puts it in the Authorization header only.

import { execFileSync } from 'node:child_process';

const SERVICE = 'openrouter-api-key';
let held: string | undefined;

export function openRouterKey(): string {
  if (held) {
    return held;
  }
  let key = '';
  try {
    key = execFileSync('security', ['find-generic-password', '-a', process.env.USER ?? '', '-s', SERVICE, '-w'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // Missing item: reported below.
  }
  if (!/^sk-or-v1-[0-9a-f]{64}$/.test(key)) {
    throw new Error(`No OpenRouter key in the Keychain item ${SERVICE}. Copy the key, then run: `
      + `security add-generic-password -U -a "$USER" -s ${SERVICE} -w "$(pbpaste)" && pbcopy < /dev/null`);
  }
  held = key;
  return key;
}
