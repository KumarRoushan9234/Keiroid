// Lets an agent tab use the user's sign-in on one site, without ever running in the user's own profile: the cookies for that
// site are copied into the agent profile. The agent never sees history, bookmarks or saved passwords, and other sites stay signed out.
import { session } from 'electron';
import { cookieBelongsTo } from '../shared/agent-rules.js';

/** Copies the user's cookies for a site into the agent profile. Returns how many. @param {string} site */
export async function copySignIn(site) {
  const from = session.fromPartition('persist:main');
  const to = session.fromPartition('persist:agent');
  let copied = 0;
  for (const c of await from.cookies.get({})) {
    if (!cookieBelongsTo(c.domain ?? '', site)) continue;
    const host = (c.domain ?? '').replace(/^\./, '');
    try {
      await to.cookies.set({
        url: `http${c.secure ? 's' : ''}://${host}${c.path ?? '/'}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
        sameSite: c.sameSite, expirationDate: c.expirationDate,
        // A cookie that belongs to the exact host (no leading dot) must stay that way.
        ...(c.hostOnly ? {} : { domain: c.domain }),
      });
      copied++;
    } catch {
      // A cookie the profile refuses (a prefix rule it can't meet) is skipped.
    }
  }
  return copied;
}
