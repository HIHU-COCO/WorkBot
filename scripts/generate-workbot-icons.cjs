#!/usr/bin/env node
// Source of truth: build/icons/workbot.svg. Run after preparing the local DSH runtime.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const sharp = require(require.resolve('sharp', { paths: [root, path.join(root, 'vendor/dsh-runtime/current')] }));
const master = fs.readFileSync(path.join(root, 'build/icons/workbot.svg'), 'utf8');
const cache = new Map();

function save(name, data) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

// Keep the eyes, smile and W legible in the tray and title bar.
function opticalVersion(svg, size) {
  if (size >= 64) return svg;
  const plan = {
    16:[65,54,1.44,40,73],
    20:[60,42,1.33,40,62],
    24:[56,36,1.30,39,54],
    32:[51,27,1.17,39,36],
    40:[47,23,1.11,39,23],
    48:[44,21,1.06,38,12]
  };
  const nearest = Object.keys(plan).reduce((a, b) => Math.abs(size - a) <= Math.abs(size - b) ? a : b);
  const [eyes, line, scale, weight, offset] = plan[nearest];
  let base = svg.replaceAll('r="41" fill="url(#eye)"','r="'+eyes+'" fill="url(#eye)"')
    .replace('stroke-width="16" fill="none"','stroke-width="'+line+'" fill="none"')
    .replace('<g id="workbot-mark"','<g id="workbot-mark" transform="translate(512 765) scale('+scale+') translate(-512 -765)"')
    .replace('stroke-width="38" fill="none"','stroke-width="'+weight+'" fill="none"')
    .replace('id="left" d=', 'id="left" transform="translate('+(offset*.24)+' 0) scale('+(1-offset*1.24/389)+' 1)" d=')
    .replace('id="right" d=', 'id="right" transform="translate('+(1024-(offset*.24))+' 0) scale('+(1-offset*1.24/383)+' 1) translate(-1024 0)" d=');
  if(size <= 32) {
    base=base.replace('M370 359C423 377 461 391 500 381Q511 378 522 381C561 391 599 377 652 359','M370 359Q511 407 652 359')
      .replace('#57c2ff','#4098ff').replace('#3a92ff','#2377ef')
      .replace('id="warmth" fill="url(#cheek)" opacity=".72"','id="warmth" fill="url(#cheek)" opacity="0"');
  }
  return base;
}
function png(size) {
  if (!cache.has(size)) {
    const art = Buffer.from(opticalVersion(master, size));
    cache.set(size, sharp(art).resize(size, size).toColourspace('srgb').png({ compressionLevel: 9 }).toBuffer());
  }
  return cache.get(size);
}

async function ico() {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
  const directory = Buffer.alloc(6 + sizes.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  const parts = [directory];
  let offset = directory.length;
  for (const [i, size] of sizes.entries()) {
    const frame = await png(size);
    const entry = 6 + i * 16;
    directory[entry] = directory[entry + 1] = size === 256 ? 0 : size;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(frame.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
    parts.push(frame);
  }
  return Buffer.concat(parts);
}

function chunk(type, data) {
  const header = Buffer.alloc(8);
  header.write(type, 0, 4, 'ascii');
  header.writeUInt32BE(8 + data.length, 4);
  return Buffer.concat([header, data]);
}

async function mac() {
  const tags = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024,
    ic11: 32, ic12: 64, ic13: 256, ic14: 512 };
  const parts = [];
  for (const [type, size] of Object.entries(tags)) parts.push(chunk(type, await png(size)));
  save('build/icons/mac/icon.icns', chunk('icns', Buffer.concat(parts)));
}

async function tray() {
  save('resources/tray/tray-icon.ico', await ico());
  save('resources/tray/tray-icon.png', await png(64));
  save('resources/tray/tray-icon-mac.png', await png(18));
  save('resources/tray/tray-icon-mac@2x.png', await png(36));
}

async function desktop() {
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
    save('build/icons/png/' + size + 'x' + size + '.png', await png(size));
  }
  save('build/icons/win/icon.ico', await ico());
  save('public/logo.png', await png(1024));
  save('public/workbot-32.png', await png(32));
  // OAuth callbacks and existing clients rely on these filenames.
  save('public/oauth/lobsterai-mark.png', await png(96));
  save('public/oauth/lobsterai.webp', await sharp(await png(216)).webp({ lossless: true }).toBuffer());
  await mac();
  await tray();
}

// Separate the mascot from the desktop tile for adaptive icons and large illustrations.
function mascot(source) {
  const start = source.indexOf('<g id="torso">');
  const end = source.lastIndexOf('<use xlink:href="#tile"');
  if (start < 0 || end <= start) throw new Error('Unexpected WorkBot SVG structure');
  const defs = source.slice(source.indexOf('<defs>') + 6, source.indexOf('</defs>'))
    .replace('M183 1024C161 925 126 786 150 687', 'M150 687')
    .replace('C891 765 875 876 850 1024Z', 'C932 911 746 986 512 986C276 986 92 917 150 687Z');
  return { defs, drawing: source.slice(start, end).trim() };
}

