// `keiroid-mcp <tool> [value] [name=value …]`: one tool call from a terminal, for systems without the native program
// (native/bridge/src/terminal.rs does the same, and also keeps the session, so tabs stay open between commands).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const USAGE = `keiroid-mcp <tool> [value] [name=value …]
keiroid-mcp tools           what there is

Example: keiroid-mcp open https://example.com`;

/**
 * The words after the tool's name as its arguments: text where the tool wants text, else a number, true, or JSON.
 * @param {{ name: string, inputSchema: { properties?: Record<string, any>, required?: string[] } }} tool @param {string[]} words
 */
export function toArguments(tool, words) {
  const { properties = {}, required = [] } = tool.inputSchema;
  const unnamed = [...required];
  /** @type {Record<string, unknown>} */
  const given = {};
  for (const word of words) {
    const pair = /^([a-z_]+)=([\s\S]*)$/.exec(word);
    const name = pair ? pair[1] : unnamed.shift();
    const value = pair ? pair[2] : word;
    if (!name) throw new Error(`What is "${word}"? Write it as name=value.`);
    if (!Object.hasOwn(properties, name)) throw new Error(`${tool.name} has no "${name}".`);
    given[name] = value;
    if (properties[name].type === 'string') continue;
    try { given[name] = JSON.parse(value); } catch { /* a name, not JSON */ }
  }
  return given;
}

/** @param {string[]} words @param {() => Promise<import('@modelcontextprotocol/sdk/client/index.js').Client>} connect @returns {Promise<number>} the exit code */
export async function runCommand(words, connect) {
  const [name, ...rest] = words;
  if (['help', '--help', '-h'].includes(name)) return console.log(USAGE), 0;
  try {
    const client = await connect();
    const { tools } = await client.listTools();
    if (name === 'tools') return console.log(tools.map((t) => `${t.name.padEnd(12)} ${(t.description ?? '').split('. ')[0].replace(/\.$/, '')}`).join('\n')), 0;
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`No tool "${name}". See: keiroid-mcp tools`);
    const result = /** @type {any} */ (await client.callTool({ name, arguments: toArguments(/** @type {any} */ (tool), rest) }));
    for (const part of result.content) {
      if (part.type !== 'image') { console.log(part.text); continue; }
      const file = path.join(os.tmpdir(), `keiroid-${process.pid}.${/\/(\w+)$/.exec(part.mimeType)?.[1] ?? 'bin'}`);
      fs.writeFileSync(file, Buffer.from(part.data, 'base64'));
      console.log(file);
    }
    return result.isError ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
