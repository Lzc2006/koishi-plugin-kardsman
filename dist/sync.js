"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchAllCards = fetchAllCards;
exports.fetchTotalCardCount = fetchTotalCardCount;
exports.fetchCardsByImportIds = fetchCardsByImportIds;
exports.fetchAllImportIds = fetchAllImportIds;
exports.fetchCardsByImportIdsBatch = fetchCardsByImportIdsBatch;
exports.loadCardsDatabase = loadCardsDatabase;
exports.saveCardsDatabase = saveCardsDatabase;
exports.syncCardDatabase = syncCardDatabase;
exports.ensureImagesExist = ensureImagesExist;
exports.incrementalSync = incrementalSync;
exports.checkAndUpdateIfNeeded = checkAndUpdateIfNeeded;
exports.appendCardsToDatabase = appendCardsToDatabase;
/**
 * Card Sync Service — ported from kards-decks-collection-scraper (Python)
 *
 * Handles: GraphQL card queries, image download + AVIF→PNG conversion,
 * full database sync, total-count detection, and on-demand card fetching.
 */
const axios_1 = __importDefault(require("axios"));
const sharp_1 = __importDefault(require("sharp"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
// ============ Configuration ============
const API_URL = 'https://herokuapi.kards.com/graphql';
const HEADERS = {
    'accept': '*/*',
    'accept-language': 'en-GB,en;q=0.9,zh-CN;q=0.8,zh;q=0.7',
    'cache-control': 'no-cache',
    'content-type': 'application/json',
    'origin': 'https://www.kards.com',
    'pragma': 'no-cache',
    'referer': 'https://www.kards.com/',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-site',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36',
};
const NATION_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0];
const KOSTS = [0, 1, 2, 3, 4, 5, 6, 7];
// Nation ID → English faction name (matching existing cards.json format)
const NATION_ID_TO_FACTION = {
    1: 'Soviet',
    2: 'USA',
    3: 'Japan',
    4: 'Germany',
    5: 'Britain',
    6: 'France',
    7: 'Italy',
    8: 'Poland',
    9: 'Finland',
    10: 'ANZAC',
    0: 'Neutral',
};
// ============ GraphQL Query ============
const CARDS_QUERY = `
query getCards($language: String, $offset: Int, $first: Int, $nationIds: [Int], $kredits: [Int], $q: String, $type: [String], $rarity: [String], $set: [String], $showSpawnables: Boolean, $showExiles: Boolean, $showReserved: Boolean) {
  cards(
    language: $language
    first: $first
    offset: $offset
    nationIds: $nationIds
    kredits: $kredits
    q: $q
    type: $type
    set: $set
    rarity: $rarity
    showSpawnables: $showSpawnables
    showExiles: $showExiles
    showReserved: $showReserved
  ) {
    pageInfo {
      count
      hasNextPage
      __typename
    }
    edges {
      node {
        id
        cardId
        importId
        json
        reserved
        imageUrl: image(language: $language)
        thumbUrl: image(type: thumb, language: $language)
        __typename
      }
      __typename
    }
    __typename
  }
}`;
// ============ API Helpers ============
async function graphqlRequest(variables) {
    const payload = {
        operationName: 'getCards',
        query: CARDS_QUERY,
        variables,
    };
    const res = await axios_1.default.post(API_URL, payload, {
        headers: HEADERS,
        timeout: 30000,
    });
    return res.data;
}
/** Sleep for ms milliseconds */
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
/** Rate-limited sleep between API requests (not before first attempt) */
let lastApiCall = 0;
async function rateLimit(minGapMs = 1000) {
    const now = Date.now();
    const elapsed = now - lastApiCall;
    if (elapsed < minGapMs) {
        await sleep(minGapMs - elapsed);
    }
    lastApiCall = Date.now();
}
// ============ Image Download ============
/** Download a card image from URL and save as PNG to destPath */
async function downloadCardImage(imageUrl, destPath, retries = 3) {
    for (let attempt = 0; attempt < retries; attempt++) {
        try {
            if (attempt > 0)
                await sleep(1000); // only delay between retries
            const res = await axios_1.default.get(imageUrl, {
                headers: {
                    'User-Agent': HEADERS['user-agent'],
                    'Referer': 'https://www.kards.com/',
                },
                responseType: 'arraybuffer',
                timeout: 20000,
            });
            if (res.status !== 200) {
                console.log(`[sync] Image download failed (status ${res.status}): ${imageUrl}`);
                continue;
            }
            // sharp auto-detects format (AVIF, WebP, PNG, etc.) and converts to PNG
            await (0, sharp_1.default)(Buffer.from(res.data)).png().toFile(destPath);
            return true;
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            console.log(`[sync] Image download attempt ${attempt + 1} failed: ${imageUrl} — ${msg}`);
        }
    }
    console.log(`[sync] Image download exhausted retries: ${imageUrl}`);
    return false;
}
// ============ Card Mapping ============
/** Map a GraphQL card node to our Card format */
function mapGraphQLNodeToCard(node) {
    try {
        const j = node.json;
        if (!j || !node.importId)
            return null;
        // json.faction is a string like "Germany", "Soviet", "Anzac", "Neutral"
        const faction = j.faction || 'Neutral';
        // Get Chinese name and description
        const name = j.title?.['zh-Hans'] || j.title?.['en'] || Object.values(j.title || {})[0] || 'unknown';
        const description = j.description?.['zh-Hans'] || j.description?.['en'] || '';
        // imageUrl is a relative path like /images/card/v52/zh-Hans/foo.avif
        // Prepend the KARDS domain to make it a full URL
        let imageUrl = node.imageUrl || '';
        if (imageUrl && !/^https?:\/\//i.test(imageUrl)) {
            imageUrl = 'https://www.kards.com' + (imageUrl.startsWith('/') ? '' : '/') + imageUrl;
        }
        return {
            id: node.importId,
            importId: node.importId,
            name,
            rarity: j.rarity || 'Standard',
            description: description || name,
            image: imageUrl,
            faction,
            type: j.type || 'Unit',
            kredits: j.kredits ?? 0,
            set: j.set || '',
        };
    }
    catch (e) {
        console.log(`[sync] Failed to map card node: ${node.importId} — ${e instanceof Error ? e.message : String(e)}`);
        return null;
    }
}
// ============ Core Sync Functions ============
/**
 * Fetch all cards from the KARDS GraphQL API.
 * Uses unfiltered query with first:100 for fast pagination (~17 requests for 1600+ cards).
 */
async function fetchAllCards(onProgress) {
    const cardMap = new Map();
    let offset = 0;
    let hasNext = true;
    while (hasNext) {
        const variables = {
            language: 'zh',
            first: 100,
            offset,
            showSpawnables: true,
            showExiles: true,
            showReserved: true,
        };
        try {
            await rateLimit(1000);
            const data = await graphqlRequest(variables);
            const cardsData = data?.data?.cards;
            if (!cardsData) {
                hasNext = false;
                break;
            }
            for (const edge of cardsData.edges || []) {
                const node = edge.node;
                if (!node.importId)
                    continue;
                // Dedup by importId (first occurrence wins)
                if (!cardMap.has(node.importId)) {
                    const card = mapGraphQLNodeToCard(node);
                    if (card) {
                        cardMap.set(node.importId, card);
                    }
                }
            }
            if (onProgress) {
                onProgress(`[sync] offset=${offset}: ${cardMap.size} unique cards so far`);
            }
            hasNext = cardsData.pageInfo?.hasNextPage || false;
            offset += 100;
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            console.log(`[sync] Request failed at offset=${offset}: ${msg}`);
            hasNext = false;
        }
    }
    return Array.from(cardMap.values());
}
/**
 * Lightweight query: get total card count from the API.
 * Sends a single unfiltered query and reads pageInfo.count.
 */
async function fetchTotalCardCount() {
    try {
        const data = await graphqlRequest({
            language: 'zh',
            first: 1,
            offset: 0,
            showSpawnables: true,
            showExiles: true,
            showReserved: true,
        });
        return data?.data?.cards?.pageInfo?.count ?? 0;
    }
    catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.log(`[sync] Failed to fetch total card count: ${msg}`);
        return 0;
    }
}
/**
 * Fetch specific cards by their importIds (on-demand for missing deck-code cards).
 * API doesn't support filtering by importId, so we do a full fetch + local filter.
 * Cost: ~17 API requests regardless of how many cards are missing.
 */
