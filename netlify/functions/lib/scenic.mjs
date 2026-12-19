// 阿布吉找景點：OpenStreetMap Nominatim + 品質過濾 -> 附近10個景點
import { dist } from "./parking.mjs";
import { heroImage, osmTileUrl } from "./food.mjs";
const QUERIES=["museum","tourist attraction","viewpoint","temple","zoo","aquarium","theme park","historic"];
// 只留有份量的景點類型，排除小公園/里民活動中心/無名地點
const ALLOW=new Set(["museum","attraction","viewpoint","place_of_worship","zoo","aquarium","theme_park",
 "castle","fort","monument","memorial","ruins","archaeological_site","heritage","gallery","artwork"]);
const BLOCK=/里民|活動中心|社區中心|鄰里公園|兒童公園|小公園|籃球場|停車場|公車站|派出所|消防|學校|國小|國中|高中|大學(?!.*博物)/;
export async function findScenic(lat,lng){
 const viewbox=`${lng-0.08},${lat+0.06},${lng+0.08},${lat-0.06}`;
 const seen=new Map();
 await Promise.all(QUERIES.map(async q=>{
  const url=`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=30&extratags=1&viewbox=${viewbox}&bounded=1`;
  try{
   const r=await fetch(url,{headers:{"User-Agent":"abuji-line-bot"}});
   if(!r.ok)return;
   for(const e of await r.json()){
    const la=parseFloat(e.lat),lo=parseFloat(e.lon);
    const name=(e.name||String(e.display_name||"").split(",")[0]).trim();
    if(!name||name.length<3||/(路|街|道|巷|弄|段)$/.test(name)||BLOCK.test(name)||!isFinite(la)||!isFinite(lo))continue;
    if(!ALLOW.has(e.type)&&e.class!=="historic")continue;
    const key=`${e.osm_type||""}${e.osm_id||name}`;
    if(seen.has(key))continue;
    const tags=e.extratags||{};
    let quality=0;
    if(tags.wikidata||tags.wikipedia)quality+=3;
    if(tags.image||tags.wikimedia_commons)quality+=2;
    if(tags.website||tags["contact:website"])quality+=1;
    if(tags.opening_hours)quality+=1;
    if(["museum","zoo","aquarium","theme_park","attraction"].includes(e.type))quality+=2;
    const d=dist(lat,lng,la,lo);
    const importance=Number(e.importance)||0;
    const score=d-quality*400-importance*300000;
    const address=String(e.display_name||"").split(",").slice(1).map(s=>s.trim()).filter(Boolean).join("");
    seen.set(key,{name,lat:la,lng:lo,address,img:heroImage(e,la,lo),cls:e.type||"",d,quality,score});
   }
  }catch{}
 }));
 const list=[...seen.values()].filter(p=>p.quality>=2).sort((a,b)=>a.score-b.score).slice(0,10)
  .sort((a,b)=>a.d-b.d);
 if(!list.length)throw new Error("Nominatim scenic no results");
 return list;
}
export function scenicFlex(list){
 return {type:"flex",altText:"附近景點推薦",contents:{type:"carousel",contents:list.map(p=>({
  type:"bubble",
  hero:{type:"image",url:p.img||osmTileUrl(p.lat,p.lng),size:"full",aspectRatio:"20:13",aspectMode:"cover"},
  body:{type:"box",layout:"vertical",spacing:"sm",contents:[
   {type:"text",text:`🏞️ ${p.name}`,weight:"bold",size:"lg",wrap:true},
   {type:"text",text:`📍 ${p.d<1000?Math.round(p.d)+"m":(p.d/1000).toFixed(1)+"km"}${p.cls?"・"+p.cls:""}`,size:"sm",color:"#2E7D32",weight:"bold"},
   ...(p.address?[{type:"text",text:p.address,size:"xs",color:"#666666",wrap:true}]:[]),
  ]},
  footer:{type:"box",layout:"vertical",contents:[
   {type:"button",style:"primary",color:"#2E7D32",action:{type:"uri",label:"🧭 導航去",uri:`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`}},
  ]},
 }))}};
}
