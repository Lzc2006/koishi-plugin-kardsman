"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureOutputDir = ensureOutputDir;
exports.fetchImageToBuffer = fetchImageToBuffer;
exports.findLocalCardImageByName = findLocalCardImageByName;
exports.renderCard = renderCard;
exports.renderDeck = renderDeck;
const sharp_1 = __importDefault(require("sharp"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const axios_1 = __importDefault(require("axios"));
const userFillerDir = path_1.default.join(__dirname, '..', 'data', 'userFillers');
const missingCardsDir = path_1.default.join(__dirname, '..', 'data', 'missingCards');
const cardCorrectionsDir = path_1.default.join(__dirname, '..', 'data', 'cardCorrections');
async function ensureOutputDir() {
    const out = path_1.default.join(__dirname, '..', 'data', 'output');
    if (!fs_1.default.existsSync(out))
        fs_1.default.mkdirSync(out, { recursive: true });
    return out;
}
function makeTextSVG(name, description, width = 520) {
    const safeName = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeDesc = (description || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="160">
    <style>
      .title { font-size: 36px; font-weight: 700; fill: #111; font-family: 'Microsoft YaHei', Arial, sans-serif }
      .desc { font-size: 20px; fill: #222; font-family: 'Microsoft YaHei', Arial, sans-serif }
    </style>
    <rect x="0" y="0" width="100%" height="100%" fill="transparent" />
    <text x="0" y="38" class="title">${safeName}</text>
    <foreignObject x="0" y="48" width="${width}" height="110">
      <div xmlns="http://www.w3.org/1999/xhtml">
        <p style="margin:0;font-size:18px;color:#222;line-height:1.3;font-family:Microsoft YaHei, Arial, sans-serif;">${safeDesc}</p>
      </div>
    </foreignObject>
  </svg>`;
    return Buffer.from(svg);
}
async function fetchImageToBuffer(src) {
    if (!src)
        return null;
    try {
        if (/^https?:\/\//i.test(src)) {
            const res = await axios_1.default.get(src, { responseType: 'arraybuffer', timeout: 15000 });
            return Buffer.from(res.data);
        }
        const p = path_1.default.isAbsolute(src) ? src : path_1.default.join(__dirname, '..', src);
        if (fs_1.default.existsSync(p))
            return fs_1.default.readFileSync(p);
        return null;
    }
    catch {
        return null;
    }
}
/** Try to find a local card image from data/kards/kards_cn by name or fuzzy match */
function findLocalCardImageByName(name) {
    if (!name)
        return null;
    const base = path_1.default.join(__dirname, '..', 'data', 'kards', 'kards_cn');
    try {
        if (!fs_1.default.existsSync(base))
            return null;
        const files = fs_1.default.readdirSync(base);
        const norm = (s) => s.replace(/[_\-.]/g, ' ').toLowerCase();
        const target = norm(name);
        // exact filename match (case-insensitive)
        for (const f of files) {
            if (f.toLowerCase() === `${name.toLowerCase()}.png`)
                return path_1.default.join(base, f);
        }
        // fuzzy: normalized name equality
        for (const f of files) {
            const fname = norm(path_1.default.parse(f).name);
            if (fname === target)
                return path_1.default.join(base, f);
        }
        // fuzzy: substring match
        for (const f of files) {
            const fname = norm(path_1.default.parse(f).name);
            if (fname.includes(target) || target.includes(fname))
                return path_1.default.join(base, f);
        }
        return null;
    }
    catch {
        return null;
    }
}
async function renderCard(card) {
    const outDir = await ensureOutputDir();
    const width = 600;
    const height = 900;
    const cardBg = { r: 245, g: 245, b: 245, alpha: 1 };
    const base = (0, sharp_1.default)({ create: { width, height, channels: 4, background: cardBg } }).png();
    const artBuffer = await fetchImageToBuffer(card.image);
    let artProcessed = null;
    if (artBuffer) {
        artProcessed = await (0, sharp_1.default)(artBuffer)
            .resize({ width: width - 80, height: Math.round(height * 0.55), fit: 'cover' })
            .png()
            .toBuffer();
    }
    const svgText = makeTextSVG(card.name, card.description, width - 80);
    const composites = [];
    if (artProcessed)
        composites.push({ input: artProcessed, left: 40, top: 70 });
    composites.push({ input: svgText, left: 40, top: height - 220 });
    const outPath = path_1.default.join(outDir, `${card.id || card.name}.png`);
    await base.composite(composites).png().toFile(outPath);
    return outPath;
}
async function makeThumb(card, thumbWidth = 220, thumbHeight = 330) {
    let artBuffer = null;
    // 1. Priority: correction image (user-corrected card face)
    const correctionPath = path_1.default.join(cardCorrectionsDir, `${card.name.replace(/\//g, '_')}.png`);
    if (fs_1.default.existsSync(correctionPath)) {
        artBuffer = await fetchImageToBuffer(correctionPath);
    }
    // 2. Missing card substitute
    if (!artBuffer) {
        const missingPath = path_1.default.join(missingCardsDir, `${card.name.replace(/\//g, '_')}.png`);
        if (fs_1.default.existsSync(missingPath)) {
            artBuffer = await fetchImageToBuffer(missingPath);
        }
    }
    // 3. Card's own image (URL or local path from sync)
    if (!artBuffer) {
        artBuffer = await fetchImageToBuffer(card.image);
    }
    // 4. Local card library
    if (!artBuffer) {
        const local = findLocalCardImageByName(card.name || '');
        if (local)
            artBuffer = await fetchImageToBuffer(local);
    }
    if (artBuffer) {
        return await (0, sharp_1.default)(artBuffer)
            .resize({ width: thumbWidth, height: thumbHeight, fit: 'cover' })
            .png()
            .toBuffer();
    }
    // fallback: placeholder SVG with card name
    const safeName = (card.name || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${thumbWidth}" height="${thumbHeight}">
    <rect width="100%" height="100%" fill="#e6e6e6" />
    <style>
      .n { font-size:16px; fill:#333; font-family:Microsoft YaHei, Arial, sans-serif }
    </style>
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" class="n">${safeName}</text>
  </svg>`;
    return Buffer.from(svg);
}
async function renderDeck(cards, title, fillerCard, userId, customBgPath) {
    const outDir = await ensureOutputDir();
    if (!cards || !cards.length)
        throw new Error('no cards to render');
    const count = cards.length;
    // Resolve background: custom > default bg.png > solid color
    const bgPath = customBgPath || path_1.default.join(__dirname, '..', 'data', 'kards', 'bg.png');
    let canvasW = 2400;
    let canvasH = 1600;
    let base;
    if (bgPath && fs_1.default.existsSync(bgPath)) {
        const bgMetadata = await (0, sharp_1.default)(bgPath).metadata();
        if (bgMetadata.width && bgMetadata.height) {
            canvasW = bgMetadata.width;
            canvasH = bgMetadata.height;
        }
        base = (0, sharp_1.default)(bgPath);
    }
    else {
        const background = { r: 18, g: 88, b: 132, alpha: 1 };
        base = (0, sharp_1.default)({ create: { width: canvasW, height: canvasH, channels: 4, background } }).png();
    }
    const cols = 10;
    const rows = Math.ceil((count + 1) / cols);
    const thumbW = Math.floor((canvasW - 120) / cols - 6);
    const thumbH = Math.floor(thumbW * 1.42);
    const pad = 6;
    const composites = [];
    // generate thumbnails
    const thumbBuffers = [];
    for (const c of cards) {
        const b = await makeThumb(c, thumbW, thumbH);
        thumbBuffers.push(b);
    }
    // filler card (40th slot)
    let lastThumb = null;
    if (userId) {
        const userFillerPath = path_1.default.join(userFillerDir, `${userId}.png`);
        if (fs_1.default.existsSync(userFillerPath)) {
            lastThumb = await (0, sharp_1.default)(userFillerPath)
                .resize({ width: thumbW, height: thumbH, fit: 'cover' })
                .png()
                .toBuffer();
        }
    }
    if (!lastThumb && fillerCard) {
        lastThumb = await makeThumb(fillerCard, thumbW, thumbH);
    }
    if (!lastThumb) {
        // Use bunker.png as default 40th card image
        const bunkerPath = path_1.default.join(__dirname, '..', 'data', 'kards', 'bunker.png');
        if (fs_1.default.existsSync(bunkerPath)) {
            lastThumb = await (0, sharp_1.default)(bunkerPath)
                .resize({ width: thumbW, height: thumbH, fit: 'cover' })
                .png()
                .toBuffer();
        }
        else {
            lastThumb = await makeThumb({ id: 'empty', name: '第40张', image: '', rarity: '', description: '', faction: '', type: '', kredits: 0, set: '', importId: '' }, thumbW, thumbH);
        }
    }
    thumbBuffers.push(lastThumb);
    // ======== Top bar: logo (left) + rarity grid (right) ========
    const titleArea = 170;
    const logoPath = path_1.default.join(__dirname, '..', 'data', 'kards', 'KardsLogoBlack.png');
    const eliteIconPath = path_1.default.join(__dirname, '..', 'data', 'kards', 'RarityIcons_Elite.webp');
    const specialIconPath = path_1.default.join(__dirname, '..', 'data', 'kards', 'RarityIcons_Special.webp');
    const limitedIconPath = path_1.default.join(__dirname, '..', 'data', 'kards', 'RarityIcons_Limited.webp');
    const standardIconPath = path_1.default.join(__dirname, '..', 'data', 'kards', 'RarityIcons_Standard.webp');
    // Kards logo (top-left)
    if (fs_1.default.existsSync(logoPath)) {
        const logoBuf = await (0, sharp_1.default)(logoPath).resize({ height: 130 }).png().toBuffer();
        const logoMeta = await (0, sharp_1.default)(logoBuf).metadata();
        composites.push({ input: logoBuf, left: 60, top: 20 });
    }
    // Rarity counts from the deck
    const rarityCounts = { Elite: 0, Special: 0, Limited: 0, Standard: 0 };
    for (const c of cards) {
        const r = c.rarity;
        if (r === 'Elite' || r === 'Special' || r === 'Limited' || r === 'Standard') {
            rarityCounts[r]++;
        }
    }
    // Rarity grid (top-right): 2×2 with icons + counts
    const rarityItems = [
        { label: '精英', rarity: 'Elite', iconPath: eliteIconPath },
        { label: '特殊', rarity: 'Special', iconPath: specialIconPath },
        { label: '限定', rarity: 'Limited', iconPath: limitedIconPath },
        { label: '标准', rarity: 'Standard', iconPath: standardIconPath },
    ];
    const iconSize = 64;
    const cellW = 180;
    const cellH = 72;
    const gridCols = 2;
    const rarityGridStartX = canvasW - 60 - gridCols * cellW;
    const rarityGridStartY = 15;
    for (let i = 0; i < rarityItems.length; i++) {
        const item = rarityItems[i];
        const col = i % 2;
        const row = Math.floor(i / 2);
        const cx = rarityGridStartX + col * cellW;
        const cy = rarityGridStartY + row * cellH;
        // Rarity icon
        if (fs_1.default.existsSync(item.iconPath)) {
            const iconBuf = await (0, sharp_1.default)(item.iconPath).resize(iconSize, iconSize).png().toBuffer();
            composites.push({ input: iconBuf, left: cx, top: cy + 4 });
        }
        // Count text next to icon
        const countStr = String(rarityCounts[item.rarity] || 0);
        const countSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="${cellH}">` +
            `<style>.num{font-size:44px;font-weight:700;fill:#d4c8a8;font-family:Microsoft YaHei, Arial, sans-serif}</style>` +
            `<text x="0" y="54" class="num">${countStr}</text>` +
            `</svg>`);
        composites.push({ input: countSvg, left: cx + iconSize + 8, top: cy });
    }
    // layout grid
    const gridStartY = titleArea + 25;
    const gridStartX = 60;
    for (let i = 0; i < thumbBuffers.length; i++) {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const left = gridStartX + c * (thumbW + pad);
        const top = gridStartY + r * (thumbH + pad);
        composites.push({ input: thumbBuffers[i], left, top });
    }
    const outPath = path_1.default.join(outDir, `deck_${Date.now()}.png`);
    await base.composite(composites).png().toFile(outPath);
    return outPath;
}
//# sourceMappingURL=render.js.map