async function fetchCardsByImportIds(importIds) {
    const targetSet = new Set(importIds);
    // Full fetch + filter to only requested importIds
    let offset = 0;
    let hasNext = true;
    const results = [];
    const found = new Set();
    while (hasNext && found.size < targetSet.size) {
        try {
            await rateLimit(500);
            const data = await graphqlRequest({
                language: 'zh',
                first: 100,
                offset,
                showSpawnables: true,
                showExiles: true,
                showReserved: true,
            });
            const cardsData = data?.data?.cards;
            if (!cardsData) {
                hasNext = false;
                break;
            }
            for (const edge of cardsData.edges || []) {
                const node = edge.node;
                if (node.importId && targetSet.has(node.importId) && !found.has(node.importId)) {
                    const card = mapGraphQLNodeToCard(node);
                    if (card) {
                        results.push(card);
                        found.add(node.importId);
                    }
                }
            }
            hasNext = cardsData.pageInfo?.hasNextPage || false;
            offset += 100;
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            console.log(`[sync] On-demand fetch failed at offset ${offset}: ${msg}`);
            hasNext = false;
        }
    }
    return results;
}
/**
 * Lightweight: fetch only importIds from the API (no json/image fields).
 * Used for fast incremental diff. ~17 requests but minimal payload.
 */
