import { copyFile, mkdir } from 'node:fs/promises';

const source = new URL('./src/', import.meta.url);
const output = new URL('./dist/jpeg-location-check/', import.meta.url);
await mkdir(output, { recursive: true });
for (const name of ['index.html', 'style.css', 'exif.mjs', 'main.mjs']) {
  await copyFile(new URL(name, source), new URL(name, output));
}
