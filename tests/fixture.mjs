// Synthetic marker streams and TIFF tables. No photograph or filesystem input.
export function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
export const jpeg = (...parts) => join([255, 216], ...parts, [255, 217]);
export function segment(marker, payload) {
  const n = 2 + payload.length;
  if (n > 65535) throw new RangeError('segment length');
  return join([255, marker, n >> 8, n & 255], payload);
}
export const app1 = t => segment(0xe1, join([69, 120, 105, 102, 0, 0], t));
export const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
export const pos = Object.freeze({ gps: 26, latRef: 28, lat: 40, lonRef: 52, lon: 64, latData: 80, lonData: 104 });
export function tiff({ little = true, gps = true, ns = 'N', ew = 'E' } = {}) {
  const bytes = new Uint8Array(gps ? 128 : 14);
  const v = new DataView(bytes.buffer);
  const w16 = (p, n) => v.setUint16(p, n, little);
  const w32 = (p, n) => v.setUint32(p, n, little);
  const entry = (p, tag, type, count) => { w16(p, tag); w16(p + 2, type); w32(p + 4, count); };
  bytes.fill(little ? 73 : 77, 0, 2);
  w16(2, 42); w32(4, 8); w16(8, gps ? 1 : 0);
  if (!gps) return bytes;
  entry(10, 0x8825, 4, 1); w32(18, pos.gps); w16(pos.gps, 4);
  entry(pos.latRef, 1, 2, 2); bytes[pos.latRef + 8] = ns.charCodeAt(0);
  entry(pos.lat, 2, 5, 3); w32(pos.lat + 8, pos.latData);
  entry(pos.lonRef, 3, 2, 2); bytes[pos.lonRef + 8] = ew.charCodeAt(0);
  entry(pos.lon, 4, 5, 3); w32(pos.lon + 8, pos.lonData);
  [1, 1, 30, 1, 0, 1].forEach((n, i) => w32(pos.latData + 4 * i, n));
  [2, 1, 15, 1, 0, 1].forEach((n, i) => w32(pos.lonData + 4 * i, n));
  return bytes;
}
