// 阿布吉停車查詢：TDX 即時剩餘車位 + 使用者位置 -> 最近10個停車場
// 需要 Netlify env: TDX_CLIENT_ID, TDX_CLIENT_SECRET
const CITIES=[["Taipei",25.03,121.56],["NewTaipei",25.01,121.46],["Taoyuan",24.99,121.30],["Taichung",24.14,120.68],["Tainan",22.99,120.21],["Kaohsiung",22.62,120.31],["Keelung",25.13,121.74],["Hsinchu",24.80,120.97],["HsinchuCounty",24.83,121.01],["MiaoliCounty",24.56,120.82],["ChanghuaCounty",24.05,120.54],["NantouCounty",23.96,120.97],["YunlinCounty",23.71,120.43],["Chiayi",23.48,120.45],["ChiayiCounty",23.45,120.25],["PingtungCounty",22.67,120.49],["YilanCounty",24.70,121.74],["HualienCounty",23.99,121.60],["TaitungCounty",22.76,121.14]];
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
export function nearestCity(lat,lng){return CITIES.map(([n,a,b])=>[n,dist(lat,lng,a,b)]).sort((x,y)=>x[1]-y[1])[0][0]}
export async function findParking(lat,lng){
 const city=nearestCity(lat,lng),token=await tdxToken(),H={Authorization:"Bearer "+token};
 // 效能：停車場基本資料（名稱/位置/費率）變動慢，快取1小時；即時空位每次都查不快取。
 const cachedParks=parkCache.get(city);
 const parksPromise=(cachedParks&&Date.now()-cachedParks.at<3600000)?Promise.resolve(cachedParks.data)
  :fetch(`https://tdx.transportdata.tw/api/basic/v1/Parking/OffStreet/CarPark/City/${city}?$format=JSON`,{headers:H,signal:AbortSignal.timeout(8000)}).then(r=>r.json()).then(d=>{if(d?.CarParks?.length)parkCache.set(city,{at:Date.now(),data:d});return d;});
 const [parks,avail]=await Promise.all([
  parksPromise,
  fetch(`https://tdx.transportdata.tw/api/basic/v1/Parking/OffStreet/ParkingAvailability/City/${city}?$format=JSON`,{headers:H,signal:AbortSignal.timeout(8000)}).then(r=>r.json())]);
 const av=new Map((avail.ParkingAvailabilities||[]).map(a=>[a.CarParkID,a]));
 const list=(parks.CarParks||[]).map(p=>{
  const a=av.get(p.CarParkID),pos=p.CarParkPosition||{};
  const spaces=a?.Availabilities?.find(x=>x.SpaceType===1)?.AvailableSpaces??a?.AvailableSpaces;
  return {name:p.CarParkName?.Zh_tw||p.CarParkName,lat:pos.PositionLat,lng:pos.PositionLon,spaces,fee:p.FareDescription||"",d:dist(lat,lng,pos.PositionLat,pos.PositionLon)};
 }).filter(p=>p.lat&&p.spaces>0).sort((a,b)=>a.d-b.d).slice(0,30);
 return orderParking(list);
}
// 從費率說明抽出當日最高價格（避免落入無上限高收費場域）；平假日多個上限取最高金額警示
export function dailyMax(fee){
 const text=(fee||"").trim();
 if(!text)return{max:null,cleaned:text};
 const num=s=>parseInt(s.replace(/[０-９]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0)).replace(/[,，]/g,""),10);
 const patterns=[
  /(?:當日|每日|單日|一日|全日|24\s*小時)[^0-9０-９。；;]{0,12}?(?:最高|上限|封頂)[^0-9０-９。；;]{0,12}?([0-9０-９][0-9０-９,，]*)\s*元?/g,
  /(?:最高收費|收費上限|最高上限|最高|上限)[^0-9０-９。；;]{0,8}?(?:當日|每日|單日|一日|全日|24\s*小時)[^0-9０-９。；;]{0,12}?([0-9０-９][0-9０-９,，]*)\s*元?/g,
  /(?:最高收費|收費上限|最高|上限)[^0-9０-９。；;]{0,10}?([0-9０-９][0-9０-９,，]*)\s*元?\s*(?:\/|每)\s*(?:日|天)/g,
  /(?:當日|每日|單日|一日|全日)[^0-9０-９。；;]{0,8}?(?:不超過|至多|最多)[^0-9０-９。；;]{0,8}?([0-9０-９][0-9０-９,，]*)\s*元?/g];
 let max=null,cleaned=text;
 for(const re of patterns){
  for(const m of text.matchAll(re)){
   const v=num(m[1]);
   if(v>0&&(max===null||v>max))max=v;
   cleaned=cleaned.split(m[0]).join("");
  }
 }
 cleaned=cleaned.replace(/[\s,，;；、]+(?=[,，;；、])/g,"").replace(/^[\s,，;；、\/\-—:：()（）]+|[\s,，;；、\/\-—:：()（）]+$/g,"").trim();
 return{max,cleaned};
}
// 從費率說明抽出每小時/每半小時價格，放大加粗顯示（洗歌很介意價格要大要粗）
function feeParts(fee){
 const text=(fee||"").trim();
 if(!text)return{price:"費用請現場確認",rest:""};
 const re=/(?:每半小時|半小時|每小時|每時|小時)[^0-9０-９]{0,5}[0-9０-９]+\s*元?|[0-9０-９]+\s*元\s*\/\s*(?:半)?小時|[0-9０-９]+\s*元\s*每(?:半)?小時|(?:NT\$|\$)\s*[0-9]+\s*\/\s*(?:半)?(?:小時|hr)/g;
 const hits=[...new Set(text.match(re)||[])].slice(0,2);
 if(!hits.length)return{price:text,rest:""};
 let rest=text;
 for(const h of hits)rest=rest.split(h).join("");
 rest=rest.replace(/^[\s,，;；、\/\-—:：]+|[\s,，;；、\/\-—:：]+$/g,"").trim();
 return{price:hits.join("・"),rest};
}

