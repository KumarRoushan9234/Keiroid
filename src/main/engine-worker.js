// The process build-engine.js starts: filter list text in, a finished engine as bytes out.
import { serializeEngine } from './serialize-engine.js';

process.parentPort.once('message', ({ data }) => process.parentPort.postMessage(serializeEngine(data)));
