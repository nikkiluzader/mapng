// services/assetExports.js: a downloaded picture is named for what it holds (the satellite picture is a JPEG and was
// saved as "texture_….png").
import test from 'node:test';
import assert from 'node:assert/strict';
import { pictureKind, pictureFileName } from '../services/assetExports.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);

test('a picture\'s kind from its first bytes', () => {
  assert.deepEqual(pictureKind(PNG), { ext: 'png', mime: 'image/png' });
  assert.deepEqual(pictureKind(JPG), { ext: 'jpg', mime: 'image/jpeg' });
  assert.deepEqual(pictureKind(WEBP), { ext: 'webp', mime: 'image/webp' });
  assert.equal(pictureKind(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), null);
  assert.equal(pictureKind(null), null);
  assert.deepEqual(pictureKind(JPG.buffer), { ext: 'jpg', mime: 'image/jpeg' });
});

test('a JPEG is never saved as .png', () => {
  assert.equal(pictureFileName('texture_34.7276_33.1362.png', JPG), 'texture_34.7276_33.1362.jpg');
  assert.equal(pictureFileName('texture_34.7276_33.1362_tile2.png', JPG), 'texture_34.7276_33.1362_tile2.jpg');
  assert.equal(pictureFileName('texture.PNG', JPG), 'texture.jpg');
});

test('a name that already fits, or bytes that are no picture, is left alone', () => {
  assert.equal(pictureFileName('osm_texture_1.5_2.5.png', PNG), 'osm_texture_1.5_2.5.png');
  assert.equal(pictureFileName('photo.jpeg', JPG), 'photo.jpeg');
  assert.equal(pictureFileName('photo.jpg', JPG), 'photo.jpg');
  assert.equal(pictureFileName('thing.png', new Uint8Array([0, 0, 0, 0])), 'thing.png');
  assert.equal(pictureFileName('texture.jpg', PNG), 'texture.png');
  // (coordinates carry dots: only a picture's ending is replaced)
  assert.equal(pictureFileName('texture_34.7276_33.1362', JPG), 'texture_34.7276_33.1362.jpg');
});
