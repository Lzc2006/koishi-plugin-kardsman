"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Config = exports.usage = exports.name = void 0;
exports.apply = apply;
const koishi_1 = require("koishi");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const buffer_1 = require("buffer");
const axios_1 = __importDefault(require("axios"));
const sharp_1 = __importDefault(require("sharp"));
const render_1 = require("./render");
const sync_1 = require("./sync");
exports.name = 'koishi-plugin-kardsman';
exports.usage = `
发送包含 KARDS 卡组代码的消息，机器人会自动解析并生成卡组预览图。

发送 \`kards\` 指令可以上传你的专属总部卡面，让你的卡组预览与众不同。

发送 \`kards 桌面\` 指令可以上传自定义桌面背景，上传后可在下方配置中选择。

> ⚠️ 初次使用或更新插件后，需要下载卡面图库（1600+ 张），耗时较长，请耐心等待。
`;
// Build background options dropdown
function buildTableclothSchema() {
    const options = [
        koishi_1.Schema.const('default').description('默认背景'),
    ];
    const scanDir = (dir, prefix) => {
        try {
            if (fs_1.default.existsSync(dir)) {
                const files = fs_1.default.readdirSync(dir).filter(f => /\.(jpeg|jpg|png|webp)$/i.test(f));
                for (const f of files.sort()) {
                    options.push(koishi_1.Schema.const(`${dir}/${f}`).description(`${prefix} ${f}`));
                }
            }
        }
        catch { /* ignore */ }
    };
    scanDir(path_1.default.join(__dirname, '..', 'data', 'tablecloths'), '桌布');
    scanDir(path_1.default.join(__dirname, '..', 'data', 'customBg'), '自定义');
    return koishi_1.Schema.union(options);
}
exports.Config = koishi_1.Schema.object({
    checkIntervalHours: koishi_1.Schema.number()
        .default(24)
        .min(1)
        .max(720)
        .description('卡牌更新检测间隔（小时），默认 24 小时'),
    tablecloth: buildTableclothSchema()
        .default('default')
        .description('桌面背景选择（上传自定义背景请发送 kards 桌面 指令）'),
});
// ============ Directory Setup ============
const configFile = path_1.default.join(__dirname, '..', 'data', 'config.json');
const userFillerDir = path_1.default.join(__dirname, '..', 'data', 'userFillers');
const missingCardsDir = path_1.default.join(__dirname, '..', 'data', 'missingCards');
const cardCorrectionsDir = path_1.default.join(__dirname, '..', 'data', 'cardCorrections');
const tableclothsDir = path_1.default.join(__dirname, '..', 'data', 'tablecloths');
const customBgDir = path_1.default.join(__dirname, '..', 'data', 'customBg');
function ensureDirs() {
    for (const dir of [userFillerDir, missingCardsDir, cardCorrectionsDir, tableclothsDir, customBgDir]) {
        if (!fs_1.default.existsSync(dir))
            fs_1.default.mkdirSync(dir, { recursive: true });
    }
}
// ============ Config Helpers ============
function loadConfig() {
    try {
        if (fs_1.default.existsSync(configFile)) {
            const raw = fs_1.default.readFileSync(configFile, 'utf8');
            const parsed = JSON.parse(raw);
            parsed.sync = {
                lastSyncTime: parsed.sync?.lastSyncTime ?? null,
                lastTotalCount: parsed.sync?.lastTotalCount ?? 0,
                checkIntervalHours: parsed.sync?.checkIntervalHours ?? 24,
                autoSyncOnMismatch: parsed.sync?.autoSyncOnMismatch ?? true,
                autoFetchMissingCards: parsed.sync?.autoFetchMissingCards ?? true,
            };
            return parsed;
        }
    }
    catch { /* fall through */ }
    return {
        fillerCard: null,
        userFillers: {},
        missingCards: {},
        cardCorrections: {},
        sync: {
            lastSyncTime: null,
            lastTotalCount: 0,
            checkIntervalHours: 24,
            autoSyncOnMismatch: true,
            autoFetchMissingCards: true,
        },
    };
}
function saveConfig(cfg) {
    const dir = path_1.default.dirname(configFile);
    if (!fs_1.default.existsSync(dir))
        fs_1.default.mkdirSync(dir, { recursive: true });
    fs_1.default.writeFileSync(configFile, JSON.stringify(cfg, null, 2), 'utf8');
}
// ============ Tablecloth Helpers ============
/** Resolve which background image to use */
function resolveTableclothPath(config) {
    // tablecloth value is either 'default' or a full path like '/abs/path/to/image.jpeg'
    if (config.tablecloth && config.tablecloth !== 'default') {
        if (fs_1.default.existsSync(config.tablecloth))
            return config.tablecloth;
    }
    // Fallback to default bg.png
    const defaultBg = path_1.default.join(__dirname, '..', 'data', 'kards', 'bg.png');
    if (fs_1.default.existsSync(defaultBg))
        return defaultBg;
    return '';
}
/** Build list of tablecloth options for the schema dropdown */
function getTableclothOptions() {
    const options = [
        { label: '默认背景 (bg.png)', value: 'default' },
    ];
    try {
        if (fs_1.default.existsSync(tableclothsDir)) {
            const files = fs_1.default.readdirSync(tableclothsDir).filter(f => /\.(jpeg|jpg|png|webp)$/i.test(f));
            for (const f of files.sort()) {
                const num = f.match(/\d+/)?.[0] || f;
                options.push({ label: `桌布 ${num}`, value: f });
            }
        }
    }
    catch { /* ignore */ }
    return options;
}
// ============ Upload Helpers ============
function saveUserFillerImage(userId, imagePath) {
    const destPath = path_1.default.join(userFillerDir, `${userId}.png`);
    fs_1.default.copyFileSync(imagePath, destPath);
    return destPath;
}
function saveMissingCardImage(cardName, imagePath) {
    const fileName = `${cardName.replace(/\//g, '_')}.png`;
    const destPath = path_1.default.join(missingCardsDir, fileName);
    fs_1.default.copyFileSync(imagePath, destPath);
    return destPath;
}
function saveCardCorrectionImage(cardName, imagePath) {
    const fileName = `${cardName.replace(/\//g, '_')}.png`;
    const destPath = path_1.default.join(cardCorrectionsDir, fileName);
    fs_1.default.copyFileSync(imagePath, destPath);
    return destPath;
}
// ============ Deck Code Decoder ============
function decodeKardsDeckBuilderCode(code) {
    const codeCheck = /^%%[1-9]{2}\|(?:(?:[0-9a-zA-Z]{2})*;){3}(?:[0-9a-zA-Z]{2})*$/;
    if (!codeCheck.test(code))
        return null;
    const parts = code.split('|');
    const countryPart = parts[0];
    const cardsPart = parts[1];
    const major = countryPart[2];
    const minor = countryPart[3];
    const cardsByFee = cardsPart.split(';');
    const oneFeeCodes = splitIntoTwo(cardsByFee[0] || '');
    const twoFeeCodes = splitIntoTwo(cardsByFee[1] || '');
    const threeFeeCodes = splitIntoTwo(cardsByFee[2] || '');
    const fourFeeCodes = splitIntoTwo(cardsByFee[3] || '');
    const deckList = [];
    deckList.push(...fourFeeCodes.flatMap((c) => [c, c, c, c]));
    deckList.push(...threeFeeCodes.flatMap((c) => [c, c, c]));
    deckList.push(...twoFeeCodes.flatMap((c) => [c, c]));
    deckList.push(...oneFeeCodes);
    deckList.sort();
    return { countries: [major, minor], deckList, version: parseInt(countryPart.substring(2)) };
}
function splitIntoTwo(s) {
    const result = [];
    for (let i = 0; i < s.length; i += 2) {
        const pair = s.substring(i, i + 2);
        if (pair.length === 2)
            result.push(pair);
    }
    return result;
}
function extractDeckCodeFromMessage(message) {
    const match = message.match(/%%\d+\|[a-zA-Z0-9;]+/);
    return match ? match[0] : null;
}
function findCard(cards, idOrName) {
    return cards.find((c) => c.id === idOrName || c.importId === idOrName || c.name.toLowerCase() === idOrName.toLowerCase());
}
function resolveDeckCards(cards, deckCodeIds) {
    const found = [];
    const missing = [];
    for (const id of deckCodeIds) {
        const card = findCard(cards, id);
        if (!card) {
            missing.push(id);
        }
        else if (card.image) {
            // Card exists in DB but check if image file actually exists
            const imgPath = path_1.default.isAbsolute(card.image) ? card.image : path_1.default.join(__dirname, '..', card.image);
            if (fs_1.default.existsSync(imgPath)) {
                found.push(card);
            }
            else {
                missing.push(id); // image missing — treat as missing
            }
        }
        else {
            missing.push(id); // no image path at all
        }
    }
    return { found, missing };
}
// ============ Upload State ============
const uploadStates = new Map();
// ============ Plugin Entry ============
function apply(ctx, config) {
    ensureDirs();
    // Ensure tablecloth options are populated
    // (re-evaluate schema options since they depend on filesystem)
    const tableclothOptions = getTableclothOptions();
    if (tableclothOptions.length > 1) {
        ctx.schema?.set?.('tablecloth', koishi_1.Schema.string()
            .default('default')
            .description('桌面背景选择'));
    }
    let cards = (0, sync_1.loadCardsDatabase)();
    let cfg = loadConfig();
    // Apply user config
    cfg.sync.checkIntervalHours = config.checkIntervalHours;
    const bgPath = resolveTableclothPath(config);
    // ============ Startup: Check if sync is needed ============
    let syncing = false;
    let syncDone = false;
    (async () => {
        const sampleCards = cards.slice(0, 5);
        const missingImages = sampleCards.filter((c) => {
            if (!c.image)
                return true;
            const absPath = path_1.default.isAbsolute(c.image) ? c.image : path_1.default.join(__dirname, '..', c.image);
            return !fs_1.default.existsSync(absPath);
        });
        const needsImages = cards.length > 0 && missingImages.length === sampleCards.length;
        if (cards.length === 0 || needsImages) {
            syncing = true;
            const isFirstUse = cards.length === 0;
            const msg = isFirstUse
                ? '正在初始化牌库数据，请稍后…'
                : '检测到卡面缺失，正在补齐牌库数据…';
            ctx.logger.info(`[kardsman] ${msg}`);
            try {
                if (needsImages && cards.length > 0) {
                    const downloaded = await (0, sync_1.ensureImagesExist)((m) => ctx.logger.info(m));
                    cards = (0, sync_1.loadCardsDatabase)();
                    cfg.sync.lastTotalCount = cards.length;
                    cfg.sync.lastSyncTime = new Date().toISOString();
                    saveConfig(cfg);
                    ctx.logger.info(`[kardsman] 补齐完成: ${downloaded} 张卡面已下载`);
                }
                else {
                    const result = await (0, sync_1.syncCardDatabase)((m) => ctx.logger.info(m));
                    cards = (0, sync_1.loadCardsDatabase)();
                    cfg.sync.lastTotalCount = result.total;
                    cfg.sync.lastSyncTime = new Date().toISOString();
                    saveConfig(cfg);
                    ctx.logger.info(`[kardsman] 初始化完成: ${result.total} 张卡牌, ${result.downloaded} 张卡面`);
                }
            }
            catch (e) {
                ctx.logger.error(`[kardsman] 同步失败: ${e instanceof Error ? e.message : String(e)}`);
            }
            syncing = false;
            syncDone = true;
        }
        else {
            syncDone = true;
            if (cfg.sync.lastTotalCount === 0) {
                cfg.sync.lastTotalCount = cards.length;
                cfg.sync.lastSyncTime = new Date().toISOString();
                saveConfig(cfg);
            }
        }
    })();
    // ============ Periodic Check ============
    const intervalMs = (cfg.sync.checkIntervalHours || 24) * 3600 * 1000;
    const stopCheck = ctx.setInterval(async () => {
        ctx.logger.info('[kardsman] Periodic card update check...');
        try {
            const result = await (0, sync_1.checkAndUpdateIfNeeded)(cfg.sync, (msg) => ctx.logger.info(msg));
            saveConfig(cfg);
            if (result.changed) {
                cards = (0, sync_1.loadCardsDatabase)();
                ctx.logger.info(`[kardsman] Cards updated: API=${result.apiCount} Local=${result.localCount}`);
            }
        }
        catch (e) {
            ctx.logger.error(`[kardsman] Periodic check failed: ${e instanceof Error ? e.message : String(e)}`);
        }
    }, intervalMs);
    ctx.logger.info(`[kardsman] Periodic card check every ${cfg.sync.checkIntervalHours}h`);
    ctx.on('dispose', () => { stopCheck(); });
    // ============ Commands ============
    ctx.command('kards.search <name:text>', '卡兹查卡')
        .example('kards.search Storm')
        .action(async ({ session }, name) => {
        if (!session)
            return;
        if (!name)
            return session.text('请提供卡名或关键字。');
        const results = cards.filter((c) => c.name.toLowerCase().includes((name || '').toLowerCase()));
        if (!results.length)
            return session.text('未找到匹配的卡牌。');
        const first = results[0];
        let msg = `已找到：${first.name}（${first.id}）\n`;
        if (first.rarity)
            msg += `稀有度：${first.rarity}\n`;
        if (first.description)
            msg += `${first.description}\n`;
        if (first.image) {
            try {
                const data = fs_1.default.readFileSync(first.image);
                return session.send(`${msg}${koishi_1.segment.image(`data:image/png;base64,${data.toString('base64')}`)}`);
            }
            catch {
                msg += `图片：${first.image}`;
            }
        }
        else {
            msg += '该卡暂无图片。';
        }
        return session.send(msg);
    });
    ctx.command('kards.random', '卡兹抽卡')
        .action(async ({ session }) => {
        if (!session)
            return;
        if (!cards.length)
            return session.text('当前没有可用卡片数据。');
        const chosen = cards[Math.floor(Math.random() * cards.length)];
        let msg = `随机卡牌：${chosen.name}（${chosen.id}）\n`;
        if (chosen.description)
            msg += `${chosen.description}\n`;
        if (chosen.image) {
            try {
                const data = fs_1.default.readFileSync(chosen.image);
                return session.send(`${msg}${koishi_1.segment.image(`data:image/png;base64,${data.toString('base64')}`)}`);
            }
            catch {
                msg += `图片：${chosen.image}`;
            }
        }
        return session.send(msg);
    });
    ctx.command('kards.render <id:text>', '渲染单张卡片为本地图片并保存')
        .alias('渲染卡片')
        .action(async ({ session }, id) => {
        if (!session)
            return;
        if (!id)
            return session.text('请提供卡牌 ID 或名称。');
        const card = findCard(cards, id);
        if (!card)
            return session.text('未找到对应卡牌。');
        try {
            const outPath = await (0, render_1.renderCard)(card);
            const data = fs_1.default.readFileSync(outPath);
            return session.send(koishi_1.segment.image(`data:image/png;base64,${data.toString('base64')}`));
        }
        catch {
            return session.text('渲染失败，请查看服务器日志。');
        }
    });
    ctx.command('kards.deck <code:text>', '绘制卡组')
        .alias('绘制卡组')
        .action(async ({ session }, code) => {
        if (!session)
            return;
        if (!code)
            return session.text('请提供卡组代码');
        if (syncing)
            return session.text('正在初始化牌库数据，请稍后再试…');
        let deckCodeIds = [];
        const decodedDeck = decodeKardsDeckBuilderCode(code);
        if (decodedDeck) {
            deckCodeIds = decodedDeck.deckList;
        }
        else {
            function tryParse(codeStr) {
                const s = codeStr.trim();
                if (/^[\[\{]/.test(s)) {
                    try {
                        const p = JSON.parse(s);
                        if (Array.isArray(p))
                            return p.map(String);
                    }
                    catch { /* */ }
                }
                try {
                    const m = buffer_1.Buffer.from(s, 'base64').toString('utf8');
                    if (/^[\[\{]/.test(m)) {
                        const p = JSON.parse(m);
                        if (Array.isArray(p))
                            return p.map(String);
                    }
                }
                catch { /* */ }
                if (s.includes(',') || s.includes(' ') || s.includes(';') || s.includes('|') || s.includes('\n'))
                    return s.split(/[,;|\s\n]+/).map(x => x.trim()).filter(Boolean);
                if (s.includes('-'))
                    return s.split(/-+/).map(x => x.trim()).filter(Boolean);
                return [s];
            }
            deckCodeIds = tryParse(code);
        }
        if (!deckCodeIds.length)
            return session.text('无法解析卡组代码。');
        let { found, missing } = resolveDeckCards(cards, deckCodeIds);
        if (missing.length > 0 && cfg.sync.autoFetchMissingCards) {
            await session.send(`检测到 ${missing.length} 张卡面缺失，正在补齐牌库数据…`);
            try {
                const apiCards = await (0, sync_1.fetchCardsByImportIds)(missing);
                if (apiCards.length > 0) {
                    // Download images and merge into DB
                    await (0, sync_1.appendCardsToDatabase)(apiCards, (msg) => ctx.logger.info(msg));
                    // Also ensure images exist for cards that were in DB but lost their image
                    cards = (0, sync_1.loadCardsDatabase)();
                    const retry = resolveDeckCards(cards, deckCodeIds);
                    found = retry.found;
                    missing = retry.missing;
                }
            }
            catch (e) {
                ctx.logger.error(`[kardsman] On-demand fetch error: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        // If still missing after fetch attempt, warn but proceed with what we have
        if (missing.length > 0 && found.length === 0) {
            return session.text(`❌ 未找到匹配的卡牌`);
        }
        if (found.length === 0)
            return session.text(`❌ 未找到任何匹配的卡牌`);
        try {
            const fillerName = cfg.fillerCard;
            let fillerCard;
            if (fillerName)
                fillerCard = findCard(cards, fillerName);
            const userId = session.userId;
            let title = `Deck (${found.length})`;
            if (decodedDeck)
                title = `${decodedDeck.countries.join('/')} Deck (${found.length}/${decodedDeck.deckList.length})`;
            const out = await (0, render_1.renderDeck)(found, title, fillerCard, userId, bgPath);
            const data = fs_1.default.readFileSync(out);
            return session.send(koishi_1.segment.image(`data:image/png;base64,${data.toString('base64')}`));
        }
        catch (e) {
            return session.text('卡组渲染失败：' + (e instanceof Error ? e.message : '未知错误'));
        }
    });
    ctx.command('kards.setfiller <cardname:text>', '设置卡组预览右下角（第40张）显示的卡牌')
        .alias('设置填充卡')
        .action(({ session }, cardname) => {
        if (!session)
            return;
        if (!cardname)
            return session.text('请提供卡牌名称或 ID。');
        const found = findCard(cards, cardname);
        if (!found)
            return session.text('未找到该卡牌。');
        cfg.fillerCard = found.name || found.id;
        saveConfig(cfg);
        return session.text(`已设置第40张卡为：${found.name}`);
    });
    ctx.command('kards.sync', '手动同步卡牌数据库（从KARDS API更新）')
        .alias('同步卡牌')
        .action(async ({ session }) => {
        if (!session)
            return;
        try {
            await session.send('🔄 正在从 KARDS API 同步卡牌数据，这可能需要几分钟...');
            const result = await (0, sync_1.syncCardDatabase)((msg) => ctx.logger.info(msg));
            cards = result.cards;
            cfg.sync.lastTotalCount = result.total;
            cfg.sync.lastSyncTime = new Date().toISOString();
            saveConfig(cfg);
            return session.send(`✅ 同步完成！共 ${result.total} 张卡牌，下载了 ${result.downloaded} 张新图片。`);
        }
        catch (e) {
            return session.text('❌ 同步失败：' + (e instanceof Error ? e.message : '未知错误'));
        }
    });
    ctx.command('kards.count', '检查卡牌总数（对比API与本地）')
        .alias('卡牌统计')
        .action(async ({ session }) => {
        if (!session)
            return;
        try {
            await session.send('🔍 正在查询 KARDS API 卡牌总数...');
            const apiCount = await (0, sync_1.fetchTotalCardCount)();
            const localCount = cards.length;
            const status = apiCount === localCount ? '✅ 一致' : '⚠️ 不一致';
            let msg = `${status}\nAPI 卡牌总数：${apiCount}\n本地卡牌总数：${localCount}\n上次同步：${cfg.sync.lastSyncTime || '从未同步'}`;
            if (apiCount !== localCount)
                msg += '\n\n可使用 kards.sync 更新本地数据库。';
            return session.send(msg);
        }
        catch (e) {
            return session.text('❌ 查询失败：' + (e instanceof Error ? e.message : '未知错误'));
        }
    });
    // kards — 用户上传专属总部卡面（第40张）
    ctx.command('kards', '上传专属总部卡面（请在执行后发送图片）')
        .action(({ session }) => {
        if (!session)
            return;
        const userId = session.userId;
        if (!userId)
            return session.text('无法获取用户ID。');
        if (uploadStates.has(userId)) {
            clearTimeout(uploadStates.get(userId).timeout);
            uploadStates.delete(userId);
        }
        const timeout = setTimeout(() => { uploadStates.delete(userId); }, 30000);
        uploadStates.set(userId, { mode: 'filler', userId, timeout });
        return session.text('请在30秒内发送一张图片作为你的专属总部卡面。');
    });
    // kards 桌面 — 上传自定义桌面背景
    ctx.command('kards 桌面', '上传自定义桌面背景（请在执行后发送图片）')
        .action(({ session }) => {
        if (!session)
            return;
        const userId = session.userId;
        if (!userId)
            return session.text('无法获取用户ID。');
        if (uploadStates.has(userId)) {
            clearTimeout(uploadStates.get(userId).timeout);
            uploadStates.delete(userId);
        }
        const timeout = setTimeout(() => { uploadStates.delete(userId); }, 30000);
        uploadStates.set(userId, { mode: 'tablecloth', userId, timeout });
        return session.text('请在30秒内发送一张图片作为自定义桌面背景。上传后请重新打开插件配置页面即可看到新背景选项。');
    });
    ctx.command('kards 补缺 <cardname:text>', '补充缺失卡面（请在执行后发送图片，作用于全局）')
        .action(({ session }, cardname) => {
        if (!session)
            return;
        const userId = session.userId;
        if (!userId)
            return session.text('无法获取用户ID。');
        if (!cardname)
            return session.text('请提供缺失卡面的名称。');
        if (uploadStates.has(userId)) {
            clearTimeout(uploadStates.get(userId).timeout);
            uploadStates.delete(userId);
        }
        const timeout = setTimeout(() => { uploadStates.delete(userId); }, 30000);
        uploadStates.set(userId, { mode: 'missing', userId, cardName: cardname, timeout });
        return session.text(`请在30秒内发送一张图片作为卡面 "${cardname}" 的正式图片。`);
    });
    ctx.command('kards 修正 <cardname:text>', '修正已有卡面（请在执行后发送图片）')
        .action(({ session }, cardname) => {
        if (!session)
            return;
        const userId = session.userId;
        if (!userId)
            return session.text('无法获取用户ID。');
        if (!cardname)
            return session.text('请提供要修正的卡面名称。');
        if (uploadStates.has(userId)) {
            clearTimeout(uploadStates.get(userId).timeout);
            uploadStates.delete(userId);
        }
        const timeout = setTimeout(() => { uploadStates.delete(userId); }, 30000);
        uploadStates.set(userId, { mode: 'correction', userId, cardName: cardname, timeout });
        return session.text(`请在30秒内发送一张图片来修正卡面 "${cardname}"。`);
    });
    ctx.command('kards.guess', '卡兹猜卡（小游戏，占位）')
        .action(({ session }) => {
        if (!session)
            return;
        return session.text('猜卡游戏尚未实现。');
    });
    // ============ Message Listener ============
    ctx.on('message', async (session) => {
        const userId = session.userId;
        // Handle image uploads
        if (userId && uploadStates.has(userId)) {
            const state = uploadStates.get(userId);
            let imageUrl = null;
            if (session.elements && session.elements.length > 0) {
                for (const item of session.elements) {
                    if (item.type === 'image' || item.type === 'img') {
                        imageUrl = item.attrs?.src || item.attrs?.url || item.src || item.url;
                        if (!imageUrl && item.children)
                            imageUrl = item.children[0]?.data;
                        if (imageUrl)
                            break;
                    }
                }
            }
            if (!imageUrl && session.content) {
                const imgMatch = session.content.match(/\[CQ:image,url=([^\]]+)\]/);
                if (imgMatch)
                    imageUrl = imgMatch[1];
            }
            if (!imageUrl)
                return;
            uploadStates.delete(userId);
            clearTimeout(state.timeout);
            try {
                let imageBuffer = null;
                if (imageUrl.startsWith('http')) {
                    const res = await axios_1.default.get(imageUrl, { responseType: 'arraybuffer', timeout: 30000 });
                    imageBuffer = buffer_1.Buffer.from(res.data);
                }
                else if (imageUrl.startsWith('data:')) {
                    const base64Data = imageUrl.split(',')[1];
                    if (!base64Data)
                        throw new Error('Invalid data URL');
                    imageBuffer = buffer_1.Buffer.from(base64Data, 'base64');
                }
                else {
                    imageBuffer = await (0, render_1.fetchImageToBuffer)(imageUrl);
                }
                if (!imageBuffer)
                    return session.send('图片下载失败，请重试。');
                const tempPath = path_1.default.join(__dirname, '..', 'data', 'temp', `${Date.now()}.png`);
                const tempDir = path_1.default.dirname(tempPath);
                if (!fs_1.default.existsSync(tempDir))
                    fs_1.default.mkdirSync(tempDir, { recursive: true });
                await (0, sharp_1.default)(imageBuffer).png().toFile(tempPath);
                switch (state.mode) {
                    case 'filler':
                        saveUserFillerImage(userId, tempPath);
                        fs_1.default.unlinkSync(tempPath);
                        return session.send('✓ 已保存你的专属总部卡面。');
                        break;
                    case 'missing':
                        if (!state.cardName)
                            return session.send('卡面名称丢失。');
                        saveMissingCardImage(state.cardName, tempPath);
                        fs_1.default.unlinkSync(tempPath);
                        return session.send(`✓ 已保存缺失卡面 "${state.cardName}" 的图片。`);
                    case 'correction':
                        if (!state.cardName)
                            return session.send('卡面名称丢失。');
                        saveCardCorrectionImage(state.cardName, tempPath);
                        fs_1.default.unlinkSync(tempPath);
                        return session.send(`✓ 已保存卡面 "${state.cardName}" 的修正图片。`);
                    case 'tablecloth': {
                        const destPath = path_1.default.join(customBgDir, `bg_${Date.now()}.png`);
                        fs_1.default.copyFileSync(tempPath, destPath);
                        fs_1.default.unlinkSync(tempPath);
                        return session.send('✓ 已保存自定义桌面背景。请重新打开插件配置页面选择新背景。');
                    }
                }
            }
            catch (e) {
                uploadStates.delete(userId);
                return session.send(`处理图片时出错: ${e instanceof Error ? e.message : '未知错误'}`);
            }
            return;
        }
        // Auto-detect deck codes
        const messageText = session.content;
        if (!messageText)
            return;
        const deckCode = extractDeckCodeFromMessage(messageText);
        if (!deckCode)
            return;
        try {
            if (syncing) {
                await session.send('正在初始化牌库数据，请稍后再试…');
                return;
            }
            await session.send('🔄 正在处理卡组代码，请稍候...');
            const decoded = decodeKardsDeckBuilderCode(deckCode);
            if (!decoded || decoded.deckList.length === 0)
                return session.send('⚠️ 无法解析卡组代码。');
            let { found, missing } = resolveDeckCards(cards, decoded.deckList);
            if (missing.length > 0 && cfg.sync.autoFetchMissingCards) {
                await session.send(`检测到 ${missing.length} 张卡面缺失，正在补齐牌库数据…`);
                try {
                    const apiCards = await (0, sync_1.fetchCardsByImportIds)(missing);
                    if (apiCards.length > 0) {
                        await (0, sync_1.appendCardsToDatabase)(apiCards, (msg) => ctx.logger.info(msg));
                        cards = (0, sync_1.loadCardsDatabase)();
                        const retry = resolveDeckCards(cards, decoded.deckList);
                        found = retry.found;
                        missing = retry.missing;
                    }
                }
                catch (e) {
                    ctx.logger.error(`[kardsman] On-demand fetch error: ${e instanceof Error ? e.message : String(e)}`);
                }
            }
            if (!found.length)
                return session.text('❌ 未找到匹配的卡牌');
            const title = `${decoded.countries.join('/')} Deck (${found.length}/${decoded.deckList.length})`;
            const out = await (0, render_1.renderDeck)(found, title, undefined, userId ?? undefined, bgPath);
            const data = fs_1.default.readFileSync(out);
            return session.send(koishi_1.segment.image(`data:image/png;base64,${data.toString('base64')}`));
        }
        catch (e) {
            return session.send('❌ 处理卡组时出错：' + (e instanceof Error ? e.message : '未知错误'));
        }
    });
}
exports.default = { apply, name: exports.name, Config: exports.Config, usage: exports.usage };
//# sourceMappingURL=index.js.map