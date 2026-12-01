import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/exif.mjs';
import { join, jpeg, segment, app1, tiff, pos, sos } from './fixture.mjs';

const { inspectJpeg, limit } = globalThis.JpegLocationCheck;
const read = t => inspectJpeg(jpeg(app1(t)));
function changed(edit, little = true) {
  const t = tiff({ little });
  edit(new DataView(t.buffer), t, little);
  return read(t);
}
const only = (result, code) => assert.deepEqual(result, { code });

for (const little of [true, false]) {
  test(`TIFF order ${little ? 'II' : 'MM'} and independent directions`, () => {
    for (const [ns, lat] of [['N', 1.5], ['S', -1.5]]) {
      for (const [ew, lon] of [['E', 2.25], ['W', -2.25]]) {
        assert.deepEqual(read(tiff({ little, ns, ew })), { code: 'gps', coords: { lat, lon } });
      }
    }
    only(read(tiff({ little, gps: false })), 'exif');
  });
}
test('SOI, APP1 signature, fill and standalone markers', () => {
  only(inspectJpeg(Uint8Array.of(137, 80, 78, 71)), 'unsupported');
  only(inspectJpeg(jpeg()), 'none');
  const xmp = segment(0xe1, Uint8Array.of(88, 77, 80, 0, 255, 217));
  const markers = Uint8Array.of(255, 255, 1, 255, 208);
  only(inspectJpeg(jpeg(markers, xmp)), 'none');
  assert.equal(inspectJpeg(jpeg(xmp, app1(tiff()))).code, 'gps');
  only(inspectJpeg(jpeg(sos, app1(tiff()))), 'none');
});
test('missing, unrecognized and mistyped GPS fields never expose a partial pair', () => {
  const { latRef, lat, lonRef } = pos;
  for (const edit of [
    v => v.setUint16(latRef, 7, true), v => v.setUint16(lat + 2, 10, true),
    v => v.setUint32(lat + 4, 2, true), v => v.setUint32(latRef + 4, 1, true),
    v => v.setUint8(latRef + 9, 65), v => v.setUint8(lonRef + 8, 78),
    v => v.setUint32(pos.lonData + 12, 0, true)
  ]) only(changed(edit), 'incomplete');
  const t = tiff();
  t.fill(0, pos.gps, pos.gps + 6);
  only(read(t), 'incomplete');
});
test('rational ranges and exact poles and antimeridian', () => {
  for (const [p, max] of [[pos.latData, 90], [pos.lonData, 180]]) {
    const edge = (v, seconds = 0) => {
      v.setUint32(p, max, true); v.setUint32(p + 8, 0, true);
      v.setUint32(p + 16, seconds, true); v.setUint32(p + 20, 0xffffffff, true);
    };
    const result = changed(v => edge(v));
    assert.equal(result.coords[p === pos.latData ? 'lat' : 'lon'], max);
    only(changed(v => edge(v, 1)), 'incomplete');
    for (const offset of [8, 16]) only(changed(v => v.setUint32(p + offset, 60, true)), 'incomplete');
  }
});
test('malformed TIFF directories, pointers, conflicts and payload bounds', () => {
  for (const edit of [
    v => v.setUint16(0, 0), v => v.setUint16(2, 41, true),
    v => v.setUint32(4, 0xffffffff, true), v => v.setUint16(8, 65535, true),
    v => v.setUint16(12, 3, true), v => v.setUint32(14, 2, true),
    v => v.setUint32(18, 0, true), v => v.setUint32(18, 8, true),
    v => v.setUint32(pos.lat + 8, 126, true), v => v.setUint16(pos.lon, 2, true)
  ]) only(changed(edit), 'broken');
  only(read(tiff().subarray(0, pos.gps + 3)), 'broken');
  only(inspectJpeg(jpeg(app1(tiff().subarray(0, 110)), segment(0xe2, new Uint8Array(64)))), 'broken');
  only(inspectJpeg(jpeg(app1(tiff({ gps: false })), app1(tiff()))), 'broken');
});
test('a conclusion requires SOS or EOI and complete marker lengths', () => {
  for (const tail of [[], [255], [255, 225, 0], [255, 225, 0, 1], [255, 225, 0, 9, 1], [255, 218, 0, 2]]) {
    only(inspectJpeg(join([255, 216], tail)), 'broken');
  }
  only(inspectJpeg(join([255, 216], app1(tiff()), [255, 225, 0, 9])), 'broken');
  only(inspectJpeg(join([255, 216], app1(tiff()), [255]), { truncated: true }), 'cap');
  only(inspectJpeg(join([255, 216], sos), { truncated: true }), 'none');
});
test('a large header cannot read past the prefix or assert absence', () => {
  const pad = segment(0xe2, new Uint8Array(65533));
  const large = jpeg(...Array(33).fill(pad), app1(tiff()));
  only(inspectJpeg(large), 'cap');
  only(inspectJpeg(large.subarray(0, limit), { truncated: true }), 'cap');
  const small = jpeg(app1(tiff()));
  const wrapped = join([0, 0, 0], small, [9]);
  assert.deepEqual(inspectJpeg(wrapped.subarray(3, 3 + small.length)), inspectJpeg(small));
});
