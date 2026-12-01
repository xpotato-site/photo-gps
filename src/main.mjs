(() => {
  'use strict';
  const { inspectJpeg, limit } = globalThis.JpegLocationCheck;
  const byId = id => document.getElementById(id);
  const input = byId('jpeg-file'), clear = byId('clear'), reveal = byId('reveal');
  const status = byId('status'), exif = byId('exif-status'), gps = byId('gps-status');
  const coordinates = byId('coordinates');
  const labels = {
    idle: ['未選択', '未確認', '未確認'],
    reading: ['確認中…', '確認中', '確認中'],
    unsupported: ['この形式は対象外', '対象外', '対象外'],
    none: ['Exifなし', 'なし', '対象のExifなし'],
    exif: ['Exifあり/GPSなし', 'あり', '項目なし'],
    gps: ['GPSの緯度・経度あり', 'あり', '緯度・経度あり'],
    incomplete: ['GPS項目ありだが不完全', 'あり', '緯度・経度を確定できません'],
    broken: ['判定不能（破損または記録の矛盾）', '未確定', '未確定'],
    cap: ['判定不能（先頭2 MiBの上限）', '未確定', '未確定'],
    unreadable: ['判定不能（読み取り失敗）', '未確認', '未確認']
  };
  let epoch = 0, pair = null;
  function collapse() {
    coordinates.textContent = '';
    coordinates.hidden = true;
    reveal.setAttribute('aria-expanded', 'false');
    reveal.textContent = '緯度・経度を表示';
  }
  function show(code, value = null) {
    collapse();
    pair = code === 'gps' ? value : null;
    if (!pair && document.activeElement === reveal) input.focus();
    reveal.hidden = !pair;
    [status.textContent, exif.textContent, gps.textContent] = labels[code];
  }
  function reset() {
    ++epoch;
    input.value = '';
    show('idle');
  }
  input.addEventListener('change', async () => {
    const ticket = ++epoch;
    const file = input.files[0];
    show(file ? 'reading' : 'idle');
    if (!file) return;
    try {
      const buffer = await file.slice(0, limit).arrayBuffer();
      if (ticket !== epoch) return;
      const result = inspectJpeg(new Uint8Array(buffer), { truncated: file.size > limit });
      show(result.code, result.coords);
    } catch {
      if (ticket === epoch) show('unreadable');
    }
  });
  reveal.addEventListener('click', () => {
    if (!pair) return;
    if (!coordinates.hidden) return collapse();
    coordinates.textContent = `緯度 ${pair.lat.toFixed(7)}° ／ 経度 ${pair.lon.toFixed(7)}°`;
    coordinates.hidden = false;
    reveal.setAttribute('aria-expanded', 'true');
    reveal.textContent = '緯度・経度を隠す';
  });
  clear.addEventListener('click', () => { reset(); input.focus(); });
  window.addEventListener('pagehide', reset);
  reset();
})();
