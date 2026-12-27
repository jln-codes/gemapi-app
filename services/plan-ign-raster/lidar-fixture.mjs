// Test-only synthetic, uncompressed, single-strip GeoTIFF. No IGN data.
import { blockGeometry } from './lidar-grid.mjs';
import { encodeLidarGeoTiff } from './lidar-geotiff.mjs';

export function syntheticLidarGeoTiff(block, { value = 42.5, ...options } = {}) {
  const { width, height } = blockGeometry(block);
  return encodeLidarGeoTiff(block, new Float32Array(width * height).fill(value), options);
}

export function fixtureTagOffset(bytes, tag) {
  const count = bytes.readUInt16LE(8);
  for (let index = 0; index < count; index++) {
    const at = 10 + index * 12;
    if (bytes.readUInt16LE(at) === tag) return at;
  }
  throw new Error(`Missing fixture tag ${tag}`);
}
