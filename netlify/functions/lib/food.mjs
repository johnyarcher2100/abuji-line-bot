// 阿布吉找美食：OpenStreetMap Overpass (免金鑰) + 使用者位置 -> 最近10個美食點
import { dist } from "./parking.mjs";
const ENDPOINTS=["https://overpass-api.de/api/interpreter","https://overpass.kumi.systems/api/interpreter","https://overpass.nchc.org.tw/api/interpreter"];
export async function findFood(lat,lng){
 const q=`[out:json][timeout:25];(node["amenity"~"restaurant|cafe|fast_food"](around:3000,${lat},${lng});way["amenity"~"restaurant|cafe|fast_food"](around:3000,${lat},${lng}););out center 60;`;
 let lastErr;
 for(const ep of ENDPOINTS){
  try{
   const r=await fetch(ep,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded","User-Agent":"abuji-line-bot/1.0 (LINE bot food finder)"},body:"data="+encodeURIComponent(q)});
   if(!r.ok)throw new Error(`Overpass ${r.status}`);
   const data=await r.json();
   const list=(data.elements||[]).map(e=>{const t=e.tags||{},la=e.lat??e.center?.lat,lo=e.lon??e.center?.lon;return{
    name:t.name||t["name:zh"]||"",lat:la,lng:lo,
    address:[t["addr:city"],t["addr:district"],t["addr:street"],t["addr:housenumber"]].filter(Boolean).join(""),
    phone:t.phone||t["contact:phone"]||"",open:t.opening_hours||"",cls:t.cuisine||"",
    d:(la&&lo)?dist(lat,lng,la,lo):Infinity}})
    .filter(p=>p.name&&p.lat&&p.lng).sort((a,b)=>a.d-b.d).slice(0,10);
   if(list.length)return list;
   lastErr=new Error("Overpass no results");
  }catch(e){lastErr=e}
 }
 throw lastErr||new Error("Overpass failed");
}
export function foodFlex(list){
 return {type:"flex",altText:"附近美食推薦",contents:{type:"carousel",contents:list.map(p=>({type:"bubble",body:{type:"box",layout:"vertical",spacing:"sm",contents:[
  {type:"text",text:`🍜 ${p.name}`,weight:"bold",size:"lg",wrap:true},
  {type:"text",text:`📍 ${p.d<1000?Math.round(p.d)+"m":(p.d/1000).toFixed(1)+"km"}${p.cls?"・"+p.cls:""}`,size:"sm",color:"#D84315",weight:"bold"},
  ...(p.address?[{type:"text",text:p.address,size:"xs",color:"#666666",wrap:true}]:[]),
  ...(p.open?[{type:"text",text:`🕐 ${String(p.open).slice(0,80)}`,size:"xs",color:"#888888",wrap:true}]:[]),
  ...(p.phone?[{type:"text",text:`📞 ${p.phone}`,size:"xs",color:"#888888"}]:[])]},
  footer:{type:"box",layout:"vertical",contents:[{type:"button",style:"primary",color:"#D84315",action:{type:"uri",label:"🧭 導航去",uri:`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`}}]}}))}};
}
