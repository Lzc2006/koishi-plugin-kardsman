import { Card, SyncConfig } from './types';
/**
 * Fetch all cards from the KARDS GraphQL API.
 * Uses unfiltered query with first:100 for fast pagination (~17 requests for 1600+ cards).
 */
export declare function fetchAllCards(onProgress?: (msg: string) => void): Promise<Card[]>;
/**
 * Lightweight query: get total card count from the API.
 * Sends a single unfiltered query and reads pageInfo.count.
 */
export declare function fetchTotalCardCount(): Promise<number>;
/**
 * Fetch specific cards by their importIds (on-demand for missing deck-code cards).
 * API doesn't support filtering by importId, so we do a full fetch + local filter.
 * Cost: ~17 API requests regardless of how many cards are missing.
 */
export declare function fetchCardsByImportIds(importIds: string[]): Promise<Card[]>;
/**
 * Lightweight: fetch only importIds from the API (no json/image fields).
 * Used for fast incremental diff. ~17 requests but minimal payload.
 */
export declare function fetchAllImportIds(onProgress?: (msg: string) => void): Promise<Set<string>>;
/**
 * Fetch full card data for a batch of importIds.
 * Does one full API fetch + local filter (API can't filter by importId directly).
 */
export declare function fetchCardsByImportIdsBatch(importIds: string[], onProgress?: (msg: string) => void): Promise<Card[]>;
/** Load existing cards from cards.json */
export declare function loadCardsDatabase(): Card[];
/** Save cards to cards.json */
export declare function saveCardsDatabase(cards: Card[]): void;
/**
 * FULL sync: fetch all cards from API, skip existing ones, merge new ones.
 * Use for initial setup or manual `kards.sync --full`.
 * Does NOT re-download images for existing cards.
 */
export declare function syncCardDatabase(onProgress?: (msg: string) => void): Promise<{
    cards: Card[];
    downloaded: number;
    total: number;
    newCards: number;
}>;
/**
 * Download missing images for existing cards.
 * Mixed strategy: ≤50 missing → fetch individual card URLs; >50 → full API fetch.
 * Used on fresh npm installs where cards.json exists but images don't.
 */
export declare function ensureImagesExist(onProgress?: (msg: string) => void): Promise<number>;
/**
 * INCREMENTAL sync:
 * 1. Fetch total count from API → if same as local, skip
 * 2. If different, scan all importIds from API (lightweight)
 * 3. Diff with local → only fetch full data + images for NEW cards
 * 4. Append new cards to cards.json
 *
 * Falls back to full sync if local database is empty.
 */
export declare function incrementalSync(config: SyncConfig, onProgress?: (msg: string) => void): Promise<{
    changed: boolean;
    apiCount: number;
    localCount: number;
    newCards: number;
    downloaded: number;
}>;
/**
 * Check the API's current card count vs our stored count.
 * If they differ, runs incremental sync (only fetch new cards).
 */
export declare function checkAndUpdateIfNeeded(config: SyncConfig, onProgress?: (msg: string) => void): Promise<{
    changed: boolean;
    apiCount: number;
    localCount: number;
}>;
/**
 * Append new cards to the existing database (used for on-demand fetch).
 * Downloads images for new cards. Returns the count of newly added cards.
 */
export declare function appendCardsToDatabase(newCards: Card[], onProgress?: (msg: string) => void): Promise<number>;
