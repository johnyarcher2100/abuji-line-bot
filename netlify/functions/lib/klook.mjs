// Klook 旅遊票券：公開搜尋連結，不需帳號
const search = (q) => `https://www.klook.com/zh-TW/search/result/?query=${encodeURIComponent(q)}`;
const CITIES = [
  { name: "台北", desc: "101・故宮・九份一日遊", color: "#E91E63" },
  { name: "台中", desc: "清境・日月潭・高美濕地", color: "#FF9800" },
  { name: "台南", desc: "安平古堡・奇美博物館", color: "#4CAF50" },
  { name: "高雄", desc: "駁二・旗津・愛河", color: "#2196F3" },
  { name: "日本", desc: "東京・大阪・京都・沖繩", color: "#9C27B0" },
  { name: "韓國", desc: "首爾・釜山・濟州島", color: "#009688" },
];
const CATS = [
  { name: "🎢 景點門票", q: "景點門票" },
  { name: "🚌 一日遊", q: "一日遊" },
  { name: "🚆 交通票券", q: "交通票券" },
  { name: "📱 eSIM", q: "eSIM" },
];
function card(title, desc, color, buttons) {
  return { type: "bubble", size: "kilo",
    header: { type: "box", layout: "vertical", backgroundColor: color, paddingAll: "14px",
      contents: [{ type: "text", text: title, color: "#FFFFFF", weight: "bold", size: "lg" }] },
    body: { type: "box", layout: "vertical", spacing: "sm",
      contents: [{ type: "text", text: desc, size: "sm", color: "#666666", wrap: true }] },
    footer: { type: "box", layout: "vertical", spacing: "sm", contents: buttons } };
}
const btn = (label, uri, primary=false) => ({ type: "button", style: primary ? "primary" : "secondary", height: "sm",
  action: { type: "uri", label, uri } });
export function klookFlex() {
  const bubbles = CITIES.map(c => card(`🎟️ ${c.name}`, c.desc, c.color, [
    btn("景點門票", search(`${c.name} 景點門票`), true),
    btn("一日遊", search(`${c.name} 一日遊`)),
  ]));
  bubbles.push(card("🧳 出國必備", "交通票券・eSIM・機場接送", "#37474F",
    CATS.slice(2).map(c => btn(c.name, search(c.q), c.q === "eSIM"))));
  return { type: "flex", altText: "🎟️ Klook 旅遊票券：熱門城市門票與一日遊",
    contents: { type: "carousel", contents: bubbles } };
}
