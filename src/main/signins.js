// Lets an agent tab use the user's sign-in on one site, without ever running in the user's own profile: the cookies for that
// site are copied into the agent profile. The agent never sees history, bookmarks or saved passwords, and other sites stay signed out.
import { session } from 'electron';
import { cookieBelongsTo } from '../shared/agent-rules.js';
import { readFeed } from '../shared/codes.js';

const MAIL_FEED = 'https://mail.google.com/mail/feed/atom';
const MAIL_TIMEOUT_MS = 10_000;
const MAIL_CHARS = 500_000;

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

/** Whether Google is signed in, in the user's profile or the agents' own. @param {'persist:main' | 'persist:agent'} [profile] */
export async function googleSignedIn(profile = 'persist:main') {
  return (await session.fromPartition(profile).cookies.get({ domain: 'google.com' })).some((c) => c.name === 'SID' || c.name === '__Secure-3PSID');
}

/**
 * The user's newest unread mails, by sender, title and first line: Gmail's own feed, so nothing is opened or marked read.
 * Null when it can't be read. Only for finding a sign-in code; never given to an agent.
 */
export async function unreadMail() {
  try {
    const res = await session.fromPartition('persist:main').fetch(MAIL_FEED, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(MAIL_TIMEOUT_MS) });
    const xml = res.ok ? (await res.text()).slice(0, MAIL_CHARS) : '';
    return xml.includes('<feed') ? readFeed(xml) : null;
  } catch {
    return null; // offline, or Google wants a new sign-in: the user types the code
  }
}

/** Sign agents out of a site: its cookies and stored data leave the agent profile. @param {string} origin */
export async function clearSignIn(origin) {
  const site = new URL(origin).hostname;
  const agent = session.fromPartition('persist:agent');
  for (const c of await agent.cookies.get({})) {
    if (cookieBelongsTo(c.domain ?? '', site)) await agent.cookies.remove(`http${c.secure ? 's' : ''}://${(c.domain ?? '').replace(/^\./, '')}${c.path ?? '/'}`, c.name);
  }
  await agent.clearStorageData({ origin, storages: ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage'] });
}
