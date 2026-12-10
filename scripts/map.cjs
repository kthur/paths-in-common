const fs = require("node:fs");
const path = require("node:path");
const base = path.dirname(require.resolve("leaflet/package.json"));
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><style>${fs.readFileSync(path.join(base, "dist/leaflet.css"), "utf8")}html,body,#map{height:100%;margin:0;background:#e1e6da}</style></head><body><div id="map"></div><script>${fs.readFileSync(path.join(base, "dist/leaflet.js"), "utf8")}</script><script>
const map=L.map('map',{zoomControl:false,attributionControl:false}).setView([36.4,127.8],6);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19}).addTo(map);
L.control.attribution({prefix:false}).addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>').addTo(map);
const layer=L.layerGroup().addTo(map);
window.update=(points,index,focus)=>{layer.clearLayers();points.forEach(p=>{const selected=p.i===index; L.circleMarker([p.lat,p.lon],{radius:selected?10:6,color:'#fff',weight:2,fillColor:selected?'#ab5331':'#225b48',fillOpacity:1}).addTo(layer).on('click',()=>window.ReactNativeWebView.postMessage(String(p.i)));}); const p=points.find(p=>p.i===index); if(focus && p)map.setView([p.lat,p.lon],14);};
</script></body></html>`;
const dest = path.join(__dirname, "../src/map-html.ts");
const output = "export default " + JSON.stringify(html) + ";\n";
if (!fs.existsSync(dest) || fs.readFileSync(dest, "utf8") !== output)
  fs.writeFileSync(dest, output);
