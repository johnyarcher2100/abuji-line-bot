// 阿布吉找美食：TDX 觀光餐飲 + 使用者位置 -> 最近10個美食點
import { tdxToken, nearestCity, dist } from "./parking.mjs";
export async function findFood(lat,lng){
 const city=nearestCity(lat,lng),token=await tdxToken();
 const url=`https://tdx.transportdata.tw/api/basic/v2/Tourism/Restaurant/City/${city}?$spatialFilter=nearby(${lat},${lng},5000)&$format=JSON`;
 const r=await fetch(url,{headers:{Authorization:"Bearer "+token}});
 if(!r.ok)throw new Error(`TDX Restaurant/${city} ${r.status}`);
 const data=await r.json();
 const list=Array.isArray(data)?data:(data.Restaurants||[]);
 return list.map(p=>{const pos=p.Position||{};return{
  name:p.RestaurantName||"美食點",lat:pos.PositionLat,lng:pos.PositionLon,
  address:p.Address||"",phone:p.Phone||"",open:p.OpenTime||"",cls:p.Class||"",
  d:dist(lat,lng,pos.PositionLat,pos.PositionLon)}})
  .filter(p=>p.lat&&p.lng).sort((a,b)=>a.d-b.d).slice(0,10);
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
