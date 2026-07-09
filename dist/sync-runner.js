"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Standalone sync runner — run via `npm run sync` or `ts-node src/sync-runner.ts`
 *
 * Default: incremental sync (only fetches new/changed cards)
 * --full:   full resync (fetches all cards, overwrites cards.json)
 */
const sync_1 = require("./sync");
const path_1 = __importDefault(require("path"));
async function main() {
    console.log('=== KARDS Card Sync Runner ===\n');
    const existing = (0, sync_1.loadCardsDatabase)();
    console.log(`Current local cards: ${existing.length}`);
    const apiCount = await (0, sync_1.fetchTotalCardCount)();
    console.log(`API total cards: ${apiCount}\n`);
    const fullSync = process.argv.includes('--full');
    if (fullSync) {
        console.log('Mode: FULL sync (--full flag)\n');
        const result = await (0, sync_1.syncCardDatabase)((msg) => {
            if (msg.includes('Downloaded') || msg.includes('Fetched') || msg.includes('Saved') || msg.includes('Images:')) {
                console.log(`  ${msg}`);
            }
        });
        console.log(`\n=== Full Sync Complete ===`);
        console.log(`Total cards: ${result.total}`);
        console.log(`Images downloaded: ${result.downloaded}`);
    }
    else {
        if (apiCount === existing.length && existing.length > 0) {
            console.log('Card counts match — nothing to sync.');
            console.log('Use --full to force a full resync.');
            return;
        }
        console.log(`Mode: INCREMENTAL sync (${existing.length} → ${apiCount} cards)\n`);
        const config = {
            lastSyncTime: new Date().toISOString(),
            lastTotalCount: existing.length,
            checkIntervalHours: 24,
            autoSyncOnMismatch: true,
            autoFetchMissingCards: true,
        };
        const result = await (0, sync_1.incrementalSync)(config, (msg) => {
            if (msg.includes('Downloaded') || msg.includes('Fetched') || msg.includes('scan') || msg.includes('new card') || msg.includes('Merged')) {
                console.log(`  ${msg}`);
            }
        });
        console.log(`\n=== Incremental Sync Complete ===`);
        console.log(`New cards added: ${result.newCards}`);
        console.log(`Images downloaded: ${result.downloaded}`);
        console.log(`Local total: ${result.localCount} (API: ${result.apiCount})`);
    }
    console.log(`Database: ${path_1.default.join(__dirname, '..', 'data', 'cards.json')}`);
}
main().catch((e) => {
    console.error('Sync failed:', e);
    process.exit(1);
});
//# sourceMappingURL=sync-runner.js.map