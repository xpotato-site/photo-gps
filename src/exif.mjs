(() => {
  'use strict';
  const limit = 2 * 1024 * 1024;
  const signature = [69, 120, 105, 102, 0, 0];
  const widths = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
  const invalid = Symbol('invalid metadata');
  function check(condition) { if (!condition) throw invalid; }
  function inspectTiff(bytes) {
    const size = bytes.length;
    const view = new DataView(bytes.buffer, bytes.byteOffset, size);
    check(size >= 8);
    const order = view.getUint16(0);
    check(order === 0x4949 || order === 0x4d4d);
    const little = order === 0x4949;
    const u16 = p => view.getUint16(p, little);
    const u32 = p => view.getUint32(p, little);
    check(u16(2) === 42);
    function span(p, length) { check(p >= 8 && length <= size - p); }
    function directory(p) {
      span(p, 2);
      const last = p + 2 + 12 * u16(p);
      span(p, last + 4 - p);
      return { start: p, last, end: last + 4, next: u32(last) };
    }
    function overlaps(p, length, dir) { return p < dir.end && dir.start < p + length; }
    const root = directory(u32(4));
    let gps = null;
    for (let e = root.start + 2; e < root.last; e += 12) {
      if (u16(e) !== 0x8825) continue;
      check(!gps && u16(e + 2) === 4 && u32(e + 4) === 1);
      gps = directory(u32(e + 8));
      check(!overlaps(gps.start, gps.end - gps.start, root));
    }
    const dirs = gps ? [root, gps] : [root];
    const fields = new Map();
    for (const dir of dirs) {
      if (dir.next) {
        span(dir.next, 6);
        check(dir !== gps && dirs.every(d => !overlaps(dir.next, 6, d)));
      }
      for (let e = dir.start + 2; e < dir.last; e += 12) {
        const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
        const length = (widths[type] || 0) * count;
        let p = e + 8;
        if (length > 4) {
          p = u32(p);
          span(p, length);
          check(dirs.every(d => !overlaps(p, length, d)));
        }
        if (dir === gps && tag >= 1 && tag <= 4) {
          check(!fields.has(tag));
          fields.set(tag, { type, count, p });
        }
      }
    }
    if (!gps) return { code: 'exif' };
    function direction(tag, positive, negative) {
      const f = fields.get(tag);
      if (!f || f.type !== 2 || f.count !== 2 || bytes[f.p + 1] !== 0) return null;
      const ref = String.fromCharCode(bytes[f.p]);
      if (ref === positive) return 1;
      if (ref === negative) return -1;
      return null;
    }
    function angle(tag, sign, maximum) {
      const f = fields.get(tag);
      if (sign === null || !f || f.type !== 5 || f.count !== 3) return null;
      const [d, dd, m, md, s, sd] = Array.from({ length: 6 }, (_, i) => BigInt(u32(f.p + i * 4)));
      if (!dd || !md || !sd || m >= 60n * md || s >= 60n * sd) return null;
      // Compare the exact rational sum before rounding to a displayed decimal.
      const den = 3600n * dd * md * sd;
      const num = 3600n * d * md * sd + 60n * m * dd * sd + s * dd * md;
      if (num > BigInt(maximum) * den) return null;
      return sign * Math.min(maximum, Number(num) / Number(den));
    }
    const lat = angle(2, direction(1, 'N', 'S'), 90);
    const lon = angle(4, direction(3, 'E', 'W'), 180);
    if (lat === null || lon === null) return { code: 'incomplete' };
    return { code: 'gps', coords: { lat, lon } };
  }
  function inspectJpeg(bytes, { truncated = false } = {}) {
    const capped = truncated || bytes.length > limit;
    const b = bytes.subarray(0, limit);
    const short = () => ({ code: capped ? 'cap' : 'broken' });
    if (b.length < 2 || b[0] !== 0xff || b[1] !== 0xd8) return { code: 'unsupported' };
    let p = 2, exif = null;
    try {
      while (p < b.length) {
        check(b[p++] === 0xff);
        while (p < b.length && b[p] === 0xff) ++p;
        if (p === b.length) return short();
        const marker = b[p++];
        if (marker === 0xd9) return exif || { code: 'none' };
        check(marker !== 0 && marker !== 0xd8);
        if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if (b.length - p < 2) return short();
        const length = b[p] * 256 + b[p + 1];
        check(length >= 2);
        if (length > b.length - p) return short();
        const start = p + 2, end = p + length;
        if (marker === 0xda) {
          const components = b[start];
          check(length >= 8 && components >= 1 && components <= 4 && length === 6 + 2 * components);
          return exif || { code: 'none' };
        }
        if (marker === 0xe1 && end - start >= 6 && signature.every((v, i) => b[start + i] === v)) {
          check(exif === null);
          exif = inspectTiff(b.subarray(start + 6, end));
        }
        p = end;
      }
      return short();
    } catch (error) {
      if (error !== invalid) throw error;
      return { code: 'broken' };
    }
  }
  globalThis.JpegLocationCheck = Object.freeze({ inspectJpeg, limit });
})();
