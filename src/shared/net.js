// Which network addresses are this computer or its own network, so a plain HTTP fetch made for an agent never reaches them.
// Pure: main and tests use it. The same rules are in keiroid-core/src/net.rs.
import { isIP } from 'node:net';

/** @param {string} text @returns {number[] | null} The four bytes of a dotted IPv4 address. */
function v4Bytes(text) {
  if (isIP(text) !== 4) return null;
  return text.split('.').map(Number);
}

/** @param {string} text @returns {number[] | null} The 16 bytes of an IPv6 address, with an embedded IPv4 tail expanded. */
function v6Bytes(text) {
  if (isIP(text) !== 6) return null;
  let address = text.split('%')[0].toLowerCase();
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (tail) {
    const b = /** @type {number[]} */ (v4Bytes(tail[1]));
    address = address.slice(0, -tail[1].length) + ((b[0] << 8) | b[1]).toString(16) + ':' + ((b[2] << 8) | b[3]).toString(16);
  }
  const [head, rest] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = rest === undefined ? [] : rest ? rest.split(':') : [];
  const fill = rest === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array(fill).fill('0'), ...right].map((g) => parseInt(g, 16));
  return groups.length === 8 ? groups.flatMap((g) => [g >> 8, g & 255]) : null;
}

/** @param {number[]} b */
function privateV4([a, b, c]) {
  return a === 0 || a === 10 || a === 127 || a >= 224 // this network, private, loopback, multicast and reserved
    || (a === 100 && b >= 64 && b <= 127) // carrier-grade NAT
    || (a === 169 && b === 254) // link-local, which holds cloud metadata services
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0) // protocol assignments
    || (a === 198 && (b === 18 || b === 19)); // benchmarking
}

/**
 * True for an IP address that is not a public one: loopback, private, link-local, multicast and the other reserved ranges,
 * and IPv6 forms that carry an IPv4 address inside (mapped, NAT64, 6to4), which are judged by that address.
 * Anything that is not an IP address at all counts as private, so a mistake refuses instead of allows.
 * @param {string} address
 */
export function isPrivateAddress(address) {
  const text = address.replace(/^\[|\]$/g, '');
  const four = v4Bytes(text);
  if (four) return privateV4(four);
  const b = v6Bytes(text);
  if (!b) return true;
  if (b.every((x) => x === 0) || (b.slice(0, 15).every((x) => x === 0) && b[15] === 1)) return true; // :: and ::1
  if ((b[0] & 0xfe) === 0xfc || (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) || (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) || b[0] === 0xff) return true; // unique local, link-local, site-local, multicast
  if (b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff) return privateV4(b.slice(12)); // ::ffff:a.b.c.d
  if (b.slice(0, 12).every((x) => x === 0)) return true; // ::a.b.c.d, deprecated IPv4-compatible
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0)) return privateV4(b.slice(12)); // 64:ff9b::/96
  if (b[0] === 0x20 && b[1] === 0x02) return privateV4(b.slice(2, 6)); // 2002::/16, 6to4
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // documentation
  return false;
}

/**
 * True for a host name that is this computer or its own network by name, before any lookup: localhost, *.localhost, *.local,
 * *.internal, a name with no dot, and a private IP address written out. @param {string} host
 */
export function isPrivateHost(host) {
  const name = host.replace(/\.$/, '').toLowerCase();
  if (!name) return true;
  if (isIP(name.replace(/^\[|\]$/g, ''))) return isPrivateAddress(name);
  return name === 'localhost' || !name.includes('.') || /\.(localhost|local|internal|lan|home|corp|intranet)$/.test(name);
}

// Cloud metadata services and link-local endpoints: never reachable by an agent, even where localhost dev is allowed.
const METADATA_NAMES = new Set(['metadata.google.internal', 'metadata.goog', 'instance-data', 'metadata.azure.com']);

/**
 * True for cloud instance metadata / link-local endpoints (169.254.0.0/16, fe80::/10, fd00:ec2::254 and their DNS names).
 * These are the addresses an agent steered by a page must never read, even on a machine where localhost is fine.
 * @param {string} host
 */
export function isMetadataHost(host) {
  const raw = host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!raw) return false;
  if (METADATA_NAMES.has(raw) || raw.endsWith('.metadata.google.internal')) return true;
  const four = v4Bytes(raw);
  if (four) return four[0] === 169 && four[1] === 254;
  const b = v6Bytes(raw);
  if (!b) return false;
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
  // AWS IMDS IPv6: fd00:ec2::254
  return b[0] === 0xfd && b[1] === 0x00 && b[2] === 0x0e && b[3] === 0xc2 && b.slice(4, 14).every((x) => x === 0) && b[14] === 0x02 && b[15] === 0x54;
}