async function fetchAllImportIds(onProgress) {
    const ids = new Set();
    let offset = 0;
    let hasNext = true;
    const LIGHT_QUERY = `
query getCards($language: String, $offset: Int, $first: Int) {
  cards(language: $language, first: $first, offset: $offset, showSpawnables: true, showExiles: true, showReserved: true) {
    pageInfo { count hasNextPage }
    edges { node { importId } }
  }
}`;
    while (hasNext) {
        try {
            await rateLimit(500); // lightweight query, shorter gap
            const payload = { operationName: 'getCards', query: LIGHT_QUERY, variables: { language: 'zh', first: 100, offset } };
            const res = await axios_1.default.post(API_URL, payload, { headers: HEADERS, timeout: 30000 });
            const cardsData = res.data?.data?.cards;
            if (!cardsData) {
                hasNext = false;
                break;
            }
            for (const edge of cardsData.edges || []) {
                if (edge.node.importId)
                    ids.add(edge.node.importId);
            }
            if (onProgress)
                onProgress(`[sync] importId scan offset=${offset}: ${ids.size} unique`);
            hasNext = cardsData.pageInfo?.hasNextPage || false;
            offset += 100;
        }
        catch (e) {
            console.log(`[sync] ImportId scan failed at offset=${offset}: ${e instanceof Error ? e.message : String(e)}`);
            hasNext = false;
        }
    }
    return ids;
}
/**
 * Fetch full card data for a batch of importIds.
 * Does one full API fetch + local filter (API can't filter by importId directly).
 */
async function fetchCardsByImportIdsBatch(importIds, onProgress) {
    return fetchCardsByImportIds(importIds);
}
/** Threshold: if more new cards than this, use full fetch instead of one-by-one */
const INCREMENTAL_THRESHOLD = 50;
/**
 * Fetch all cards from API, but only return those NOT already in local database.
 * Full fetch (17 API requests), zero-image-download-until-confirmed-new.
 */
