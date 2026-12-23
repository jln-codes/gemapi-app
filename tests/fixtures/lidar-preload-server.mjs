// Qualification only, on loopback with synthetic GeoTIFFs and an isolated cache.
import http from 'node:http';
import path from 'node:path';
import { appendFile, access } from 'node:fs/promises';
import { loadCacheProducts } from '../../services/plan-ign-raster/cache-products.mjs';
import { createCacheRegistry } from '../../services/plan-ign-raster/cache-registry.mjs';
import { CacheSettings } from '../../services/plan-ign-raster/cache-settings.mjs';
import { createLidarBlockCacheFactory, LIDAR_PRODUCT_ID } from '../../services/plan-ign-raster/lidar-block-cache.mjs';
import { createLidarWmsAcquisition } from '../../services/plan-ign-raster/lidar-wms.mjs';
import { createLidarDistribution } from '../../services/plan-ign-raster/lidar-distribution.mjs';
import { syntheticLidarGeoTiff } from '../../services/plan-ign-raster/lidar-fixture.mjs';
import { createRequestHandler, listen } from '../../services/plan-ign-raster/server.mjs';

const [cacheRoot, token] = process.argv.slice(2);
const policy = await loadCacheProducts(new URL('../../webapp/backend/gemapi_webapp/cartographic_caches.json',import.meta.url));
const freeBytes = async () => {
  try { await access(path.join(cacheRoot,'budget-insufficient')); return policy.minFreeBytes; }
  catch { return 1e12; }
};
const registry = createCacheRegistry(cacheRoot, policy, {freeBytes});
const settings = new CacheSettings({cacheRoot,catalogue:policy,registry});
await settings.load();
const factory=createLidarBlockCacheFactory(registry,policy);
const acquisition=createLidarWmsAcquisition(factory,{fetchImpl:async(url,{signal})=>{
  const query=new URL(url).searchParams;
  const bbox=query.get('BBOX').split(',').map(Number);
  const width=Number(query.get('WIDTH')),height=Number(query.get('HEIGHT'));
  const resolution=(bbox[2]-bbox[0])/width,level=Math.log2(resolution/.5),side=512*resolution;
  const ix=Math.floor(bbox[0]/side),iy=Math.floor(bbox[1]/side);
  const window=[Math.round((bbox[0]-ix*side)/resolution),Math.round((bbox[1]-iy*side)/resolution)];
  window.push(window[0]+width,window[1]+height);
  const block={ix,iy,level,...(width===512&&height===512?{}:{window})};
  await appendFile(path.join(cacheRoot,'fixture-requests.log'),JSON.stringify(block)+'\n');
  await new Promise(resolve=>setTimeout(resolve,180)); signal.throwIfAborted();
  if(ix===3128) return new Response(null,{status:204});
  const bytes=syntheticLidarGeoTiff(block,{value:ix===3129?-9999:42.25});
  return new Response(bytes,{headers:{'Content-Type':'image/geotiff'}});
}});
const distribution=createLidarDistribution(acquisition,policy.products.get(LIDAR_PRODUCT_ID));
const server=http.createServer(createRequestHandler({}, {cacheSettings:settings,adminToken:token,lidarDistribution:distribution,lidarInternalToken:token}));
console.log((await listen(server,{host:'127.0.0.1',port:0})).port);
