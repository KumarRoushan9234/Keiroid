// Filter lists come from the ad blocker's GitHub repository. raw.githubusercontent.com is slow or blocked on some
// networks, so jsDelivr's copy of the same repository is asked first, and GitHub too when that is late or fails.
// Connections also just hang: while nothing is arriving, a fresh attempt starts every few seconds, and the first good
// answer wins. A slow download that keeps moving is left alone, however long it takes.

const GITHUB = 'https://raw.githubusercontent.com/ghostery/adblocker/master/';
const MIRROR = 'https://cdn.jsdelivr.net/gh/ghostery/adblocker@master/';
/** When each attempt starts, taking turns between the two; sooner if all the ones before it failed. */
const STARTS_MS = [0, 3000, 7000, 12_000, 20_000, 30_000];
/** Nothing at all arriving for this long: given up. */
const TIMEOUT_MS = 45_000;
/** A byte this recently means the download is moving. */
const MOVING_MS = 2500;

/** The body as text, saying each time some of it arrives. @param {Response} response @param {() => void} moved */
async function readText(response, moved) {
  if (!response.body) return '';
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of response.body) {
    moved();
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/** The same file on jsDelivr, or '' for any other address. @param {string} url */
export const mirrorOf = (url) => (url.startsWith(GITHUB) ? MIRROR + url.slice(GITHUB.length) : '');

/**
 * A `fetch` for filter lists: the first whole, good answer wins. An error page is a failure, never a list.
 * @param {typeof fetch} fetcher @param {{ starts?: number[], timeout?: number }} [options]
 * @returns {(url: string) => Promise<Response>}
 */
export function listFetch(fetcher, { starts = STARTS_MS, timeout = TIMEOUT_MS } = {}) {
  return (url) => new Promise((resolve, reject) => {
    const sources = [mirrorOf(url), url].filter(Boolean);
    const stop = new AbortController();
    let next = 0;
    let running = 0;
    /** @type {unknown} */
    let lastError = new Error('Timed out');
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    /** @type {ReturnType<typeof setTimeout>} */
    let limit;
    let movedAt = 0;
    const moved = () => {
      movedAt = Date.now();
      clearTimeout(limit);
      limit = setTimeout(() => { end(); reject(lastError); }, timeout);
    };
    const end = () => { clearTimeout(timer); clearTimeout(limit); stop.abort(); };
    const attemptIfStuck = () => {
      const still = movedAt + MOVING_MS - Date.now();
      if (still > 0) timer = setTimeout(attemptIfStuck, still);
      else void attempt();
    };
    const attempt = async () => {
      clearTimeout(timer);
      const from = sources[next % sources.length];
      const wait = starts[next + 1] - starts[next];
      next++;
      running++;
      if (next < starts.length) timer = setTimeout(attemptIfStuck, wait);
      try {
        const response = await fetcher(from, { signal: stop.signal });
        if (!response.ok) throw new Error(`${response.status} from ${new URL(from).hostname}`);
        const text = await readText(response, moved);
        end();
        resolve(new Response(text));
      } catch (error) {
        if (stop.signal.aborted) return;
        lastError = error;
        running--;
        if (running) return;
        if (next < starts.length) void attempt();
        else { end(); reject(error); }
      }
    };
    moved();
    movedAt = 0; // the clock runs, but nothing has arrived yet
    void attempt();
  });
}
