const {test}=require("node:test");
const assert=require("node:assert/strict");
const charts=require("../frontend/js/hydro-charts.js");
const t=Date.parse("2026-10-25T01:00Z")/1000;
const points=[{end:t,value:-2,segment:"A"},{end:t+300,value:73,segment:"A"},
  {end:t+300,value:0,segment:"B"},{end:t+600,value:null,segment:"A"},
  {end:t+700,value:4,segment:"A"},{end:t+4301,value:8,segment:"A"}];
const s={source:"hubeau",label:"=CMD<svg>",support:" -formula",product:"H",points,unit:"m",
  export:true,attribution:"Test",station:"A"};
test("Horloge continue, deux segments non fusionnés et interruptions",()=>{
  const panel=charts.panels([s],3)[2];
  assert.equal(panel.tracks.length,2);
  assert.equal(charts.atTime(panel.tracks[0],t+300),"73");
  assert.equal(charts.atTime(panel.tracks[0],t+200),"—");
  assert.equal(charts.atTime(panel.tracks[1],t+300),"0");
  assert.equal(charts.split([{end:t},{end:t+300,continuity:0}],()=>true,3600).length,1);
  assert.equal(charts.split([{end:t},{end:t+300,continuity:1}],()=>true,3600).length,2);
  assert.equal(charts.split(panel.tracks[0].points,charts.usable,3600).length,3);
  assert.equal(charts.iso(t+3600),"2026-10-25T02:00:00.000Z");
});
test("Export long UTF-8 filtré, négatifs numériques et SVG autonome",()=>{
  const csv=[...charts.csv([s,{...s,export:false,station:"Fuite"}],"=danger")].join("");
  assert.doesNotMatch(csv,/Fuite/);
  assert.match(csv,/;-2;/);
  assert.match(csv,/"' -formula"/);
  assert.match(csv,/"'=danger"/);
  const svg=charts.documentSvg(charts.panels([s],6),{start:t,end:t+7200,cursor:t+300,message:"Absent"},
    ["<script>op()</script>"]);
  assert.doesNotMatch(svg,/<script|href=|NaN|undefined/);
  assert.match(svg,/&lt;script&gt;/);
  assert.match(svg,/73 m/);
});
test("CSV long, lacunes et champs échappés",()=>{
  const native=Array.from({length:8640},(_,i)=>({end:t+i*300,value:i%2?null:0}));
  const lines=[...charts.csv([{...s,points:[],native,support:'Test "a";\n b'}],"partiel")];
  assert.equal(lines.length,8641);
  assert.match(lines.at(-1),/manquant/);
  assert.match(lines[1],/"Test ""a"";\n b"/);
  assert.match(lines[1],/;0;/);
});
