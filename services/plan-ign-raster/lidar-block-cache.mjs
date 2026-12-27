import { createHash } from 'node:crypto';
import { blockGeometry, LIDAR_GRID_V1, lidarGrid } from './lidar-grid.mjs';
import { MAX_GEOTIFF_BYTES, validateLidarGeoTiff, encodeLidarGeoTiff } from './lidar-geotiff.mjs';

export const LIDAR_PRODUCT_ID = 'ign-lidar-hd-mnt';
export const LIDAR_SOURCE_V1 = Object.freeze({ endpoint: 'https://data.geopf.fr/wms-r/wms',
  service: 'WMS', version: '1.3.0', layer: 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93',
  style: 'normal', format: 'image/geotiff', crs: 'EPSG:2154' });
const MAX_ACTIVE = 2;
const MAX_WAITING = 16;
const NEGATIVE_TTL = 24 * 60 * 60 * 1000;

function boundedWork() {
  let active = 0;
  const waiting = [];
  return async (task) => {
    if (active >= MAX_ACTIVE) {
      if (waiting.length >= MAX_WAITING) throw new Error('LiDAR block work queue full');
      await new Promise((resolve) => waiting.push(resolve));
    } else active++;
    try { return await task(); }
    finally {
      if (waiting.length) waiting.shift()(); // transfer the occupied slot
      else active--;
    }
  };
}

function coordKey(index) { return `${index < 0 ? 'n' : 'p'}${Math.abs(index)}`; }

export function lidarBlockIdentity(product, block, grid = lidarGrid(block?.level),
  source = LIDAR_SOURCE_V1) {
  const { bbox } = blockGeometry(block, grid);
  if (product?.artifact?.format !== 'geotiff-float32' ||
      product.artifact.grid_id !== grid.id ||
      !/^[a-z][a-z0-9-]+$/.test(product.artifact.generation)) {
    throw new Error('LiDAR product and grid differ');
  }
  const fingerprint = createHash('sha256').update(JSON.stringify({ grid, source })).digest('hex').slice(0, 24);
  const window = block.window ? `-${block.window.join('-')}` : '';
  return { key: `${product.artifact.generation}/${fingerprint}/${coordKey(block.ix)}/${coordKey(block.iy)}${window}.tif`,
    bbox, generation: product.artifact.generation, fingerprint };
}

class LidarBlockCache {
  constructor(entry, product, schedule) {
    this.entry = entry;
    this.product = product;
    this.schedule = schedule;
    this.inFlight = new Map();
  }

