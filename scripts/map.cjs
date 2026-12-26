const fs = require("node:fs");
const path = require("node:path");
const base = path.dirname(require.resolve("leaflet/package.json"));
const gl=path.dirname(require.resolve("maplibre-gl"));
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><style>${fs.readFileSync(path.join(base, "dist/leaflet.css"), "utf8")}.leaflet-tooltip.count{background:transparent;box-shadow:none;border:0;color:white;font-weight:bold;font-size:11px}html,body,#map{touch-action:none;overscroll-behavior:none;overflow:hidden;height:100%;margin:0;background:#e1e6da}${fs.readFileSync(path.join(gl,"maplibre-gl.css"),"utf8")}
#modes{position:absolute;top:10px;left:10px;z-index:5}
#heat{position:absolute;bottom:42px;left:10px;z-index:1100}#heat,#modes button,.pin{background:#fff;color:#203b33;border:0;border-radius:9px;padding:9px;font:bold 13px sans-serif;box-shadow:0 1px 6px #0005}
.pin{background:#16634e;border:2px solid white;color:white;border-radius:50%;padding:0;width:19px;height:19px}
.pin.group{width:37px;height:37px}.pin.current{background:#c45929}
</style></head><body><div id="map"></div><button id="heat" aria-pressed="false">히트맵</button><div id="modes" hidden><button id="roads">일반 지도</button> <button id="tilt">평면</button></div><script>${fs.readFileSync(path.join(gl,"maplibre-gl.js"),"utf8")}</script><script>${fs.readFileSync(path.join(base, "dist/leaflet.js"), "utf8")}</script><script>
${fs.readFileSync(path.join(__dirname,"heat.js"),"utf8")}
function fallback(){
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
const routeLayer=L.layerGroup().addTo(map);
let points=[], selected=-1;
const heat=densityLayer(draw);
map.on("movestart",heat.hide);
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
  if(heat.paint(groups,p=>map.latLngToContainerPoint([p.lat,p.lon+360*Math.round((center-p.lon)/360)])))return;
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
window.setRoute=(segments)=>{
  routeLayer.clearLayers();
  if(!Array.isArray(segments))return;
  for(const seg of segments){
    if(!Array.isArray(seg)||seg.length<2)continue;
    const latlngs=[];
    let prevLon=null;
    for(const pt of seg){
      if(!pt||typeof pt.lat!=='number'||typeof pt.lon!=='number')continue;
      let lon=pt.lon;
      if(prevLon!==null)lon+=360*Math.round((prevLon-lon)/360);
      prevLon=lon;
      latlngs.push([pt.lat,lon]);
    }
    if(latlngs.length>=2){
      L.polyline(latlngs,{color:'#ffffff',weight:5,opacity:0.85,lineCap:'round',lineJoin:'round'}).addTo(routeLayer);
      L.polyline(latlngs,{color:'#c45929',weight:3,opacity:0.92,lineCap:'round',lineJoin:'round'}).addTo(routeLayer);
    }
  }
};

}
${fs.readFileSync(path.join(__dirname,"terrain.js"),"utf8")}
</script></body></html>`;
const dest = path.join(__dirname, "../src/map-html.ts");
const output = "export default " + JSON.stringify(html) + ";\n";
if (!fs.existsSync(dest) || fs.readFileSync(dest, "utf8") !== output)
  fs.writeFileSync(dest, output);
