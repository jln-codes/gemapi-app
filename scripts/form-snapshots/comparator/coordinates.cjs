// Coordonnées de repérage prospectives, calculées sur la géométrie lue (EPSG:4326).
// Réutiliser les définitions du SCR métier et proj4 déjà livrés par l’application.
const proj4=require("../../../webapp/frontend/vendor/proj4/proj4.js");
const {projectedCRS}=require("../../../webapp/frontend/js/entity-geometry-draft.js");

function summarizeCoordinates(detail) {
  const shape=detail?.geometry;
  if (!shape) return [];
  const projection=projectedCRS[detail.srid];
  const crs=projection ? "EPSG:"+detail.srid : null;
  const finite=pair=>Array.isArray(pair) && pair.length>=2 && pair.slice(0,2).every(Number.isFinite);
  function work(point) {
    if (!finite(point) || Math.abs(point[0])>180 || Math.abs(point[1])>90) throw Error("Position invalide");
    const result=projection ? proj4("EPSG:4326",projection,point.slice(0,2)) : point.slice(0,2);
    if (!finite(result)) throw Error("Projection invalide");
    return result;
  }
  function row(label,point,original) {
    const lonlat=original?.slice(0,2) || (projection ? proj4(projection,"EPSG:4326",point) : point);
    if (!finite(lonlat) || !finite(point)) throw Error("Position invalide");
    return {label,lonlat,xy:projection ? point : null,crs};
  }
  const exact=(label,point)=>row(label,work(point),point);
  // Calcul sur des coordonnées translatées pour éviter la perte de précision
  // des grandes coordonnées Lambert. L’orientation du contour ne change pas
  // son poids : les trous sont soustraits indépendamment du sens des anneaux.
  function ringMoment(ring) {
    const points=ring.map(work);
    if (points.length<4) throw Error("Anneau incomplet");
    const [ox,oy]=points[0];
    let twiceArea=0,mx=0,my=0;
    for (let i=0;i<points.length;i++) {
      const [x,y]=points[i].map((v,j)=>v-[ox,oy][j]);
      const [u,v]=points[(i+1)%points.length].map((n,j)=>n-[ox,oy][j]);
      const cross=x*v-u*y;
      twiceArea+=cross;
      mx+=(x+u)*cross; my+=(y+v)*cross;
    }
    if (!twiceArea) throw Error("Anneau sans aire");
    return {weight:Math.abs(twiceArea),point:[ox+mx/(3*twiceArea),oy+my/(3*twiceArea)]};
  }
  function surfaceCenter(polygons) {
    let area=0,x=0,y=0;
    for (const polygon of polygons) for (const [i,ring] of polygon.entries()) {
      const {weight,point}=ringMoment(ring);
      const signed=i ? -weight : weight;
      area+=signed; x+=signed*point[0]; y+=signed*point[1];
    }
    if (!(area>0)) throw Error("Surface sans aire");
    return [x/area,y/area];
  }
  function extentCenter(collection) {
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    function add(point) {
      const [x,y]=work(point);
      minX=Math.min(minX,x); minY=Math.min(minY,y); maxX=Math.max(maxX,x); maxY=Math.max(maxY,y);
    }
    function visit(geometry) {
      const {type,coordinates,geometries}=geometry;
      if (type==="GeometryCollection") return geometries.forEach(visit);
      const depth={Point:0,MultiPoint:1,LineString:1,MultiLineString:2,Polygon:2,MultiPolygon:3}[type];
      if (depth===undefined) throw Error("Type non pris en charge");
      function descend(value,d) {
        if (d===0) add(value);
        else value.forEach(part=>descend(part,d-1));
      }
      descend(coordinates,depth);
    }
    visit(collection);
    if (!Number.isFinite(minX)) throw Error("Emprise vide");
    return [(minX+maxX)/2,(minY+maxY)/2];
  }
  try {
    const {type,coordinates}=shape;
    if (type==="Point") return [exact("Position",coordinates)];
    if (type==="LineString" || type==="MultiLineString") {
      const lines=(type==="LineString" ? [coordinates] : coordinates).filter(line=>line.length);
      if (!lines.length) return [];
      // Ordre de la géométrie fournie, sans supposer un sens hydraulique.
      return [exact("Début",lines[0][0]),exact("Fin",lines.at(-1).at(-1))];
    }
    if (type==="Polygon" || type==="MultiPolygon")
      return [row("Centroïde",surfaceCenter(type==="Polygon" ? [coordinates] : coordinates))];
    if (type==="MultiPoint") {
      if (!coordinates.length) return [];
      const sum=coordinates.map(work).reduce(([x,y],[u,v])=>[x+u,y+v],[0,0]);
      return [row("Centroïde",sum.map(value=>value/coordinates.length))];
    }
    if (type==="GeometryCollection") return [row("Centre",extentCenter(shape))];
  } catch { /* Ne jamais inventer un emplacement ni reprendre une liste de sommets. */ }
  return [];
}

module.exports={summarizeCoordinates};
