// 阿布吉 Flex Message 組裝
// LINE Flex Message Carousel：一則訊息內含多張 bubble，可左右滑動

// LINE 綠色
const LINE_GREEN = "#06C755";
const TEXT_MUTED = "#888888";
const TEXT_PRIMARY = "#111111";

// 卡片內文最大長度（Flex text 有限制，太長會被 LINE 拒絕）
const MAX_TITLE_LEN = 60;
const MAX_DESC_LEN = 80;

function clamp(str, max) {
  const s = String(str || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/**
 * 把單支影片做成一張 bubble
 */
function videoBubble(video, shareable = false) {
  const title = clamp(video.title, MAX_TITLE_LEN);
  const desc = clamp(video.description, MAX_DESC_LEN);

  const body = {
    type: "box",
    layout: "vertical",
    contents: [
      {
        type: "text",
        text: title,
        weight: "bold",
        size: "md",
        color: TEXT_PRIMARY,
        wrap: true,
        maxLines: 2,
      },
    ],
  };

  // 簡介：真的有資料才加，沒有就不編造
  if (desc) {
    body.contents.push({
      type: "text",
      text: desc,
      size: "sm",
      color: TEXT_MUTED,
      wrap: true,
      maxLines: 3,
      margin: "sm",
    });
  }

  // 觀看數 / 上架時間（有的話）
  const meta = [video.views, video.published].filter(Boolean).join("・");
  if (meta) {
    body.contents.push({
      type: "text",
      text: meta,
      size: "xs",
      color: TEXT_MUTED,
      wrap: true,
      maxLines: 1,
      margin: "sm",
    });
  }

  const bubble = { type: "bubble", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } }, body };

  // 封面圖
  if (video.thumbnail) {
    bubble.hero = {
      type: "image",
      url: video.thumbnail,
      size: "full",
      aspectRatio: "16:9",
      aspectMode: "cover",
    };
  }

  // 觀看影片按鈕：沒有網址就不產生（避免無效按鈕）
  if (video.url) {
    bubble.footer = {
      type: "box",
      layout: "vertical",
      spacing: "sm",
      contents: [
        {
          type: "button",
          style: "primary",
          color: LINE_GREEN,
          height: "sm",
          action: {
            type: "uri",
            label: "▶ 觀看影片",
            uri: video.url,
          },
        },
        ...(shareable ? [{
          type: "button",
          style: "secondary",
          height: "sm",
          action: {
            type: "uri",
            label: "📤 分享給好友",
            uri: "https://liff.line.me/2013509318-yPtBuG9o?title=" + encodeURIComponent("🎬 " + title)
              + "&body=" + encodeURIComponent(title + "\n" + video.url + "\n\n加阿布吉好友，看更多旅遊影片！"),
          },
        }] : []),
      ],
    };
  }

  return bubble;
}

/**
 * 組出熱門影片的 Flex Carousel
 * @param {Array} videos 影片陣列（順序即為顯示順序）
 * @param {string} altText 無障礙替代文字
 *
 * 注意：carousel 的 bubble 陣列欄位是 `contents`，不是 `bubbles`。
 * 用 `bubbles` LINE 會回 400 unknown field "/bubbles"。
 */
export function buildHotVideosCarousel(videos, altText = "熱門影片", moreCard = null, shareable = false) {
  const bubbles = (videos || []).map((v) => videoBubble(v, shareable)).filter(Boolean);
  // 最後一格「其他影片」：連到播放清單，不是單支影片
  if (moreCard && moreCard.url) {
    bubbles.push(
      videoBubble({
        title: moreCard.title || "其他影片",
        description: moreCard.description || "到播放清單看更多熱門影片",
        url: moreCard.url,
        thumbnail: moreCard.thumbnail || null,
      })
    );
  }
  return {
    type: "flex",
    altText,
    contents: {
      type: "carousel",
      contents: bubbles,
    },
  };
}

/**
 * 沒有熱門影片時的提示訊息
 */
export function buildEmptyMessage() {
  return {
    type: "text",
    text: "😢 目前還沒有熱門影片\n\n請稍後再試一次，或到頻道看看最新影片。",
  };
}

/**
 * 抓取失敗時的提示訊息（附上原本的頻道連結，讓使用者仍能瀏覽）
 */
export function buildErrorMessage(channelUrl) {
  return {
    type: "text",
    text:
      "😢 熱門影片暫時取得失敗\n\n" +
      "你可以先到頻道看看最新影片 👇\n" +
      (channelUrl || "https://www.youtube.com/@AndyLiang/videos"),
  };
}
