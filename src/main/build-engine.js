// Builds the ad blocker's engine in a process of its own. Parsing the lists takes a second or two and close to 200 MB,
// which the main process would neither draw through nor give back (a thread's memory isn't given back either: tried).
import { utilityProcess } from 'electron';
import { fileURLToPath } from 'node:url';
import { serializeEngine } from './serialize-engine.js';

const WORKER = fileURLToPath(new URL('./engine-worker.js', import.meta.url));

/** @param {import('./serialize-engine.js').Lists} lists @returns {Promise<Uint8Array>} */
export async function buildEngine(lists) {
  try {
    return await inProcess(lists);
  } catch (error) {
    // Blocking late beats not blocking: do it here.
    console.error('Could not build the filter engine in its own process:', error);
    return serializeEngine(lists);
  }
}

/** @param {import('./serialize-engine.js').Lists} lists @returns {Promise<Uint8Array>} */
function inProcess(lists) {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(WORKER, [], { serviceName: 'Keiroid filter lists' });
    child.once('message', (bytes) => {
      resolve(bytes);
      child.kill();
    });
    child.once('exit', (code) => reject(new Error(`It ended early (${code})`)));
    child.postMessage(lists);
  });
}
