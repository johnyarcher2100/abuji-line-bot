// 最小 APNG 編碼器：RGBA frames → APNG Buffer（20 格、透明、循環）
import zlib from "node:zlib";
const CRC_TABLE = (() => { const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c; } return t; })();
function crc32(buf) { let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
export function encodeApng(frames, width, height, delayMs = 200) {
  const sig = Buffer.from([137,80,78,71,13,10,26,10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width,0); ihdr.writeUInt32BE(height,4);
  ihdr[8]=8; ihdr[9]=6; // 8-bit RGBA
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(frames.length,0); actl.writeUInt32BE(0,4); // loop forever (LINE: total <=4s incl loops; player stops)
  const parts=[sig, chunk("IHDR",ihdr), chunk("acTL",actl)];
  let seq=0;
  frames.forEach((rgba,i)=>{
    const fctl=Buffer.alloc(26);
    fctl.writeUInt32BE(seq++,0); fctl.writeUInt32BE(width,4); fctl.writeUInt32BE(height,8);
    fctl.writeUInt32BE(0,12); fctl.writeUInt32BE(0,16);
    fctl.writeUInt16BE(delayMs,20); fctl.writeUInt16BE(1000,22);
    fctl[24]=0; fctl[25]=0; // dispose none, blend source
    parts.push(chunk("fcTL",fctl));
    const raw=Buffer.alloc((width*4+1)*height);
    for(let y=0;y<height;y++){ raw[y*(width*4+1)]=0;
      rgba.copy(raw,y*(width*4+1)+1,y*width*4,(y+1)*width*4); }
    const idat=zlib.deflateSync(raw,{level:9});
    if(i===0) parts.push(chunk("IDAT",idat));
    else { const seqBuf=Buffer.alloc(4); seqBuf.writeUInt32BE(seq++,0);
      parts.push(chunk("fdAT",Buffer.concat([seqBuf,idat]))); }
  });
  parts.push(chunk("IEND",Buffer.alloc(0)));
  return Buffer.concat(parts);
}
