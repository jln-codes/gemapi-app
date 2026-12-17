import { readFile } from 'node:fs/promises';

// Read the renderer subset of the same TOML catalogue validated by Python.
// Unsupported syntax in these fields fails closed; this is not a second registry.
function scalar(raw) {
  if (raw.startsWith('"') || raw.startsWith('[')) return JSON.parse(raw.replace(/,\s*\]/g, ']'));
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw === 'true' || raw === 'false') return raw === 'true';
  throw new Error(`Unsupported basemap catalogue scalar: ${raw}`);
}

export function parseBasemapCatalog(text, products) {
  const definitions = new Map();
  let section = 'root';
  let current = null;
  let version;
  const finish = () => {
    if (!current) return;
    const product = products.get(current.id);
    if (!product || definitions.has(current.id) ||
        (current.enabled && product.policy !== 'persistent-reconstructible') ||
        Math.max(product.resource_max_age_seconds, product.tile_max_age_seconds) > 31_536_000 ||
        (current.adapter === 'wmts_raster' && !product.tile_max_age_seconds)) {
      throw new Error('Invalid basemap or missing operational cache product');
    }
    definitions.set(current.id, current);
  };
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index].replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    if (line === '[[basemaps]]') {
      finish();
      current = {};
      section = 'basemap';
      continue;
    }
    if (/^\[.*\]$/.test(line)) {
      if (!current || !['[basemaps.capabilities]', '[basemaps.offline]'].includes(line)) {
        throw new Error('Invalid basemap section');
      }
      section = 'other';
      continue;
    }
    while (/=\s*\[/.test(line) && (line.match(/\[/g)?.length || 0) >
        (line.match(/\]/g)?.length || 0)) {
      if (++index >= lines.length) throw new Error('Unclosed basemap catalogue array');
      line += lines[index].replace(/\s+#.*$/, '').trim();
    }
    const match = /^([a-z_]+)\s*=\s*(.+)$/.exec(line);
    if (!match) throw new Error('Invalid basemap catalogue entry');
    const [, name, value] = match;
    if (section === 'root') {
      if (name !== 'contract_version' || version !== undefined) throw new Error('Invalid basemap header');
      version = scalar(value);
    }
    if (section === 'basemap') {
      if (name === 'cache' || Object.hasOwn(current, name)) throw new Error('Invalid basemap entry');
      if (['id', 'display_name', 'enabled', 'adapter', 'public_tilejson_url', 'provider_endpoint',
        'provider_layer', 'provider_style', 'tile_matrix_set', 'wmts_matrix_limits',
        'wmts_publication', 'cache_generation', 'native_min_zoom', 'native_max_zoom',
        'attribution', 'tile_format'].includes(name)) current[name] = scalar(value);
    }
  }
  finish();
  if (version !== 1 || !definitions.size) throw new Error('Invalid basemap catalogue');
  return definitions;
}

export async function loadBasemapCatalog(filename, products) {
  return parseBasemapCatalog(await readFile(filename, 'utf8'), products);
}
