// 阿布吉找美食：OpenStreetMap Nominatim (免金鑰) + 使用者位置 -> 最近10個美食點
import { dist } from "./parking.mjs";
export async function findFood(lat,lng){
 const viewbox=`${lng-0.04},${lat+0.03},${lng+0.04},${lat-0.03}`;
 const url=`https://nominatim.openstreetmap.org/search?q=restaurant&format=json&limit=30&viewbox=${viewbox}&bounded=1`;
 const r=await fetch(url,{headers:{"User-Agent":"abuji-line-bot"}});
 if(!r.ok)throw new Error(`Nominatim ${r.status}`);
 const data=await r.json();
 const list=(Array.isArray(data)?data:[]).map(e=>{
  const la=parseFloat(e.lat),lo=parseFloat(e.lon);
  const name=e.name||String(e.display_name||"").split(",")[0].trim();
  // display_name 去掉店名後當地址
  const address=String(e.display_name||"").split(",").slice(1).map(s=>s.trim()).filter(Boolean).join("");
  return{name,lat:la,lng:lo,address,phone:"",open:"",cls:e.type&&e.type!=="restaurant"?e.type:"",
   d:(isFinite(la)&&isFinite(lo))?dist(lat,lng,la,lo):Infinity}})
  .filter(p=>p.name&&isFinite(p.lat)&&isFinite(p.lng)).sort((a,b)=>a.d-b.d).slice(0,10);
 if(!list.length)throw new Error("Nominatim no results");
 return list;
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
