import { Context, Schema } from 'koishi';
export declare const name = "koishi-plugin-kardsman";
export declare const usage = "\n\u53D1\u9001\u5305\u542B KARDS \u5361\u7EC4\u4EE3\u7801\u7684\u6D88\u606F\uFF0C\u673A\u5668\u4EBA\u4F1A\u81EA\u52A8\u89E3\u6790\u5E76\u751F\u6210\u5361\u7EC4\u9884\u89C8\u56FE\u3002\n\n\u53D1\u9001 `kards` \u6307\u4EE4\u53EF\u4EE5\u4E0A\u4F20\u4F60\u7684\u4E13\u5C5E\u603B\u90E8\u5361\u9762\uFF0C\u8BA9\u4F60\u7684\u5361\u7EC4\u9884\u89C8\u4E0E\u4F17\u4E0D\u540C\u3002\n\n\u53D1\u9001 `kards \u684C\u9762` \u6307\u4EE4\u53EF\u4EE5\u4E0A\u4F20\u81EA\u5B9A\u4E49\u684C\u9762\u80CC\u666F\uFF0C\u4E0A\u4F20\u540E\u53EF\u5728\u4E0B\u65B9\u914D\u7F6E\u4E2D\u9009\u62E9\u3002\n\n> \u26A0\uFE0F \u521D\u6B21\u4F7F\u7528\u6216\u66F4\u65B0\u63D2\u4EF6\u540E\uFF0C\u9700\u8981\u4E0B\u8F7D\u5361\u9762\u56FE\u5E93\uFF081600+ \u5F20\uFF09\uFF0C\u8017\u65F6\u8F83\u957F\uFF0C\u8BF7\u8010\u5FC3\u7B49\u5F85\u3002\n";
export interface Config {
    checkIntervalHours: number;
    tablecloth: string;
}
export declare const Config: Schema<Config>;
export declare function apply(ctx: Context, config: Config): void;
declare const _default: {
    apply: typeof apply;
    name: string;
    Config: Schema<Config>;
    usage: string;
};
export default _default;
