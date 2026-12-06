import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = source.indexOf('function readBlobAsDataUrl(blob)');
const end = source.indexOf('\nfunction initGallery()', start);
assert.notEqual(start, -1, 'gallery image preparation should exist');
assert.notEqual(end, -1, 'gallery image preparation should end before gallery initialization');

let drawnDimensions;
let closed = false;
let outputSize = 100;
const canvas = {
  width: 0,
  height: 0,
  getContext: () => ({ drawImage: (_image, _x, _y, width, height) => { drawnDimensions = [width, height]; } }),
  toBlob(callback, type) {
    callback(new Blob([new Uint8Array(outputSize)], { type }));
  }
};
const context = vm.createContext({
  createImageBitmap: async () => ({ width: 4000, height: 2000, close: () => { closed = true; } }),
  document: { createElement: () => canvas },
  Blob,
  FileReader: class {
    readAsDataURL(blob) {
      this.result = `data:${blob.type};base64,compressed`;
      queueMicrotask(() => this.onload());
    }
  }
});
vm.runInContext(
  `${source.slice(start, end)}; globalThis.prepare = prepareGalleryPhoto;`,
  context
);

const photo = await context.prepare({ type: 'image/jpeg', size: 2 * 1024 * 1024 });
assert.equal(photo, 'data:image/webp;base64,compressed');
assert.deepEqual(drawnDimensions, [1600, 800], 'large photos should be scaled proportionally to 1600px');
assert.equal(closed, true, 'decoded image resources should be released');

await assert.rejects(
  context.prepare({ type: 'application/octet-stream', size: 100 }),
  /plik graficzny/i
);
await assert.rejects(
  context.prepare({ type: 'image/gif', size: 601 * 1024 }),
  /600 KB/i
);

outputSize = 601 * 1024;
await assert.rejects(
  context.prepare({ type: 'image/jpeg', size: 2 * 1024 * 1024 }),
  /600 KB/i
);

console.log('gallery image processing tests passed');
