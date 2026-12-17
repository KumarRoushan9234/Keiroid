// What the browser uses right now (shared by main and the UI): memory and CPU of every process, and which tab each page process belongs to.
// Pure: main passes in app.getAppMetrics() and the tabs, so tests can feed it plain objects.

/**
 * @typedef {object} ProcessRow
 * @property {number} pid
 * @property {string} type     Main, Page, Service or Plugin.
 * @property {string} name     The tab titles a page process serves, or a plain name for the process.
 * @property {number} memory   MB of private memory (what Chrome's task manager shows), else working set.
 * @property {number} cpu      Percent of one core, since the last sample.
 * @property {number[]} tabs   Tab ids served by this process.
 */

/** @typedef {{ memory: number, cpu: number, processes: ProcessRow[] }} Stats */

// Plain names for Chromium's own processes. A page process that serves no tab is a spare Chromium keeps ready, or a worker.
const PLAIN = /** @type {Record<string, string>} */ ({
  Browser: 'Keiroid', GPU: 'Graphics', 'Network Service': 'Network', 'Audio Service': 'Audio', 'Video Capture': 'Camera',
  'Storage Service': 'Storage', 'Data Decoder Service': 'Decoder', 'Shape Detection Service': 'Shape detection', Tab: 'Spare page process',
});
const KIND = /** @type {Record<string, string>} */ ({ Browser: 'Main', GPU: 'Main', Tab: 'Page', Utility: 'Service', Zygote: 'Main', 'Pepper Plugin': 'Plugin' });

/**
 * @param {{ pid: number, type: string, name?: string, serviceName?: string, cpu?: { percentCPUUsage: number }, memory?: { workingSetSize: number, privateBytes?: number } }[]} metrics
 * @param {{ id: number, title: string, pid: number }[]} tabs  Awake tabs and their page process.
 * @param {Record<number, string>} [own]  Keiroid's own page processes by pid (toolbar, Settings).
 * @returns {Stats}
 */
export function summarize(metrics, tabs, own = {}) {
  const processes = metrics.map((m) => {
    const served = tabs.filter((t) => t.pid === m.pid);
    // Working set counts memory shared between processes once per process, so totals overstate; private memory doesn't.
    const memory = Math.round((m.memory?.privateBytes || m.memory?.workingSetSize || 0) / 1024);
    const cpu = Math.round((m.cpu?.percentCPUUsage ?? 0) * 10) / 10;
    const type = KIND[m.type] ?? m.type;
    const label = m.name || m.serviceName || m.type;
    const name = served.length ? served.map((t) => t.title || 'Untitled').join(', ') : own[m.pid] ?? PLAIN[label] ?? PLAIN[m.type] ?? label;
    return { pid: m.pid, type, name, memory, cpu, tabs: served.map((t) => t.id) };
  });
  processes.sort((a, b) => b.memory - a.memory);
  return {
    memory: processes.reduce((sum, p) => sum + p.memory, 0),
    cpu: Math.round(processes.reduce((sum, p) => sum + p.cpu, 0)),
    processes,
  };
}

/** 412 MB, 1.2 GB. @param {number} mb */
export function formatMemory(mb) {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`;
}
