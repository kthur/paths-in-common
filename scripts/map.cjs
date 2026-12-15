const fs = require("node:fs");
const path = require("node:path");
const base = path.dirname(require.resolve("leaflet/package.json"));
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><style>${fs.readFileSync(path.join(base, "dist/leaflet.css"), "utf8")}.leaflet-tooltip.count{background:transparent;box-shadow:none;border:0;color:white;font-weight:bold;font-size:11px}html,body,#map{touch-action:none;overscroll-behavior:none;overflow:hidden;height:100%;margin:0;background:#e1e6da}</style></head><body><div id="map"></div><script>${fs.readFileSync(path.join(base, "dist/leaflet.js"), "utf8")}</script><script>
const map=L.map('map',{zoomControl:true,dragging:true,touchZoom:true,worldCopyJump:true,attributionControl:false}).setView([36.4,127.8],6);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19}).addTo(map);
L.control.attribution({prefix:false}).addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>').addTo(map);
window.worldView=()=>map.fitWorld({animate:false});
window.photoView=()=>{
  if(!points.length)return;
  const bounds=L.latLngBounds([]);
  for(const p of points)bounds.extend([p.lat,p.lon]);
  map.fitBounds(bounds,{padding:[30,30],maxZoom:16,animate:false});
};
const layer=L.layerGroup().addTo(map);
let points=[], selected=-1;
function draw(){
  layer.clearLayers();
  const groups=new Map(), bounds=map.getBounds().pad(.12);
  const center=map.getCenter().lng,west=bounds.getWest(),east=bounds.getEast(),north=bounds.getNorth(),south=bounds.getSouth();
  for(const p of points){
    const lon=p.lon+360*Math.round((center-p.lon)/360);
    if(p.lat<south||p.lat>north||lon<west||lon>east)continue;
    const pixel=map.project([p.lat,lon]);
    const key=Math.floor(pixel.x/48)+','+Math.floor(pixel.y/48);
    const group=groups.get(key)||{point:p,count:0};
    group.count++;
    if(p.i===selected)group.point=p;
    groups.set(key,group);
  }
  for(const {point:p,count} of groups.values()){
    const color=p.i===selected?'#ab5331':'#225b48';
    const lon=p.lon+360*Math.round((center-p.lon)/360);
    const marker=L.circleMarker([p.lat,lon],{radius:count>1?17:8,color:'#fff',weight:2,fillColor:color,fillOpacity:1}).addTo(layer);
    if(count>1)marker.bindTooltip(String(count),{permanent:true,direction:'center',className:'count'});
    marker.on('click',()=>{if(count>1&&map.getZoom()<16)map.setView([p.lat,p.lon],Math.min(16,map.getZoom()+3));else window.ReactNativeWebView.postMessage(String(p.i));});
  }
}
map.on('moveend',draw);
window.focusPhoto=(i)=>{selected=i;const p=points.find(x=>x.i===i);if(p)map.setView([p.lat,p.lon],Math.max(14,map.getZoom()),{animate:false});draw();};
window.addPoints=(batch,reset,last)=>{if(reset)points=[];for(const p of batch)points.push(p);if(last)draw();};

</script></body></html>`;
const dest = path.join(__dirname, "../src/map-html.ts");
const output = "export default " + JSON.stringify(html) + ";\n";
if (!fs.existsSync(dest) || fs.readFileSync(dest, "utf8") !== output)
  fs.writeFileSync(dest, output);