// 優選前2：便宜+有空位（時價低、當日上限低、剩位多加權），其餘依距離
export function hourlyRate(fee){
 const text=(fee||"").replace(/[０-９]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0));
 let m=text.match(/(?:每半小時|半小時)[^0-9]{0,5}([0-9]+)\s*元?/)||text.match(/([0-9]+)\s*元\s*\/\s*半小時/);
 if(m)return parseInt(m[1],10)*2;
 m=text.match(/(?:每小時|每時|小時)[^0-9]{0,5}([0-9]+)\s*元?/)||text.match(/([0-9]+)\s*元\s*\/\s*小時/)||text.match(/(?:NT\$|\$)\s*([0-9]+)\s*\/\s*(?:小時|hr)/);
 return m?parseInt(m[1],10):null;
}
export function orderParking(list){
 const score=p=>{
  const rate=hourlyRate(p.fee),cap=dailyMax(p.fee).max;
  return (rate===null?80:rate)+(cap===null?40:cap/10)-Math.min(p.spaces||0,100)*0.3+p.d/2000;
 };
 const featured=[...list].sort((a,b)=>score(a)-score(b)).slice(0,2);
 featured.forEach(p=>p.featured=true);
 const rest=list.filter(p=>!featured.includes(p)).sort((a,b)=>a.d-b.d);
 return [...featured,...rest].slice(0,10);
}
export function parkingFlex(list){
 return {type:"flex",altText:"附近停車場即時空位",contents:{type:"carousel",contents:list.map(p=>{const cap=dailyMax(p.fee);const f=feeParts(cap.cleaned);return{type:"bubble",body:{type:"box",layout:"vertical",spacing:"sm",...(p.featured?{backgroundColor:"#FFF8E1"}:{}),contents:[
  ...(p.featured?[{type:"text",text:"⭐ 優選便宜有位",weight:"bold",size:"lg",color:"#F9A825"}]:[]),
  {type:"text",text:p.name,weight:"bold",size:"md",wrap:true},
  {type:"text",text:`🚗 剩 ${p.spaces} 位・${p.d<1000?Math.round(p.d)+"m":(p.d/1000).toFixed(1)+"km"}`,size:"sm",color:"#06C755"},
  {type:"text",text:`💰 ${f.price}`,size:"xl",weight:"bold",color:"#D84315",wrap:true},
  cap.max!==null
   ?{type:"text",text:`⚠️ 當日最高 $${cap.max}`,size:"lg",weight:"bold",color:"#C62828",wrap:true}
   :{type:"text",text:"⚠️ 無當日上限資訊，請留意累計收費",size:"xs",color:"#E65100",wrap:true},
  ...(f.rest?[{type:"text",text:f.rest,size:"xs",color:"#888888",wrap:true}]:[])]},
  footer:{type:"box",layout:"vertical",...(p.featured?{backgroundColor:"#FFF3C4"}:{}),contents:[{type:"button",style:"primary",color:p.featured?"#F9A825":"#06C755",action:{type:"uri",label:"🧭 導航去",uri:`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`}}]}}})}};
}
