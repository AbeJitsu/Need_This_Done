/**
 * Derive browser and home-screen icons from public/favicon.svg.
 * Run with: node scripts/generate-favicons.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const output = path.join(__dirname, '../public');
const svg = fs.readFileSync(path.join(output, 'favicon.svg'));
const png = size => sharp(svg).resize(size, size).png().toBuffer();

async function generateFavicons() {
  const [small, medium, large, touch] = await Promise.all([16, 32, 48, 180].map(png));
  fs.writeFileSync(path.join(output, 'favicon-16x16.png'), small);
  fs.writeFileSync(path.join(output, 'favicon-32x32.png'), medium);
  fs.writeFileSync(path.join(output, 'apple-touch-icon.png'), touch);

  // An ICO file has a directory followed by embedded PNG images.
  const sizes = [16, 32, 48];
  const data = [small, medium, large];
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let offset = directory.length;
  for (const [index, size] of sizes.entries()) {
    const entry = 6 + 16 * index;
    directory[entry] = directory[entry + 1] = size;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(data[index].length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += data[index].length;
  }
  fs.writeFileSync(path.join(output, 'favicon.ico'), Buffer.concat([directory, ...data]));
}
generateFavicons().catch(error => {
  console.error('Could not derive favicon files:', error.message);
  process.exitCode = 1;
});