  #share(key, task) {
    if (this.inFlight.has(key)) return this.inFlight.get(key);
    const promise = Promise.resolve().then(task);
    this.inFlight.set(key, promise);
    void promise.finally(() => {
      if (this.inFlight.get(key) === promise) this.inFlight.delete(key);
    }).catch(() => {});
    return promise;
  }

  async #read(block, key, samples = false) {
    let validation;
    const check = async (bytes) => {
      try { validation = await validateLidarGeoTiff(bytes, block, lidarGrid(block.level), { samples }); return true; }
      catch { return false; }
    };
    const existing = await this.entry.tiles.read(key, check, { maxBytes: MAX_GEOTIFF_BYTES });
    return existing ? { ...existing, validation } : null;
  }

  async read(block) {
    const { key } = lidarBlockIdentity(this.product, block);
    return this.#share(`read:${key}`, () => this.schedule(() => this.#read(block, key)));
  }

  async negative(block) {
    const key = lidarBlockIdentity(this.product, block).key + '.absent';
    const result = await this.entry.tiles.inspect(key, bytes => {
      const time = Number(bytes.toString());
      return Number.isFinite(time) && time <= Date.now() && Date.now() - time < NEGATIVE_TTL;
    }, 32);
    return result.status === 'present';
  }

  async rememberNegative(block) {
    const key = lidarBlockIdentity(this.product, block).key + '.absent';
    try { await this.entry.tiles.write(key, Buffer.from(String(Date.now())), () => true, { noEviction: true }); }
    catch { /* a negative observation must not consume reserved cache space */ }
  }

  async inspect(block) {
    const { key } = lidarBlockIdentity(this.product, block);
    return this.schedule(async () => {
      let validation;
      const result = await this.entry.tiles.inspect(key, async bytes => {
        try { validation = await validateLidarGeoTiff(bytes, block); return true; }
        catch { return false; }
      }, MAX_GEOTIFF_BYTES);
      if (result.status === 'present') return { ...result, status: validation.hasElevation ? 'data' : 'no_data',
        valid_pixels:validation.validPixels };
      if (result.status === 'missing' && await this.negative(block)) return { status: 'no_coverage' };
      return result;
    });
  }

  // Reconstruct a completely covered window from stable native tiles. A
  // derived raster is returned only to this request, without a second pyramid.
  async #derived(block, signal) {
    if (!block.level && !block.window) return null;
    const { bbox, width, height, resolutionM } = blockGeometry(block);
    const firstX = Math.floor(bbox[0] / 256), lastX = Math.ceil(bbox[2] / 256) - 1;
    const firstY = Math.floor(bbox[1] / 256), lastY = Math.ceil(bbox[3] / 256) - 1;
    if ((lastX-firstX+1)*(lastY-firstY+1) > 64) return null;
    const output = new Float32Array(width * height).fill(NaN);
    let dataTiles = 0;
    for (let ix = firstX; ix <= lastX; ix++) for (let iy = firstY; iy <= lastY; iy++) {
      signal?.throwIfAborted();
      const native = { ix, iy };
      const result = await this.#read(native, lidarBlockIdentity(this.product, native).key, true);
      if (!result) {
        if (await this.negative(native)) continue;
        return null;
      }
      dataTiles++;
      const { samples } = result.validation;
      const west = ix * 256, north = (iy + 1) * 256;
      const left = Math.max(0, Math.ceil((west-bbox[0])/resolutionM-.5));
      const right = Math.min(width, Math.ceil((west+256-bbox[0])/resolutionM-.5));
      const top = Math.max(0, Math.floor((bbox[3]-north)/resolutionM+.5));
      const bottom = Math.min(height, Math.floor((bbox[3]-north+256)/resolutionM+.5));
      for (let row = top; row < bottom; row++) for (let col = left; col < right; col++) {
        const x = Math.floor((bbox[0]+(col+.5)*resolutionM-west)*2);
        const y = Math.floor((north-bbox[3]+(row+.5)*resolutionM)*2);
        if (x>=0 && x<512 && y>=0 && y<512) output[row*width+col] = samples[y*512+x];
      }
    }
    if (!dataTiles) return {bytes:null, validation:null, status:'NO_COVERAGE', cache:'DERIVED'};
    const bytes = encodeLidarGeoTiff(block, output, { nodata: 'nan' });
    return { bytes, validation: await validateLidarGeoTiff(bytes, block), cache: 'DERIVED' };
  }

  async write(block, bytes) {
    const { key } = lidarBlockIdentity(this.product, block);
    return this.schedule(async () => {
      await validateLidarGeoTiff(bytes, block);
      await this.entry.tiles.write(key, bytes, () => true);
      return { key, bytes: bytes.length };
    });
  }

  async getOrCreate(block, producer, { timings, signal, noEviction = false } = {}) {
    if (typeof producer !== 'function') throw new Error('A trusted block producer is required');
    const identity = lidarBlockIdentity(this.product, block);
    return this.#share(`produce:${identity.key}`, () => this.schedule(async () => {
      const unpin = this.entry.tiles.pin([identity.key]);
      try {
      signal?.throwIfAborted();
      const readStarted = performance.now();
      const existing = await this.#read(block, identity.key);
      if (timings) timings.readMs = performance.now() - readStarted;
      if (existing) return { ...existing, key: identity.key, cache: 'HIT' };
      const derived = await this.#derived(block, signal);
      if (derived) return { ...derived, key: identity.key };
      const bytes = await producer({ ...block, bbox: identity.bbox });
      const validateStarted = performance.now();
      let validation;
      try { validation = await validateLidarGeoTiff(bytes, block); }
      catch (cause) {
        const error = new Error('Invalid acquired LiDAR GeoTIFF', { cause });
        error.code = 'INVALID_GEOTIFF';
        throw error;
      }
      if (timings) timings.validationMs = performance.now() - validateStarted;
      const writeStarted = performance.now();
      await this.entry.tiles.write(identity.key, bytes, () => true, { signal, noEviction });
      if (timings) timings.writeMs = performance.now() - writeStarted;
      return { bytes, key: identity.key, validation, cache: 'CREATED' };
      } finally { unpin(); }
    }));
  }
}

export function createLidarBlockCacheFactory(registry, catalogue) {
  const product = catalogue.products.get(LIDAR_PRODUCT_ID);
  if (product?.scope !== 'global' || product.artifact?.grid_id !== LIDAR_GRID_V1.id ||
      product.artifact?.format !== 'geotiff-float32') throw new Error('Missing global numeric LiDAR cache product');
  const cache = new LidarBlockCache(registry.get(LIDAR_PRODUCT_ID), product, boundedWork());
  return { async get() { await registry.resolve(LIDAR_PRODUCT_ID); return cache; },
    availableBytes: () => registry.availableBytes() };
}
