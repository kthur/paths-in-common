const canvas = document.createElement("canvas");
const context = canvas.getContext("webgl2");
if (!context) {
  fallback();
} else {
  context.getExtension("WEBGL_lose_context")?.loseContext();
  try { startMap(); } catch (error) { console.error(error); fallback(); }
}

function startMap() {
  const map = new maplibregl.Map({
    container: "map", center: [127.8,36.4], zoom: 5.4, pitch: 48,
    minZoom:-2,maxPitch: 75, maxZoom: 19, attributionControl: false,
    style: {
      version: 8,
      sources: {
        imagery: {type:"raster",tileSize:256,maxzoom:18,
          tiles:["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
          attribution:'<a href="https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9">Esri, Maxar, Earthstar Geographics, GIS User Community</a>'},
        height: {type:"raster-dem",encoding:"terrarium",tileSize:256,maxzoom:14,
          tiles:["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
          attribution:'<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain Tiles</a>'},
        streets:{type:"raster",tileSize:256,maxzoom:19,tiles:["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
          attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}
      },
      layers:[
        {id:"base",type:"background",paint:{"background-color":"#142638"}},
        {id:"satellite",type:"raster",source:"imagery",paint:{"raster-fade-duration":150}},
        {id:"roads",type:"raster",source:"streets",layout:{visibility:"none"}}
      ]
    }
  });
  map.addControl(new maplibregl.NavigationControl({visualizePitch:true}),"top-right");
  map.addControl(new maplibregl.AttributionControl({compact:true}));
  const controls=document.getElementById("modes");
  const tilt=document.getElementById("tilt"), roads=document.getElementById("roads");
  let points=[], selected=-1, raised=true, street=false, markers=[];
  let byIndex=new Map();
  let styleLoaded=false, pendingRoute=null;
  function buildRouteGeoJson(segments){
    const features=[];
    if(Array.isArray(segments)){
      for(const seg of segments){
        if(!Array.isArray(seg)||seg.length<2)continue;
        const coords=[];
        let prevLon=null;
        for(const pt of seg){
          if(!pt||typeof pt.lat!=="number"||typeof pt.lon!=="number")continue;
          let lon=pt.lon;
          if(prevLon!==null)lon+=360*Math.round((prevLon-lon)/360);
          prevLon=lon;
          coords.push([lon,pt.lat]);
        }
        if(coords.length>=2){
          features.push({type:"Feature",geometry:{type:"LineString",coordinates:coords},properties:{}});
        }
      }
    }
    return {type:"FeatureCollection",features};
  }
  function applyRoute(segments){
    const data=buildRouteGeoJson(segments);
    const source=map.getSource("journey-route");
    if(source){
      source.setData(data);
    }else{
      map.addSource("journey-route",{type:"geojson",data});
      map.addLayer({
        id:"journey-route-casing",
        type:"line",
        source:"journey-route",
        layout:{"line-cap":"round","line-join":"round"},
        paint:{"line-color":"#ffffff","line-width":5,"line-opacity":0.85}
      });
      map.addLayer({
        id:"journey-route-line",
        type:"line",
        source:"journey-route",
        layout:{"line-cap":"round","line-join":"round"},
        paint:{"line-color":"#c45929","line-width":3,"line-opacity":0.92}
      });
    }
  }
  function terrain() {
    map.setTerrain(raised ? {source:"height",exaggeration:1.25}:null);
    tilt.textContent=raised?"평면":"3D 지형";
  }
  map.once("style.load",()=>{
    styleLoaded=true;
    terrain();
    controls.hidden=false;
    if(pendingRoute!==null){
      applyRoute(pendingRoute);
      pendingRoute=null;
    }
  });
  tilt.onclick=()=>{
    raised=map.getPitch()<5 || !raised;
    terrain();
    map.easeTo({pitch:raised?58:0,bearing:raised?map.getBearing():0});
  };
  function switchLayer(){
    street=!street;
    map.setLayoutProperty("roads","visibility",street?"visible":"none");
    map.setLayoutProperty("satellite","visibility",street?"none":"visible");
    roads.textContent=street?"위성":"일반 지도";
  }
  roads.onclick=switchLayer;
  let failures=0;
  map.on("error",e=>{
    if(e.sourceId==="imagery" && !street && ++failures===4)switchLayer();
  });
  map.on("sourcedata",e=>{if(e.sourceId==="imagery"&&e.tile?.state==="loaded")failures=0;});
  const heat=densityLayer(draw);
  map.on("movestart",heat.hide);
  function draw(){
    markers.forEach(marker=>marker.remove());
    markers=[];
    const groups=new Map(), bounds=map.getBounds(), center=map.getCenter().lng;
    for(const p of points){
      const lon=p.lon+360*Math.round((center-p.lon)/360);
      if(lon<bounds.getWest()||lon>bounds.getEast()||p.lat<bounds.getSouth()||p.lat>bounds.getNorth())continue;
      const pixel=map.project([lon,p.lat]);
      const key=Math.floor(pixel.x/46)+","+Math.floor(pixel.y/46);
      const group=groups.get(key)||{point:p,count:0};
      group.count++;
      if(p.i===selected)group.point=p;
      groups.set(key,group);
    }
    if(heat.paint(groups,p=>map.project([p.lon+360*Math.round((center-p.lon)/360),p.lat])))return;
    for(const {point:p,count} of groups.values()){
      const el=document.createElement("button");
      el.className="pin"+(p.i===selected?" current":"")+(count>1?" group":"");
      el.textContent=count>1?String(count):"";
      el.setAttribute("aria-label","사진 "+count+"장");
      el.onclick=e=>{
        e.stopPropagation();
        if(count>1&&map.getZoom()<15)map.easeTo({center:[p.lon,p.lat],zoom:Math.min(16,map.getZoom()+3)});
        else window.ReactNativeWebView?.postMessage(String(p.i));
      };
      markers.push(new maplibregl.Marker({element:el}).setLngLat([p.lon,p.lat]).addTo(map));
    }
  }
  map.on("moveend",draw);
  window.addPoints=(batch,reset,last)=>{
    if(reset){points=[];byIndex.clear();}
    for(const p of batch){points.push(p);byIndex.set(p.i,p);}
    if(last)draw();
  };
  window.focusPhoto=i=>{
    selected=i;
    const p=byIndex.get(i);
    if(p)map.jumpTo({center:[p.lon,p.lat],zoom:Math.max(14,map.getZoom())});
    draw();
  };
  window.setRoute=segments=>{
    if(!styleLoaded){pendingRoute=segments;return;}
    applyRoute(segments);
  };
  window.worldView=()=>map.jumpTo({center:[0,0],zoom:Math.log2(Math.min(innerWidth,innerHeight)/512),bearing:0,pitch:0});
  window.photoView=()=>{
    if(!points.length)return;
    const bounds=new maplibregl.LngLatBounds();
    for(const p of points)bounds.extend([p.lon,p.lat]);
    map.fitBounds(bounds,{padding:40,maxZoom:16,duration:0,pitch:0,bearing:0});
  };
}