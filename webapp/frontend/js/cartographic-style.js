/* Adaptation des dimensions, motifs et couleurs de la charte au rendu Leaflet. */
(function (root, factory) {
  const api = factory(typeof module === "object" && module.exports ? require("./cartographic-charter-data.js") : root.CartographicCharter);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CartographicStyle = api;
})(globalThis, function (charter) {
  "use strict";
  const families = new Map(charter.families.map(family => [family.id, family]));
  const componentFamilies = new Set(charter.legend.groups.find(group =>
    group.label === "Composants du patrimoine").families);
  const px = charter.backgrounds.css_px_per_mm;
  // Motifs du prototype Leaflet qualifié avec la charte, exprimés en pixels CSS.
  const dashes = {solid:null, dash:"8 5", dot:"2 4", "dash dot":"8 4 2 4"};
  function dimension(type) { return type?.replace(/^Multi/, "").replace("LineString", "Line"); }
  function family(key) {
    const result = families.get(key);
    if (!result) throw new Error(`Famille cartographique inconnue : ${key}`);
    return result;
  }
  function symbol(key, type, properties = {}) {
    const entry = family(key);
    const style = entry.styles[dimension(type) || entry.geometries[0]];
    if (!style) throw new Error(`Dimension cartographique inconnue : ${key}/${type}`);
    const category = style.classification.categories.find(item =>
      item.value === properties.statut_id || (!properties.statut_id && item.label === properties.statut));
    return {style, parts:(category ? style.symbols[category.symbol] : Object.values(style.symbols)[0]).parts};
  }
  function pathStyle(key, type, properties = {}, {dark = false, urgency = null} = {}) {
    const part = symbol(key,type,properties).parts[0];
    if (part.kind === "markers_along_line") return {color:part.symbol.parts[0].stroke.rgb, weight:8, opacity:0, fill:false};
    const context = dark ? charter.backgrounds.dark_context : charter.backgrounds.light_context;
    const color = key === "contour_administratif" ? "#c52222" : context[key] || urgency?.lineColor || part.stroke.rgb;
    return {color, weight:part.stroke_width.value * px, opacity:part.stroke.alpha,
      dashArray:dashes[part.pattern] || null, lineCap:"round", lineJoin:"round",
      fill:part.kind === "fill" && Boolean(part.fill?.alpha),
      fillColor:urgency?.color || part.fill?.rgb || color, fillOpacity:part.fill?.alpha || 0};
  }
  function haloStyle(key,type,style,dark) {
    const {halo,dark_polygon_halo:polygon} = charter.backgrounds;
    if (dimension(type) === "Line" && halo.for_families.includes(key))
      return {...style,color:dark ? halo.dark : halo.light,weight:style.weight+halo.line_mm*px,opacity:.88,fill:false};
    if (dimension(type) === "Polygon" && dark && polygon.families.includes(key))
      return {...style,color:polygon.color,weight:style.weight+polygon.width_mm*px,opacity:.86,fill:false};
    return null;
  }
  // Formes géométriques simples, tous les paramètres graphiques proviennent de la charte.
  const shapes = {
    circle:'<circle cx="10" cy="10" r="7.8"/>',
    square:'<rect x="2.4" y="2.4" width="15.2" height="15.2"/>',
    diamond:'<polygon points="10,1.8 18.2,10 10,18.2 1.8,10"/>',
    triangle:'<polygon points="10,1.8 18.3,17.4 1.7,17.4"/>',
    hexagon:'<polygon points="5.1,2.1 14.9,2.1 19,10 14.9,17.9 5.1,17.9 1,10"/>',
    cross_fill:'<path d="M7 1.5H13V7H18.5V13H13V18.5H7V13H1.5V7H7Z"/>',
    line:'<path d="M10 1V19"/>',
  };
  function marker(part,{urgency = null, angle = 0} = {}) {
    const size = part.size.value * px * charter.backgrounds.point_icon_padding_factor;
    const fill = urgency?.color || part.fill.rgb;
    const stroke = urgency?.borderColor || part.stroke.rgb;
    const width = 20 * part.stroke_width.value / part.size.value;
    const html = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="100%" height="100%" aria-hidden="true"><g transform="rotate(${angle+part.angle} 10 10)" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round">${shapes[part.shape]}</g></svg>`;
    return {html,size,shape:part.shape,fill,stroke};
  }
  function legendSymbol(key,type,properties = {}, options = {}) {
    const part = symbol(key,type,properties).parts[0];
    if (part.kind === "marker") return marker(part,options).html;
    if (part.kind === "markers_along_line") return marker(part.symbol.parts[0]).html;
    const style = pathStyle(key,type,properties,options);
    const shape = dimension(type)==="Polygon" ? '<rect x="3" y="4" width="18" height="12"/>' : '<path d="M2 10H22"/>';
    const dash = style.dashArray ? ` stroke-dasharray="${style.dashArray}"` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 20" width="100%" height="100%" aria-hidden="true"><g stroke="${style.color}" stroke-width="${Math.min(style.weight,3)}"${dash} fill="${style.fill ? style.fillColor : "none"}" fill-opacity="${style.fillOpacity}">${shape}</g></svg>`;
  }
  function darkBackground(basemap) { return basemap?.id === "ign-ortho"; }
  return {charter,px,family,dimension,symbol,pathStyle,haloStyle,marker,legendSymbol,darkBackground,componentFamilies};
});
