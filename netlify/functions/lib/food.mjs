// 阿布吉找美食：OpenStreetMap Nominatim (免金鑰) + 品質過濾 -> 附近10個美食點
import { dist } from "./parking.mjs";
export function osmTileUrl(lat,lng){
 const z=16,n=2**z,latRad=lat*Math.PI/180;
 const x=Math.floor((lng+180)/360*n);
 const y=Math.floor((1-Math.log(Math.tan(latRad)+1/Math.cos(latRad))/Math.PI)/2*n);
 return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
}
function wikimediaUrl(v){
 if(!v)return "";
 const s=String(v).trim();
 if(/^https?:\/\//i.test(s))return s.replace(/^http:\/\//i,"https://");
 const name=s.replace(/^File:/i,"").trim();
 return name?`https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name.replace(/ /g,"_"))}?width=600`:"";
}
export function heroImage(e,lat,lng){
 const tags=(e&&e.extratags)||{};
 return (tags.image&&wikimediaUrl(tags.image))||(tags.wikimedia_commons&&wikimediaUrl(tags.wikimedia_commons))||osmTileUrl(lat,lng);
}
// Nominatim 公開服務上限：整個 app 每秒最多 1 次（所有用戶合計），
// 用共用佇列序列化 food+scenic 的查詢，避免平行爆量被封鎖。
let nominatimChain=Promise.resolve(),lastNominatimStart=0;
// 效能：同區域重複查詢（美食/景點/電影院）10 分鐘快取，viewbox 取小數3位約100m粒度；
// 命中快取不進序列化佇列，避開每秒1次等待。失敗/空結果不快取。
const nominatimCache=new Map();
export function nominatimSearch(query,viewbox,limit){
 const cacheKey=query+"|"+String(viewbox).split(",").map(v=>Number(v).toFixed(3)).join(",")+"|"+limit;
 const hit=nominatimCache.get(cacheKey);
 if(hit&&Date.now()-hit.at<600000)return Promise.resolve(hit.data);
 const run=async()=>{
  const wait=Math.max(0,lastNominatimStart+1100-Date.now());
  if(wait)await new Promise(r=>setTimeout(r,wait));
  lastNominatimStart=Date.now();
  const url=`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=${limit}&extratags=1&viewbox=${viewbox}&bounded=1`;
  const r=await fetch(url,{headers:{"User-Agent":"abuji-line-bot"},signal:AbortSignal.timeout(8000)});
  const data=r.ok?await r.json():[];
  if(data.length){nominatimCache.set(cacheKey,{at:Date.now(),data});if(nominatimCache.size>200)nominatimCache.delete(nominatimCache.keys().next().value);}
  return data;
 };
 const p=nominatimChain.then(run,run);
 nominatimChain=p.catch(()=>{});
 return p;
}
// 排除：便利商店、速食/連鎖低品質感、無店名/太短/通用名
const BLOCK=/7-?ELEVEN|統一超商|全家|FamilyMart|萊爾富|OK超商|麥當勞|McDonald|肯德基|KFC|摩斯|MOS Burger|漢堡王|Burger King|必勝客|Pizza Hut|達美樂|Domino|subway|星巴克|Starbucks|路易莎|Louisa|85度C|清心|五十嵐|CoCo|迷客夏|大苑子|50嵐|喫茶小舖|春水堂|八方雲集|四海遊龍|四海游龍|築間|老四川|禮坊|三媽|爭鮮|藏壽司|壽司郎|弘爺|拉亞|Q ?Burger|麥味登|早安有喜|すき家|Sukiya|王品|五花馬|早安美芝城|呷尚寶|胖老爹|拿坡里|美而美|瑞麟美|Mr\.? ?Wish|CAFE!N|松屋|吉野家|彌生軒|里歐歐式早餐|繼光香香雞|大塊牛排|艋舺雞排|薩莉亞|西堤牛排|丸亀|德克士|Mister Donut|頂呱呱|21風味館|停業/i;
const GENERIC=/^(餐廳|小吃|小吃店|飲食店|美食|咖啡|咖啡店|早餐|早餐店|麵店|飯店|restaurant|cafe|food|vietnamese food)$/i;
export async function findFood(lat,lng){
 const seen=new Map();
 // 寧缺勿濫：至少2項名氣/完整度訊號，或 importance 高；不足10才擴大範圍補
 // 先查近距離（約1.5km）避免大範圍50筆截斷漏掉身邊小吃，不足才擴大
 for(const [dx,dy,queries] of [[0.015,0.012,["restaurant","fast_food"]],[0.04,0.032,["restaurant"]],[0.09,0.07,["restaurant"]]]){
  const viewbox=`${lng-dx},${lat+dy},${lng+dx},${lat-dy}`;
  try{
   for(const query of queries) for(const e of await nominatimSearch(query,viewbox,50)){
    const la=parseFloat(e.lat),lo=parseFloat(e.lon);
    const name=(e.name||String(e.display_name||"").split(",")[0]).trim();
    if(!name||name.length<2||GENERIC.test(name)||BLOCK.test(name)||/^\d+$/.test(name)||/(路|街|道|巷|弄|段)$/.test(name))continue;
    if(!["amenity","tourism","shop"].includes(e.class))continue;
    if(!["restaurant","cafe","fast_food","food_court","bar","pub"].includes(e.type))continue;
    const key=`${e.osm_type||""}${e.osm_id||name}`;
    if(seen.has(key))continue;
    const tags=e.extratags||{};
    const signals=[tags.wikidata||tags.wikipedia||tags["brand:wikidata"],tags.website||tags["contact:website"],tags.image||tags.wikimedia_commons,tags.opening_hours,tags.cuisine,tags.phone||tags["contact:phone"],tags.facebook||tags["contact:facebook"]].filter(Boolean).length;
    const d0=dist(lat,lng,la,lo);
    // 近距離在地店家放寬：夜市小吃常無網站/電話/營業時間標籤，不能只看資料完整度
    if(signals<2&&(Number(e.importance)||0)<0.01&&!(d0<1500&&signals>=1)&&!(d0<900&&e.type!=="cafe"))continue;
    // 品質分：資料越完整越像認真經營的店
    let quality=0;
    if(tags.cuisine)quality+=2;
    if(tags.opening_hours)quality+=2;
    if(tags.website||tags["contact:website"])quality+=2;
    if(tags.phone||tags["contact:phone"])quality+=1;
    if(tags.image||tags.wikimedia_commons||tags.wikidata)quality+=2;
    if(e.type==="restaurant")quality+=1;
    if(e.type==="fast_food")quality-=2;
    if(e.type==="cafe")quality-=1;
    const d=dist(lat,lng,la,lo);
    const importance=Number(e.importance)||0;
    // 有效距離：品質每分抵 250m，importance 加權
    const score=d-quality*250-importance*200000;
    const address=String(e.display_name||"").split(",").slice(1).map(s=>s.trim()).filter(Boolean).join("");
    seen.set(key,{name,lat:la,lng:lo,address,phone:tags.phone||tags["contact:phone"]||"",
     open:tags.opening_hours||"",img:heroImage(e,la,lo),cls:tags.cuisine||(e.type!=="restaurant"?e.type:""),d,quality,score,importance});
   }
  }catch{}
  if(new Set([...seen.values()].map(p=>p.name.replace(/\s/g,""))).size>=10)break;
 }
 const byName=new Map();
 for(const p of seen.values()){const k=p.name.replace(/\s/g,"");const ex=byName.get(k);if(!ex||p.quality>ex.quality||(p.quality===ex.quality&&p.d<ex.d))byName.set(k,p);}
 const all=[...byName.values()];
 // 前2名優選：不以距離，依品質分+importance 選在地口碑
 const featPool=all.filter(p=>p.d<2000);
 const featured=[...(featPool.length>=2?featPool:all)].sort((a,b)=>((b.quality+Math.min(b.importance,0.1)*20-b.d/350)-(a.quality+Math.min(a.importance,0.1)*20-a.d/350))).slice(0,2)
  .map(p=>({...p,featured:true,stars:p.quality>=8?5:p.quality>=6?4.5:p.quality>=4?4:p.quality>=2?3.5:3}));
 const rest=all.filter(p=>!featured.some(x=>x.name===p.name&&x.lat===p.lat)).sort((a,b)=>a.score-b.score).slice(0,8).sort((a,b)=>a.d-b.d);
 const list=[...featured,...rest];
 if(!list.length)throw new Error("Nominatim no results");
 return list;
}
export function foodFlex(list){
 return {type:"flex",altText:"附近美食推薦",contents:{type:"carousel",contents:list.map(p=>({type:"bubble",...(p.featured?{styles:{body:{backgroundColor:"#FFF8E1"},footer:{backgroundColor:"#FFF3C4"}}}:{}),hero:{type:"image",url:p.img||osmTileUrl(p.lat,p.lng),size:"full",aspectRatio:"20:13",aspectMode:"cover"},body:{type:"box",layout:"vertical",spacing:"sm",contents:[
  ...(p.featured?[{type:"text",text:`⭐ 在地推薦 ${"★".repeat(Math.floor(p.stars))}${p.stars%1?"☆":""} ${p.stars}（口碑評分，非Google評分）`,weight:"bold",size:"sm",color:"#F57F17",wrap:true}]:[]),
  {type:"text",text:`🍜 ${p.name}`,weight:"bold",size:"lg",wrap:true},
  {type:"text",text:`📍 ${p.d<1000?Math.round(p.d)+"m":(p.d/1000).toFixed(1)+"km"}${p.cls?"・"+p.cls:""}`,size:"sm",color:"#D84315",weight:"bold"},
  ...(p.address?[{type:"text",text:p.address,size:"xs",color:"#666666",wrap:true}]:[]),
  ...(p.open?[{type:"text",text:`🕐 ${String(p.open).slice(0,80)}`,size:"xs",color:"#888888",wrap:true}]:[]),
  ...(p.phone?[{type:"text",text:`📞 ${p.phone}`,size:"xs",color:"#888888"}]:[])]},
  footer:{type:"box",layout:"vertical",contents:[{type:"button",style:"primary",color:p.featured?"#F9A825":"#D84315",action:{type:"uri",label:"🧭 導航去",uri:`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`}}]}}))}};
}