function vector(name) {
  return fs.readFileSync(path.join(root, 'build/icons', name), 'utf8');
}

function raster(source, size) {
  return sharp(Buffer.from(source)).resize(size, size).toColourspace('srgb').png({ compressionLevel: 9 });
}

function adaptive(scale) {
  const { defs, drawing } = mascot(master);
  return '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1024 1024" width="1024" height="1024">'
    + '<defs>' + defs + '</defs><g transform="translate(512 512) scale(' + scale + ') translate(-512 -544)">'
    + drawing + '</g></svg>';
}

async function mobile() {
  const android = 'apps/android/app/src/main/res/';
  const ios = 'apps/ios/LobsterAI/Assets.xcassets/';
  const harmony = 'apps/harmony/entry/src/main/resources/';
  const glyph = vector('workbot-glyph.svg');
  const hero = vector('workbot-devices.svg').replace('<!-- WORKBOT_MARK -->',
    '<symbol id="workbot" viewBox="0 0 1024 1024">' + master.slice(master.indexOf('<defs>'), master.lastIndexOf('</svg>')) + '</symbol>');
  const devices = await sharp(Buffer.from(hero)).png({ compressionLevel: 9 }).toBuffer();
  const launch = await png(320);
  save(android + 'drawable-nodpi/device_management_hero.png', devices);
  save(ios + 'DeviceManagementHero.imageset/device-management-hero.png', devices);
  save(harmony + 'base/media/device_management_hero.png', devices);
  save(android + 'drawable-nodpi/launch_logo.png', launch);
  save(harmony + 'base/media/login_brand.png', launch);
  save(harmony + 'rawfile/conversation-share/brand.png', launch);
  save('apps/harmony/AppScope/resources/base/media/app_icon.png', await raster(adaptive(.78), 192).toBuffer());

  // Keep the entire figure inside the safe circle of an Android adaptive icon.
  const foreground = adaptive(.60);
  const round = master.replace(/<path id="tile" [^>]+\/>/, '<circle id="tile" cx="512" cy="512" r="498"/>')
    .replace(/<path id="figure" [^>]+\/>/, mascot(master).defs.match(/<path id="figure" [^>]+\/>/)[0])
    .replace('<g id="torso">', '<g transform="translate(512 512) scale(.90) translate(-512 -544)"><g id="torso">')
    .replace('<use xlink:href="#tile" fill="none"', '</g><use xlink:href="#tile" fill="none"');
  for (const [dpi, factor] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
    const dir = android + 'mipmap-' + dpi + '/';
    const size = 48 * factor;
    save(dir + 'ic_launcher.png', await png(size));
    save(dir + 'ic_launcher_round.png', await raster(round, size).toBuffer());
    save(dir + 'ic_launcher_foreground.png', await raster(foreground, 108 * factor).toBuffer());
  }

  const appIcon = ios + 'AppIcon.appiconset/';
  const catalog = JSON.parse(fs.readFileSync(path.join(root, appIcon, 'Contents.json'), 'utf8'));
  for (const asset of catalog.images) {
    const size = Number.parseFloat(asset.size) * Number.parseInt(asset.scale, 10);
    const opaque = opticalVersion(master, size).replace(/<path id="tile" [^>]+\/>/,
      '<rect id="tile" x="-8" y="-8" width="1040" height="1040"/>');
    save(appIcon + asset.filename, await raster(opaque, size).flatten({ background: '#337fff' }).toBuffer());
  }
  for (const [index, dpi] of ['mdpi', 'xhdpi', 'xxhdpi'].entries()) {
    const scale = index + 1;
    const mask = await raster(glyph, 64 * scale).toBuffer();
    save(android + 'drawable-' + dpi + '/agent_main_lobster.png', mask);
    save(ios + 'agent-main-lobster.imageset/agent-main-lobster@' + scale + 'x.png', mask);
    save(ios + 'LaunchLogo.imageset/LaunchLogo@' + scale + 'x.png', await png(160 * scale));
    if (scale === 3) save(harmony + 'base/media/agent_main_lobster.png', mask);
  }
}

async function generate() {
  const target = process.argv[2] || '--all';
  if (target === '--all') {
    await desktop();
    await mobile();
    return;
  }
  if (target === '--mobile') return mobile();
  if (target === '--mac') return mac();
  if (target === '--tray') return tray();
  if (target === '--desktop') return desktop();
  throw new Error('Expected --all, --desktop, --tray, --mac or --mobile.');
}
module.exports = { tray };
if (require.main === module) {
  generate().catch(error => { console.error(error); process.exitCode = 1; });
}
