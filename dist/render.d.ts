import { Card } from './types';
export declare function ensureOutputDir(): Promise<string>;
export declare function fetchImageToBuffer(src: string | null | undefined): Promise<Buffer | null>;
/** Try to find a local card image from data/kards/kards_cn by name or fuzzy match */
export declare function findLocalCardImageByName(name: string | null | undefined): string | null;
export declare function renderCard(card: Card): Promise<string>;
export declare function renderDeck(cards: Card[], title: string, fillerCard?: Card, userId?: string, customBgPath?: string): Promise<string>;