async function fetchNewCardsOnly(onProgress) {
    const existingIds = new Set(loadCardsDatabase().map((c) => c.importId));
    const allCards = await fetchAllCards(onProgress);
    const newCards = allCards.filter((c) => !existingIds.has(c.importId));
    if (onProgress) {
        onProgress(`[sync] Full fetch: ${allCards.length} total, ${newCards.length} new`);
    }
    return newCards;
}
const cardsJsonPath = path_1.default.join(__dirname, '..', 'data', 'cards.json');
const imagesDir = path_1.default.join(__dirname, '..', 'data', 'kards', 'kards_cn');
/** Load existing cards from cards.json */
function loadCardsDatabase() {
    try {
        if (fs_1.default.existsSync(cardsJsonPath)) {
            const raw = fs_1.default.readFileSync(cardsJsonPath, 'utf8');
            return JSON.parse(raw);
        }
    }
    catch (e) {
        console.log(`[sync] Failed to load cards.json: ${e instanceof Error ? e.message : String(e)}`);
    }
    return [];
}
/** Save cards to cards.json */
function saveCardsDatabase(cards) {
    const dir = path_1.default.dirname(cardsJsonPath);
    if (!fs_1.default.existsSync(dir))
        fs_1.default.mkdirSync(dir, { recursive: true });
    fs_1.default.writeFileSync(cardsJsonPath, JSON.stringify(cards, null, 2), 'utf8');
}
/** Ensure images directory exists */
function ensureImagesDir() {
    if (!fs_1.default.existsSync(imagesDir))
        fs_1.default.mkdirSync(imagesDir, { recursive: true });
}
/** Get local image path for a card (absolute, for file I/O) */
function getLocalImagePath(card) {
    const safeName = card.name.replace(/[\\/:*?"<>|]/g, '_');
    return path_1.default.join(imagesDir, `${safeName}_${card.importId}.png`);
}
/** Get relative image path for cards.json (portable across machines) */
function getRelativeImagePath(card) {
    const safeName = card.name.replace(/[\\/:*?"<>|]/g, '_');
    return `data/kards/kards_cn/${safeName}_${card.importId}.png`;
}
/**
 * Download images for new cards. Returns count of downloaded images.
 * Modifies card.image to local path on success.
 */
async function downloadImagesForCards(cards, onProgress) {
    ensureImagesDir();
    let downloaded = 0;
    for (const card of cards) {
        const localPath = getLocalImagePath(card);
        if (fs_1.default.existsSync(localPath)) {
            card.image = getRelativeImagePath(card);
            continue;
        }
        if (card.image && /^https?:\/\//i.test(card.image)) {
            const success = await downloadCardImage(card.image, localPath);
            if (success) {
                card.image = getRelativeImagePath(card);
                downloaded++;
            }
        }
        if (downloaded % 50 === 0 && downloaded > 0) {
            if (onProgress)
                onProgress(`[sync] Downloaded ${downloaded} images so far...`);
        }
    }
    return downloaded;
}
/**
 * Merge new cards into existing database by importId.
 * New cards are added; existing cards are kept (no overwrite).
 * Saves to cards.json and returns merged array.
 */
function mergeCardsToDatabase(newCards) {
    const existing = loadCardsDatabase();
    const existingMap = new Map(existing.map((c) => [c.importId, c]));
    let added = 0;
    for (const card of newCards) {
        if (!existingMap.has(card.importId)) {
            existingMap.set(card.importId, card);
            added++;
        }
    }
    if (added > 0) {
        const merged = Array.from(existingMap.values());
        merged.sort((a, b) => {
            if (a.faction !== b.faction)
                return a.faction.localeCompare(b.faction);
            if (a.kredits !== b.kredits)
                return a.kredits - b.kredits;
            return a.name.localeCompare(b.name);
        });
        saveCardsDatabase(merged);
    }
    return Array.from(existingMap.values());
}
/**
 * FULL sync: fetch all cards from API, skip existing ones, merge new ones.
 * Use for initial setup or manual `kards.sync --full`.
 * Does NOT re-download images for existing cards.
 */
async function syncCardDatabase(onProgress) {
    const log = (msg) => {
        console.log(msg);
        if (onProgress)
            onProgress(msg);
    };
    log('[sync] Full sync: fetching all cards from API...');
    // Fetch all, but only keep truly new cards
    const newCards = await fetchNewCardsOnly(onProgress);
    if (newCards.length === 0) {
        const existing = loadCardsDatabase();
        log(`[sync] All ${existing.length} cards already up to date — nothing to sync`);
        return { cards: existing, downloaded: 0, total: existing.length, newCards: 0 };
    }
    log(`[sync] ${newCards.length} new cards to add`);
    // Sort new cards
    newCards.sort((a, b) => {
        if (a.faction !== b.faction)
            return a.faction.localeCompare(b.faction);
        if (a.kredits !== b.kredits)
            return a.kredits - b.kredits;
        return a.name.localeCompare(b.name);
    });
    // Only download images for new cards
    const downloaded = await downloadImagesForCards(newCards, onProgress);
    // Merge: append new cards to existing database
    const merged = mergeCardsToDatabase(newCards);
    log(`[sync] Merged: ${merged.length} total (${newCards.length} new, ${downloaded} images)`);
    return { cards: merged, downloaded, total: merged.length, newCards: newCards.length };
}
/**
 * Download missing images for existing cards.
 * Mixed strategy: ≤50 missing → fetch individual card URLs; >50 → full API fetch.
 * Used on fresh npm installs where cards.json exists but images don't.
 */
async function ensureImagesExist(onProgress) {
    const cards = loadCardsDatabase();
    if (cards.length === 0)
        return 0;
    const log = (msg) => {
        console.log(msg);
        if (onProgress)
            onProgress(msg);
    };
    // Count missing images
    ensureImagesDir();
    const missingCards = [];
    for (const card of cards) {
        const localPath = getLocalImagePath(card);
        if (!fs_1.default.existsSync(localPath))
            missingCards.push(card);
    }
    if (missingCards.length === 0) {
        log('[sync] All images already present — nothing to download');
        return 0;
    }
    log(`[sync] ${missingCards.length}/${cards.length} images missing`);
    // Get remote URLs — mixed strategy
    let urlMap = new Map(); // importId → HTTPS URL
    if (missingCards.length <= INCREMENTAL_THRESHOLD) {
        // Small gap: fetch individual cards
        log(`[sync] ≤${INCREMENTAL_THRESHOLD} missing — fetching individual card URLs...`);
        const ids = missingCards.map((c) => c.importId);
        const freshCards = await fetchCardsByImportIdsBatch(ids, onProgress);
        for (const fc of freshCards) {
            if (fc.image && /^https?:\/\//i.test(fc.image)) {
                urlMap.set(fc.importId, fc.image);
            }
        }
    }
    else {
        // Large gap: full API fetch once
        log(`[sync] >${INCREMENTAL_THRESHOLD} missing — full API fetch for URLs...`);
        const allCards = await fetchAllCards(onProgress);
        for (const c of allCards) {
            if (c.image && /^https?:\/\//i.test(c.image)) {
                urlMap.set(c.importId, c.image);
            }
        }
    }
    // Download only missing images
    let downloaded = 0;
    for (const card of missingCards) {
        const localPath = getLocalImagePath(card);
        const imageUrl = urlMap.get(card.importId) || card.image;
        if (imageUrl && /^https?:\/\//i.test(imageUrl)) {
            const success = await downloadCardImage(imageUrl, localPath);
            if (success)
                downloaded++;
        }
        if (downloaded % 50 === 0 && downloaded > 0) {
            log(`[sync] Downloaded ${downloaded} images so far...`);
        }
    }
    log(`[sync] Downloaded ${downloaded} missing images`);
    return downloaded;
}
/**
 * INCREMENTAL sync:
 * 1. Fetch total count from API → if same as local, skip
 * 2. If different, scan all importIds from API (lightweight)
 * 3. Diff with local → only fetch full data + images for NEW cards
 * 4. Append new cards to cards.json
 *
 * Falls back to full sync if local database is empty.
 */
async function incrementalSync(config, onProgress) {
    const log = (msg) => {
        console.log(msg);
        if (onProgress)
            onProgress(msg);
    };
    log('[sync] Incremental check...');
    // 1. Quick count check
    const apiCount = await fetchTotalCardCount();
    if (apiCount === 0) {
        log('[sync] Failed to get API count — aborting');
        return { changed: false, apiCount: 0, localCount: config.lastTotalCount, newCards: 0, downloaded: 0 };
    }
    const localCards = loadCardsDatabase();
    const localCount = localCards.length;
    log(`[sync] API: ${apiCount} cards, Local: ${localCount} cards`);
    // If local is empty, fall back to full sync
    if (localCount === 0) {
        log('[sync] Local database empty — running full sync...');
        const result = await syncCardDatabase(onProgress);
        config.lastTotalCount = result.total;
        config.lastSyncTime = new Date().toISOString();
        return { changed: true, apiCount, localCount: result.total, newCards: result.total, downloaded: result.downloaded };
    }
    // If counts match, no update needed
    if (apiCount === localCount) {
        log('[sync] Counts match — no update needed');
        config.lastSyncTime = new Date().toISOString();
        config.lastTotalCount = apiCount;
        return { changed: false, apiCount, localCount, newCards: 0, downloaded: 0 };
    }
    // 2. Counts differ — choose strategy based on gap size
    const gap = apiCount - localCount;
    let newCards;
    if (gap > INCREMENTAL_THRESHOLD) {
        // Large gap: skip importId scan, go straight to full fetch + local filter
        log(`[sync] Large gap (${gap} new cards > ${INCREMENTAL_THRESHOLD}) — full fetch + local filter`);
        newCards = await fetchNewCardsOnly(onProgress);
    }
    else if (gap > 0) {
        // Small gap: scan importIds, then fetch individual cards
        log(`[sync] Small gap (${gap} new cards) — scanning importIds...`);
        const apiIds = await fetchAllImportIds(onProgress);
        log(`[sync] Scanned ${apiIds.size} importIds from API`);
        const localIds = new Set(localCards.map((c) => c.importId));
        const newIds = [];
        for (const id of apiIds) {
            if (!localIds.has(id))
                newIds.push(id);
        }
        log(`[sync] ${newIds.length} new cards detected`);
        if (newIds.length === 0) {
            config.lastSyncTime = new Date().toISOString();
            config.lastTotalCount = apiCount;
            return { changed: true, apiCount, localCount, newCards: 0, downloaded: 0 };
        }
        newCards = await fetchCardsByImportIdsBatch(newIds, onProgress);
    }
    else {
        // gap <= 0: cards might have been removed or count is wrong — scan to be safe
        log(`[sync] Gap ${gap} — scanning importIds to verify...`);
        const apiIds = await fetchAllImportIds(onProgress);
        const localIds = new Set(localCards.map((c) => c.importId));
        const newIds = [];
        for (const id of apiIds) {
            if (!localIds.has(id))
                newIds.push(id);
        }
        log(`[sync] ${newIds.length} new cards detected`);
        if (newIds.length === 0) {
            config.lastSyncTime = new Date().toISOString();
            config.lastTotalCount = apiCount;
            return { changed: true, apiCount, localCount, newCards: 0, downloaded: 0 };
        }
        if (newIds.length <= INCREMENTAL_THRESHOLD) {
            newCards = await fetchCardsByImportIdsBatch(newIds, onProgress);
        }
        else {
            newCards = await fetchNewCardsOnly(onProgress);
        }
    }
    log(`[sync] Fetched ${newCards.length} new card data`);
    if (newCards.length === 0) {
        return { changed: true, apiCount, localCount, newCards: 0, downloaded: 0 };
    }
    // 5. Download images for new cards
    const downloaded = await downloadImagesForCards(newCards, onProgress);
    // 6. Merge into database (incremental — only adds new, doesn't touch existing)
    const merged = mergeCardsToDatabase(newCards);
    log(`[sync] Merged: ${merged.length} total cards (${newCards.length} new, ${downloaded} images)`);
    // 7. Update config
    config.lastTotalCount = merged.length;
    config.lastSyncTime = new Date().toISOString();
    return { changed: true, apiCount, localCount: merged.length, newCards: newCards.length, downloaded };
}
/**
 * Check the API's current card count vs our stored count.
 * If they differ, runs incremental sync (only fetch new cards).
 */
async function checkAndUpdateIfNeeded(config, onProgress) {
    const log = (msg) => {
        console.log(msg);
        if (onProgress)
            onProgress(msg);
    };
    if (!config.autoSyncOnMismatch) {
        log('[sync] Auto-sync disabled — skipping check');
        return { changed: false, apiCount: 0, localCount: config.lastTotalCount };
    }
    const result = await incrementalSync(config, onProgress);
    if (result.changed) {
        log(`[sync] Update complete: ${result.newCards} new cards added (${result.localCount} total)`);
    }
    return {
        changed: result.changed,
        apiCount: result.apiCount,
        localCount: result.localCount,
    };
}
/**
 * Append new cards to the existing database (used for on-demand fetch).
 * Downloads images for new cards. Returns the count of newly added cards.
 */
async function appendCardsToDatabase(newCards, onProgress) {
    const existingIds = new Set(loadCardsDatabase().map((c) => c.importId));
    const toAdd = newCards.filter((c) => !existingIds.has(c.importId));
    // Always download images for ALL requested cards (new or existing but missing image)
    await downloadImagesForCards(newCards, onProgress);
    // Merge new card data into DB
    if (toAdd.length > 0) {
        const merged = mergeCardsToDatabase(toAdd);
        if (onProgress) {
            onProgress(`[sync] Added ${toAdd.length} new cards (${merged.length} total)`);
        }
    }
    return newCards.length;
}
//# sourceMappingURL=sync.js.map