// The computer around the browser: how much memory and processor is in use by everything on it. Pure: main passes in os.* values.

/** @typedef {{ cpu: number, cores: number, memoryMB: number, totalMB: number }} Computer  `cpu` is percent of the whole processor. */
/** @typedef {{ times: { user: number, nice: number, sys: number, idle: number, irq: number } }[]} Cpus */

/** How busy the processor was between two looks at os.cpus(), in percent. @param {Cpus} before @param {Cpus} after */
export function cpuLoad(before, after) {
  let busy = 0;
  let total = 0;
  after.forEach(({ times }, i) => {
    const was = before[i]?.times;
    if (!was) return;
    const idle = times.idle - was.idle;
    const all = times.user + times.nice + times.sys + times.idle + times.irq - (was.user + was.nice + was.sys + was.idle + was.irq);
    total += all;
    busy += all - idle;
  });
  return total > 0 ? Math.round((busy / total) * 100) : 0;
}
