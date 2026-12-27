// 阿布吉停車查詢：TDX 即時剩餘車位 + 使用者位置 -> 附近停車場（Phase1+2）
// 需要 Netlify env: TDX_CLIENT_ID, TDX_CLIENT_SECRET
// 有位/滿位/未知完整呈現、優選最多2不硬湊附原因、附近當日最高收費彙總、
// 地址/營業時間/資料更新時間上卡、去重、鄰近縣市補查、失敗由呼叫端明示不偽造。
const CITIES=[["Taipei",25.03,121.56],["NewTaipei",25.01,121.46],["Taoyuan",24.99,121.30],["Taichung",24.14,120.68],["Tainan",22.99,120.21],["Kaohsiung",22.62,120.31],["Keelung",25.13,121.74],["Hsinchu",24.80,120.97],["HsinchuCounty",24.83,121.01],["MiaoliCounty",24.56,120.82],["ChanghuaCounty",24.05,120.54],["NantouCounty",23.96,120.97],["YunlinCounty",23.71,120.43],["Chiayi",23.48,120.45],["ChiayiCounty",23.45,120.25],["PingtungCounty",22.67,120.49],["YilanCounty",24.70,121.74],["HualienCounty",23.99,121.60],["TaitungCounty",22.76,121.14],["PenghuCounty",23.57,119.58],["KinmenCounty",24.43,118.32],["LienchiangCounty",26.15,119.95]];
let tokenCache={token:null,exp:0};
const parkCache=new Map();
export async function tdxToken(){
 if(tokenCache.token&&Date.now()<tokenCache.exp)return tokenCache.token;
 const clientId=(process.env.TDX_CLIENT_ID||"").trim();
 const clientSecret=(process.env.TDX_CLIENT_SECRET||"").trim();
 if(!clientId)throw new Error("missing TDX_CLIENT_ID");
 if(!clientSecret)throw new Error("missing TDX_CLIENT_SECRET");
 const r=await fetch("https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"client_credentials",client_id:clientId,client_secret:clientSecret}),signal:AbortSignal.timeout(8000)});
 if(!r.ok){let detail="";try{const e=await r.json();detail=[e.error,e.error_description].filter(Boolean).join(": ")}catch{}throw new Error("TDX auth "+r.status+(detail?" "+detail:""))}
 const j=await r.json();tokenCache={token:j.access_token,exp:Date.now()+(j.expires_in-60)*1000};return j.access_token;
}
export const dist=(a,b,c,d)=>{const R=6371000,t=x=>x*Math.PI/180;const h=Math.sin(t(c-a)/2)**2+Math.cos(t(a))*Math.cos(t(c))*Math.sin(t(d-b)/2)**2;return 2*R*Math.asin(Math.sqrt(h))};
export function validTaiwanGps(lat,lng){return isFinite(lat)&&isFinite(lng)&&lat>=21.5&&lat<=26.5&&lng>=118&&lng<=122.5}
export function citiesByDistance(lat,lng){return CITIES.map(([n,a,b])=>[n,dist(lat,lng,a,b)]).sort((x,y)=>x[1]-y[1])}
export function nearestCity(lat,lng){return citiesByDistance(lat,lng)[0][0]}
async function tdxJson(url,H){
 const r=await fetch(url,{headers:H,signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw new Error("TDX HTTP "+r.status);
 return r.json();
}
async function fetchCity(city,H){
 const cached=parkCache.get(city);
 const parksPromise=(cached&&Date.now()-cached.at<3600000)?Promise.resolve(cached.data)
  :tdxJson(`https://tdx.transportdata.tw/api/basic/v1/Parking/OffStreet/CarPark/City/${city}?$format=JSON`,H)
   .then(d=>{if(d?.CarParks?.length)parkCache.set(city,{at:Date.now(),data:d});return d;});
 const [parks,avail]=await Promise.all([parksPromise,
  tdxJson(`https://tdx.transportdata.tw/api/basic/v1/Parking/OffStreet/ParkingAvailability/City/${city}?$format=JSON`,H)]);
 return {parks,avail};
}
const zh=v=>typeof v==="string"?v:(v?.Zh_tw||v?.En||"");
export function buildParkingPool(parksData,availData,lat,lng){
 const av=new Map((availData?.ParkingAvailabilities||[]).map(a=>[a.CarParkID,a]));
 const seen=new Set(),list=[];
 for(const p of parksData?.CarParks||[]){
  const pos=p.CarParkPosition||{},la=Number(pos.PositionLat),lo=Number(pos.PositionLon);
  if(!isFinite(la)||!isFinite(lo)||!la||!lo)continue;
  const name=zh(p.CarParkName)||"停車場";
  const key=p.CarParkID?`id:${p.CarParkID}`:`${name}@${la.toFixed(5)},${lo.toFixed(5)}`;
  if(seen.has(key))continue;seen.add(key);
  const a=av.get(p.CarParkID);
  let spaces=a?.Availabilities?.find(x=>x.SpaceType===1)?.AvailableSpaces??a?.AvailableSpaces;
  spaces=(spaces===null||spaces===undefined||spaces===""||Number(spaces)<0)?null:Number(spaces);
  if(!isFinite(spaces))spaces=null;
  list.push({id:p.CarParkID||key,name,lat:la,lng:lo,spaces,
   status:spaces===null?"unknown":spaces>0?"available":"full",
   fee:p.FareDescription||"",address:zh(p.CarParkAddress)||"",
   serviceTime:zh(p.ServiceTime)||"",
   totalSpaces:Number(a?.TotalSpaces??p.TotalSpaces)||null,
   updatedAt:a?.DataCollectTime||a?.UpdateTime||availData?.UpdateTime||null,
   d:dist(lat,lng,la,lo)});
 }
 return list;
}
export async function findParking(lat,lng){
 if(!validTaiwanGps(lat,lng))throw new Error("invalid GPS");
 const deadline=Date.now()+20000; // 總預算 20 秒，鄰近縣市補查只在預算內做
 const token=await tdxToken(),H={Authorization:"Bearer "+token};
 const cities=citiesByDistance(lat,lng);
 const first=await fetchCity(cities[0][0],H);
 let pool=buildParkingPool(first.parks,first.avail,lat,lng);
 const usedCities=[cities[0][0]];
 if(pool.filter(p=>p.d<=5000).length<10&&cities[1]&&Date.now()<deadline-3000){
  try{
   const second=await fetchCity(cities[1][0],H);
   const keys=new Set(pool.map(p=>p.id));
   for(const p of buildParkingPool(second.parks,second.avail,lat,lng))
    if(!keys.has(p.id)){pool.push(p);keys.add(p.id);}
   usedCities.push(cities[1][0]);
  }catch(e){console.error("parking neighbor city failed",cities[1][0],e.message);}
 }
 const list=orderParking(pool);
 list.meta={...(list.meta||{}),cities:usedCities};
 return list;
}
export function dailyMax(fee){
 const raw=(fee||"").trim();
 if(!raw)return{max:null,cleaned:raw};
 // 月租/年租/季租語境的金額不是當日上限：先剔除含該語境的子句再解析，cleaned 保留原文
 const text=raw.split(/[;；。\n]/).filter(seg=>!/(月租|月費|年租|季租|半年租|包月)/.test(seg)).join("；");
 const num=s=>parseInt(s.replace(/[０-９]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0)).replace(/[,，]/g,""),10);
 const patterns=[
  /(?:當日|每日|單日|一日|全日|24\s*小時)[^0-9０-９。；;]{0,12}?(?:最高|上限|封頂)[^0-9０-９。；;]{0,12}?([0-9０-９][0-9０-９,，]*)\s*元?/g,
  /(?:最高收費|收費上限|最高上限|最高|上限)[^0-9０-９。；;]{0,8}?(?:當日|每日|單日|一日|全日|24\s*小時)[^0-9０-９。；;]{0,12}?([0-9０-９][0-9０-９,，]*)\s*元?/g,
  /(?:最高收費|收費上限|最高|上限)[^0-9０-９。；;]{0,10}?([0-9０-９][0-9０-９,，]*)\s*元?\s*(?:\/|每)\s*(?:日|天)/g,
  /(?:當日|每日|單日|一日|全日)[^0-9０-９。；;]{0,8}?(?:不超過|至多|最多)[^0-9０-９。；;]{0,8}?([0-9０-９][0-9０-９,，]*)\s*元?/g,
  /(?:平日|假日|平假日)?\s*(?:最高上限|收費上限|最高收費|最高|上限)\s*[:：]?\s*([0-9０-９][0-9０-９,，]*)\s*元(?!\s*\/\s*(?:半)?小時)/g];
 let max=null,cleaned=raw;
 for(const re of patterns)for(const m of text.matchAll(re)){
  const v=num(m[1]);if(v>0&&(max===null||v>max))max=v;
  cleaned=cleaned.split(m[0]).join("");
 }
 if(max!==null)for(const m of text.matchAll(/(?:平日|假日)[^0-9０-９。；;]{0,6}?([0-9０-９][0-9０-９,，]*)\s*元/g)){
  const v=num(m[1]);if(v>max)max=v;
 }
 cleaned=cleaned.replace(/[\s,，;；、]+(?=[,，;；、])/g,"").replace(/^[\s,，;；、\/\-—:：()（）]+|[\s,，;；、\/\-—:：()（）]+$/g,"").trim();
 return{max,cleaned};
}
function feeParts(fee){
 const text=(fee||"").trim();
 if(!text)return{price:"費率未提供",rest:""};
 const re=/(?:每半小時|半小時|每小時|每時|小時)[^0-9０-９]{0,5}[0-9０-９]+\s*元?|[0-9０-９]+\s*元\s*\/\s*(?:半)?小時|[0-9０-９]+\s*元\s*每(?:半)?小時|(?:NT\$|\$)\s*[0-9]+\s*\/\s*(?:半)?(?:小時|hr)/g;
 const hits=[...new Set(text.match(re)||[])].slice(0,2);
 if(!hits.length)return{price:text.length>28?text.slice(0,28)+"…":text,rest:""};
 let rest=text;for(const h of hits)rest=rest.split(h).join("");
 rest=rest.replace(/^[\s,，;；、\/\-—:：]+|[\s,，;；、\/\-—:：]+$/g,"").trim();
 return{price:hits.join("・"),rest};
}
export function hourlyRate(fee){
 const text=(fee||"").replace(/[０-９]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0));
 let m=text.match(/(?:每半小時|半小時)[^0-9]{0,5}([0-9]+)\s*元?/)||text.match(/([0-9]+)\s*元\s*\/\s*半小時/);
 if(m)return parseInt(m[1],10)*2;
 m=text.match(/(?:每小時|每時|小時)[^0-9]{0,5}([0-9]+)\s*元?/)||text.match(/([0-9]+)\s*元\s*\/\s*小時/)||text.match(/(?:NT\$|\$)\s*([0-9]+)\s*\/\s*(?:小時|hr)/);
 return m?parseInt(m[1],10):null;
}
const fmtDist=d=>d<1000?Math.round(d)+"m":(d/1000).toFixed(1)+"km";
function ageMin(u){if(!u)return null;const t=Date.parse(u);return isFinite(t)?Math.max(0,Math.round((Date.now()-t)/60000)):null}
function fmtTime(u){if(!u)return "";const t=new Date(u);return isNaN(t)?"":t.toLocaleTimeString("zh-TW",{timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit",hour12:false})}
export function orderParking(list){
 const pool=[...(list||[])];
 pool.forEach(p=>{delete p.featured;delete p.featuredReason;});
 const byStatus=s=>pool.filter(p=>p.status===s).sort((a,b)=>a.d-b.d);
 const candMap=new Map();
 [...byStatus("available").slice(0,20),...byStatus("unknown").slice(0,10),...byStatus("full").slice(0,10)]
  .forEach(p=>candMap.set(p.id||p.name+p.lat,p));
 const cand=[...candMap.values()];
 const eligible=cand.filter(p=>{
  if(p.status!=="available"||p.d>2000)return false;
  const rate=hourlyRate(p.fee);if(rate!==null&&rate>180)return false;
  const age=ageMin(p.updatedAt);if(age!==null&&age>120)return false;
  if(/停止營業|暫停營業|已歇業/.test(p.serviceTime||""))return false;
  return true;
 });
 const score=p=>{
  const rate=hourlyRate(p.fee),cap=dailyMax(p.fee).max,age=ageMin(p.updatedAt);
  return p.d/1000*30+(rate===null?25:Math.min(rate,120)*0.35)+(cap===null?12:Math.min(cap,600)/40)
   -Math.min(p.spaces||0,50)*0.15+(age===null?5:Math.min(age,120)*0.05);
 };
 const featured=eligible.sort((a,b)=>score(a)-score(b)).slice(0,2);
 for(const p of featured){
  p.featured=true;
  const rate=hourlyRate(p.fee),cap=dailyMax(p.fee).max;
  const bits=[`直線距離 ${fmtDist(p.d)}`,`剩 ${p.spaces} 位`];
  if(rate!==null)bits.push(`約 $${rate}/小時`);
  if(cap!==null)bits.push(`當日最高 $${cap}`);
  const ft=fmtTime(p.updatedAt);if(ft)bits.push(`資料 ${ft} 更新`);
  p.featuredReason=bits.join("・");
 }
 const rank={available:0,unknown:1,full:2};
 const rest=cand.filter(p=>!featured.includes(p)).sort((a,b)=>(rank[a.status]-rank[b.status])||a.d-b.d);
 const shown=[...featured,...rest].slice(0,10);
 let maxDaily=null;
 for(const p of shown){const cap=dailyMax(p.fee).max; // 只彙總實際顯示清單，不拿未顯示的嚇人
  if(cap!==null&&(!maxDaily||cap>maxDaily.amount))maxDaily={amount:cap,name:p.name};}
 shown.meta={maxDaily,featuredCount:featured.length,
  maxDistanceM:shown.length?Math.round(Math.max(...shown.map(p=>p.d))):0,
  expandedRange:shown.some(p=>p.d>5000),
  availableCount:shown.filter(p=>p.status==="available").length,
  unknownCount:shown.filter(p=>p.status==="unknown").length,
  fullCount:shown.filter(p=>p.status==="full").length};
 return shown;
}
export function parkingFlex(list){
 return {type:"flex",altText:"附近停車場即時空位",contents:{type:"carousel",contents:list.map(p=>{
  const cap=dailyMax(p.fee),f=feeParts(cap.cleaned);
  const statusText=p.status==="available"?`🚗 剩 ${p.spaces} 位`:p.status==="full"?"🚫 已滿（即時）":"❓ 即時車位未知";
  const statusColor=p.status==="available"?"#06C755":p.status==="full"?"#C62828":"#757575";
  const age=ageMin(p.updatedAt),ft=fmtTime(p.updatedAt);
  return{type:"bubble",body:{type:"box",layout:"vertical",spacing:"sm",...(p.featured?{backgroundColor:"#FFF8E1"}:{}),contents:[
  ...(p.featured?[{type:"text",text:"⭐ 優選推薦",weight:"bold",size:"lg",color:"#F9A825"},
    {type:"text",text:p.featuredReason||"",size:"xs",color:"#8D6E00",wrap:true}]:[]),
  {type:"text",text:p.name,weight:"bold",size:"md",wrap:true},
  {type:"box",layout:"horizontal",spacing:"md",contents:[
    {type:"text",text:statusText,size:"xl",weight:"bold",color:statusColor,flex:3,wrap:true},
    {type:"text",text:`📍 ${fmtDist(p.d)}`,size:"xl",weight:"bold",color:"#D84315",flex:2,align:"end"}]},
  {type:"text",text:p.d>5000?"直線距離（已擴大搜尋範圍）":"直線距離",size:"xs",color:p.d>5000?"#E65100":"#999999",align:"end"},
  {type:"text",text:`💰 ${f.price}`,size:"xl",weight:"bold",color:"#D84315",wrap:true},
  cap.max!==null?{type:"text",text:`⚠️ 當日最高 $${cap.max}`,size:"lg",weight:"bold",color:"#C62828",wrap:true}
   :(p.fee?{type:"text",text:"⚠️ 無當日上限資訊，請留意累計收費",size:"xs",color:"#E65100",wrap:true}
          :{type:"text",text:"費率未提供，請現場確認",size:"xs",color:"#E65100",wrap:true}),
  ...(p.address?[{type:"text",text:`🏠 ${p.address}`,size:"xs",color:"#666666",wrap:true}]:[]),
  ...(p.serviceTime?[{type:"text",text:`🕐 ${String(p.serviceTime).slice(0,60)}`,size:"xs",color:"#2E7D32",wrap:true}]:[]),
  {type:"text",text:ft?`資料更新 ${ft}${age!==null&&age>30?`（${age} 分鐘前，請留意）`:""}`:"資料更新時間未提供",size:"xs",color:age!==null&&age>30?"#E65100":"#999999",wrap:true},
  ...(f.rest?[{type:"text",text:f.rest,size:"xs",color:"#888888",wrap:true}]:[])]},
  footer:{type:"box",layout:"vertical",...(p.featured?{backgroundColor:"#FFF3C4"}:{}),contents:[{type:"button",style:"primary",color:p.featured?"#F9A825":"#06C755",action:{type:"uri",label:"🧭 導航去",uri:`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`}}]}}})}};
}
