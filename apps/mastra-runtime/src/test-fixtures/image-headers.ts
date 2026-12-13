// Image headers of a chosen size, for tests that need a picture's dimensions
// to be read without shipping real photos.

/** A JPEG header: SOI, an APP1 block of `padding` bytes, then a baseline frame. */
export function jpegHeader(width: number, height: number, padding = 16): Buffer {
  const app1 = Buffer.alloc(4 + padding);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(2 + padding, 2);
  const sof = Buffer.alloc(11);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(9, 2);
  sof.writeUInt8(8, 4);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof, Buffer.alloc(8)]);
}

export function pngHeader(width: number, height: number): Buffer {
  const header = Buffer.alloc(33);
  header.writeUInt32BE(0x89504e47, 0);
  header.writeUInt32BE(0x0d0a1a0a, 4);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header;
}
