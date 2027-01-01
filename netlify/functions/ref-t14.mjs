// ref-t14: temporary reference-image decoder for Talk14 sticker production.
// Serves the base64 text stored at /queue/ref-t14-7f3a.jpg as real JPEG bytes
// so relay-generate (host + .jpg path allowlist) can use it as reference.
// Remove this function, the _redirects line and the queue file after production.
export default async () => {
  const res = await fetch("https://abuji-line-bot.netlify.app/queue/ref-t14-7f3a.jpg");
  if (!res.ok) return new Response("ref missing", { status: 502 });
  const b64 = (await res.text()).trim();
  const buf = Buffer.from(b64, "base64");
  return new Response(buf, { status: 200, headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } });
};
