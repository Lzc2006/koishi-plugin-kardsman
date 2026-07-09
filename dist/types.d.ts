/** Card data structure matching cards.json entries */
export interface Card {
    /** 2-character deck code used in KardsDeckBuilder %% format (maps to GraphQL importId) */
    id: string;
    /** Chinese card name */
    name: string;
    /** Rarity: Standard, Limited, Elite, Special, Spawn */
    rarity: string;
    /** Card description / effect text (Chinese) */
    description: string;
    /** Image URL or local path — populated by sync */
    image: string;
    /** Faction/nation name in English (e.g. "Germany", "Soviet") */
    faction: string;
    /** Card type: Unit, Order, Countermeasure */
    type: string;
    /** Kredit cost */
    kredits: number;
    /** Expansion set name */
    set: string;
    /** Canonical importId from the KARDS GraphQL API (same as id for deck codes) */
    importId: string;
}
/** Sync state persisted in config.json */
export interface SyncConfig {
    lastSyncTime: string | null;
    lastTotalCount: number;
    checkIntervalHours: number;
    autoSyncOnMismatch: boolean;
    autoFetchMissingCards: boolean;
}
/** Full plugin config */
export interface PluginConfig {
    fillerCard: string | null;
    userFillers: Record<string, string>;
    missingCards: Record<string, string>;
    cardCorrections: Record<string, string>;
    sync: SyncConfig;
}
/** Upload state for image-upload commands */
export interface UploadState {
    mode: 'filler' | 'missing' | 'correction' | 'tablecloth';
    userId: string;
    cardName?: string;
    timeout: ReturnType<typeof setTimeout>;
}
/** GraphQL response types */
export interface GraphQLCardNode {
    id: string;
    cardId: string;
    importId: string;
    json: {
        title: Record<string, string>;
        description?: Record<string, string>;
        image: string;
        rarity?: string;
        nation?: number;
        faction?: string;
        type?: string;
        kredits?: number;
        set?: string;
    };
    imageUrl: string;
    thumbUrl: string;
}
export interface GraphQLCardsResponse {
    data?: {
        cards?: {
            pageInfo: {
                count: number;
                hasNextPage: boolean;
            };
            edges: Array<{
                node: GraphQLCardNode;
            }>;
        };
    };
}
/** Decoded deck from KardsDeckBuilder format */
export interface DecodedDeck {
    countries: [string, string];
    deckList: string[];
    version: number;
}
