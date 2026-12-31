// 阿布吉 3D 登山地圖（階段 B）：位置 -> 海拔（AWS Terrain Tiles terrarium 圖磚解碼）
// + 內建山峰最近距離 + Flex 卡連 public/hiking3d.html（帶座標參數）。
// 免費資料：高程 AWS Terrain Tiles / Tilezen（SRTM 約30m解析，山頂偏低，卡片如實標示）。
// 不保存定位歷史；查不到海拔明示，不偽造。
import zlib from "node:zlib";

export const HIKING_MAP_URL = "https://abuji-line-bot.netlify.app/hiking3d.html";
export const PEAKS = [
  ["合歡山主峰", 24.1809, 121.2722, 3417], ["合歡東峰", 24.1860, 121.2850, 3421],
  ["合歡北峰", 24.2160, 121.2970, 3422], ["石門山", 24.1650, 121.2720, 3237],
  ["玉山主峰", 23.4700, 120.9573, 3952], ["玉山東峰", 23.4690, 120.9650, 3869],
  ["玉山北峰", 23.4850, 120.9580, 3858], ["玉山西峰", 23.4760, 120.9290, 3518],
  ["祝山", 23.5113, 120.8230, 2451], ["大塔山", 23.5180, 120.8220, 2663],
  ["對高岳", 23.5170, 120.8350, 2444], ["七星山", 25.1715, 121.5510, 1120],
  ["七星山東峰", 25.1650, 121.5590, 1107], ["大屯山", 25.1750, 121.5220, 1092],
  ["頭嵙山", 24.1860, 120.8020, 859],
];
const distM = (a, b, c, d) => {
  const R = 6371000, t = (x) => x * Math.PI / 180;
  const h = Math.sin(t(c - a) / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(t(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
export function nearestPeaks(lat, lng, n = 3) {
  return PEAKS.map(([name, plat, plng, ele]) => ({ name, lat: plat, lng: plng, ele, d: distM(lat, lng, plat, plng) }))
    .sort((a, b) => a.d - b.d).slice(0, n);
}
export const fmtDist = (m) => m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;

// 最小 PNG 解碼（terrarium 圖磚為 8-bit RGB/RGBA、無交錯），只取單一像素
export function decodePngPixel(buf, px, py) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not png");
  let off = 8, w = 0, h = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; interlace = data[12]; }
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0 || ![2, 6].includes(colorType)) throw new Error("unsupported png");
  const ch = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (stride + 1), filter = raw[rowStart];
    const row = Buffer.from(raw.subarray(rowStart + 1, rowStart + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? row[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let v = row[i];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else if (filter !== 0) throw new Error("bad png filter");
      row[i] = v;
    }
    if (y === py) { const i = px * ch; return [row[i], row[i + 1], row[i + 2]]; }
    prev = row;
  }
  throw new Error("pixel out of range");
}
export async function elevationAt(lat, lng, fetchFn = fetch) {
  const z = 14, n = 2 ** z;
  const x = (lng + 180) / 360 * n;
  const y = (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n;
  const tx = Math.floor(x), ty = Math.floor(y);
  const px = Math.min(255, Math.floor((x - tx) * 256)), py = Math.min(255, Math.floor((y - ty) * 256));
  const r = await fetchFn(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${tx}/${ty}.png`,
    { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error("terrain tile HTTP " + r.status);
  const [rr, gg, bb] = decodePngPixel(Buffer.from(await r.arrayBuffer()), px, py);
  return rr * 256 + gg + bb / 256 - 32768;
}
export function hikingMapUrl(lat, lng) {
  return `${HIKING_MAP_URL}?lat=${Number(lat).toFixed(6)}&lng=${Number(lng).toFixed(6)}`;
}
export function hikingFlex({ lat, lng, address = "", elevation = null, peaks = [] }) {
  const url = hikingMapUrl(lat, lng);
  const eleText = elevation == null ? "海拔查不到" : `海拔約 ${Math.round(elevation).toLocaleString()} m`;
  const body = [
    { type: "text", text: "⛰️ 3D 登山地圖", weight: "bold", size: "xl", color: "#1b6b3a" },
    { type: "text", text: eleText, weight: "bold", size: "xxl", color: "#e65100", margin: "md" },
    { type: "text", text: address || `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`, size: "sm", color: "#666666", wrap: true },
  ];
  if (peaks.length) {
    body.push({ type: "separator", margin: "md" });
    for (const p of peaks) {
      body.push({
        type: "box", layout: "horizontal", margin: "md", contents: [
          { type: "text", text: `⛰️ ${p.name}`, weight: "bold", size: "md", flex: 5 },
          { type: "text", text: fmtDist(p.d), weight: "bold", size: "lg", color: "#1b6b3a", align: "end", flex: 3 },
        ],
      });
      body.push({ type: "text", text: `山峰海拔 ${p.ele.toLocaleString()} m（直線距離）`, size: "xs", color: "#888888" });
    }
  }
  body.push({ type: "text", text: "高程為 SRTM 約30m解析估算，山頂會偏低；本地圖僅供地形參考，不是登山導航、不保證安全。", size: "xs", color: "#b00020", wrap: true, margin: "md" });
  return {
    type: "flex",
    altText: `⛰️ 3D 登山地圖：${eleText}，點開看 3D 地形`,
    contents: {
      type: "bubble", size: "mega", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
      body: { type: "box", layout: "vertical", contents: body },
      footer: {
        type: "box", layout: "vertical", contents: [
          { type: "button", style: "primary", color: "#1b6b3a", height: "sm",
            action: { type: "uri", label: "🗺️ 開啟 3D 地圖", uri: url } },
        ],
      },
    },
  };
}
