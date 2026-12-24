export function imageDimensions(bytes,mime){
  if(mime==='image/png'){
    if(bytes.length<57||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||bytes.toString('ascii',12,16)!=='IHDR'||!bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082','hex')))return null;
    return [bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
  }
  if(mime==='image/jpeg'){
    if(bytes.length<4||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return null;
    let offset=2;
    while(offset+4<=bytes.length){
      if(bytes[offset++]!==255)return null;while(bytes[offset]===255)offset++;
      const marker=bytes[offset++];if(marker===217||marker===218)break;
      if(marker===1||(marker>=208&&marker<=215))continue;
      if(offset+2>bytes.length)return null;const size=bytes.readUInt16BE(offset);if(size<2||offset+size>bytes.length)return null;
      if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker))return size>=7?[bytes.readUInt16BE(offset+5),bytes.readUInt16BE(offset+3)]:null;
      offset+=size;
    }return null;
  }
  if(mime==='image/webp'){
    if(bytes.length<25||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP'||bytes.readUInt32LE(4)!==bytes.length-8)return null;
    const kind=bytes.toString('ascii',12,16);
    if(kind==='VP8X'&&bytes.length>=30)return [1+bytes.readUIntLE(24,3),1+bytes.readUIntLE(27,3)];
    if(kind==='VP8 '&&bytes.length>=30&&bytes[23]===157&&bytes[24]===1&&bytes[25]===42)return [bytes.readUInt16LE(26)&16383,bytes.readUInt16LE(28)&16383];
    if(kind==='VP8L'&&bytes[20]===47)return [1+bytes[21]+((bytes[22]&63)<<8),1+((bytes[22]&192)>>6)+(bytes[23]<<2)+((bytes[24]&15)<<10)];
  }return null;
}
