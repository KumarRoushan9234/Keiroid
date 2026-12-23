// Filter list text to an engine's bytes. No Electron here: it runs in a process of its own (build-engine.js).
import { FiltersEngine } from '@ghostery/adblocker';

/**
 * @typedef {object} Lists
 * @property {string[]} texts
 * @property {string} [resources]  uBlock Origin's scripts, as JSON.
 * @property {boolean} compress
 */

/** @param {Lists} lists @returns {Uint8Array} */
export function serializeEngine({ texts, resources, compress }) {
  const engine = FiltersEngine.parse(texts.join('\n'), compress ? { enableCompression: true } : {});
  if (resources !== undefined) engine.updateResources(resources, String(resources.length));
  return engine.serialize();
}
