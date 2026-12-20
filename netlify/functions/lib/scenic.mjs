// 阿布吉找景點：OpenStreetMap Nominatim + 品質過濾 -> 附近10個景點
import { dist } from "./parking.mjs";
import { heroImage, osmTileUrl, nominatimSearch } from "./food.mjs";
// 只留有份量的景點類型，排除小公園/里民活動中心/無名地點
const ALLOW=new Set(["museum","attraction","viewpoint","place_of_worship","zoo","aquarium","theme_park",
 "castle","fort","monument","memorial","ruins","archaeological_site","heritage","gallery","artwork","marketplace","commercial","retail","nature_reserve","pedestrian","arts_centre"]);
const BLOCK=/^[A-Z]\d[:：]|里民|活動中心|社區中心|鄰里公園|兒童公園|小公園|籃球場|停車場|公車站|派出所|消防|學校|國小|國中|高中|大學(?!.*博物)/;
export async function findScenic(lat,lng){
 const seen=new Map();
 // 寧缺勿濫：至少2項名氣/完整度訊號，或 importance 高；不足10才擴大範圍補
 for(const scale of [1,1.4,2]){
 for(const [q,qs] of (scale===1?[["夜市",0.25],["商圈",0.25],["老街",0.25],["特區",0.25],["nature_reserve",0.4],["marketplace",0.4],["museum",1],["attraction",1]]:[["museum",scale],["attraction",scale]])){
 const viewbox=`${lng-0.08*qs},${lat+0.06*qs},${lng+0.08*qs},${lat-0.06*qs}`;
  try{
   for(const e of await nominatimSearch(q,viewbox,30)){
    const la=parseFloat(e.lat),lo=parseFloat(e.lon);
    const name=(e.name||String(e.display_name||"").split(",")[0]).trim();
    if(!name||name.length<3||BLOCK.test(name)||!isFinite(la)||!isFinite(lo))continue;
    if(/(路|街|道|巷|弄|段)$/.test(name)&&!["attraction","marketplace","commercial","retail","pedestrian"].includes(e.type))continue;
    if(e.type==="commercial"&&!/商圈/.test(name))continue;
    if(e.type==="retail"&&!/(夜市|商圈|老街)$/.test(name))continue; // 安平老街(landuse/retail)要留，擋「老街店」這類店名
    if(e.type==="pedestrian"&&!/(夜市|商圈|老街)廣場?$/.test(name))continue; // 淡水老街廣場這類地標本體，擋一般步行街/鹿港老街分段重複卡
    if(e.type==="nature_reserve"&&!/(保護區|濕地|國家公園|風景區)/.test(name))continue; // 高美野生動物保護區，擋永續利用區等分區名
    if(/街$/.test(name)&&!/(夜市|商圈|老街|市場)/.test(name))continue;
    if(!ALLOW.has(e.type)&&e.class!=="historic")continue;
    const key=`${e.osm_type||""}${e.osm_id||name}`;
    if(seen.has(key))continue;
    const tags=e.extratags||{};
    const signals=[tags.wikidata||tags.wikipedia,tags.website||tags["contact:website"],tags.image||tags.wikimedia_commons,tags.opening_hours,tags.phone||tags["contact:phone"],tags.facebook||tags["contact:facebook"]].filter(Boolean).length;
    const landmark=/(夜市|商圈|老街|市集|園區|文化園|特區|保護區|濕地)/.test(name); const plainMarket=/市場$/.test(name)&&!landmark;
    const d0=dist(lat,lng,la,lo);
    if(signals<2&&(Number(e.importance)||0)<0.05&&!landmark&&!(e.type==="attraction"&&signals>=1)&&!(plainMarket&&d0<3500))continue;
    let quality=0;
    if(tags.wikidata||tags.wikipedia)quality+=3;
    if(tags.image||tags.wikimedia_commons)quality+=2;
    if(tags.website||tags["contact:website"])quality+=1;
    if(tags.opening_hours)quality+=1;
    if(["museum","zoo","aquarium","theme_park","attraction"].includes(e.type))quality+=2;
    if(landmark)quality+=3; if(plainMarket)quality-=1;
    const d=dist(lat,lng,la,lo);
    const importance=Number(e.importance)||0;
    const score=d-quality*400-Math.min(importance,0.1)*5000-(landmark?2500:0)+(plainMarket?1800:0); // importance 原權重過大，博物館永遠壓過身邊夜市/商圈
    const address=String(e.display_name||"").split(",").slice(1).map(s=>s.trim()).filter(Boolean).join("");
    seen.set(key,{name,lat:la,lng:lo,address,img:heroImage(e,la,lo),cls:e.type||"",d,quality,score,importance});
   }
  }catch{}
 }
 if(new Set([...seen.values()].filter(p=>p.quality>=2).map(p=>p.name.replace(/\s/g,""))).size>=10)break; // 以可用數計，避免湊滿10卻被品質過濾掉剩9張
 }
 const byName=new Map();
 for(const p of [...seen.values()].filter(p=>p.quality>=2)){const k=p.name.replace(/\s/g,"");const ex=byName.get(k);if(!ex||p.quality>ex.quality||(p.quality===ex.quality&&p.d<ex.d))byName.set(k,p);}
 const all=[...byName.values()];
 const featPool=all.filter(p=>p.d<2500);
 const featured=[...(featPool.length>=2?featPool:all)].sort((a,b)=>((b.quality+Math.min(b.importance,0.1)*20-b.d/500)-(a.quality+Math.min(a.importance,0.1)*20-a.d/500))).slice(0,2)
  .map(p=>({...p,featured:true,stars:p.quality>=8?5:p.quality>=6?4.5:p.quality>=4?4:p.quality>=2?3.5:3}));
 const rest=all.filter(p=>!featured.some(x=>x.name===p.name&&x.lat===p.lat)).sort((a,b)=>a.score-b.score).slice(0,8).sort((a,b)=>a.d-b.d);
 const list=[...featured,...rest];
 if(!list.length)throw new Error("Nominatim scenic no results");
 return list;
}
export function scenicFlex(list){
 return {type:"flex",altText:"附近景點推薦",contents:{type:"carousel",contents:list.map(p=>({
  type:"bubble",...(p.featured?{styles:{body:{backgroundColor:"#FFF8E1"},footer:{backgroundColor:"#FFF3C4"}}}:{}),
  hero:{type:"image",url:p.img||osmTileUrl(p.lat,p.lng),size:"full",aspectRatio:"20:13",aspectMode:"cover"},
  body:{type:"box",layout:"vertical",spacing:"sm",contents:[
   ...(p.featured?[{type:"text",text:`⭐ 在地推薦 ${"★".repeat(Math.floor(p.stars))}${p.stars%1?"☆":""} ${p.stars}（口碑評分，非Google評分）`,weight:"bold",size:"sm",color:"#F57F17",wrap:true}]:[]),
   {type:"text",text:`🏞️ ${p.name}`,weight:"bold",size:"lg",wrap:true},
   {type:"text",text:`📍 ${p.d<1000?Math.round(p.d)+"m":(p.d/1000).toFixed(1)+"km"}${p.cls?"・"+p.cls:""}`,size:"sm",color:"#2E7D32",weight:"bold"},
   ...(p.address?[{type:"text",text:p.address,size:"xs",color:"#666666",wrap:true}]:[]),
  ]},
  footer:{type:"box",layout:"vertical",contents:[
   {type:"button",style:"primary",color:p.featured?"#F9A825":"#2E7D32",action:{type:"uri",label:"🧭 導航去",uri:`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`}},
  ]},
 }))}};
}
