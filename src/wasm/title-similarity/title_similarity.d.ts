/* tslint:disable */
/* eslint-disable */

/**
 * Stateful pre-normalized title index for repeated queries against the same catalog in WASM.
 */
export class ScoreTitleSimilarityBatch {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    static fromJoined(joined_titles: string, ends: Uint32Array | number[]): ScoreTitleSimilarityBatch;
    rank(query: string, min: number): Uint32Array;
    run(query: string): Float64Array;
}

export function levenshteinDistance(a: string, b: string): number;

export function normalizeSearchText(value: string): string;

export function scoreTitleSimilarity(query: string, title: string): number;

/**
 * Scores a query against many titles packed into one joined string + UTF-16 end offsets.
 * Crosses the JS<->WASM boundary only once per batch.
 */
export function scoreTitlesBatchJoined(query: string, joined_titles: string, ends: Uint32Array | number[]): Float64Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_scoretitlesimilaritybatch_free: (a: number, b: number) => void;
    readonly levenshteinDistance: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly normalizeSearchText: (a: number, b: number) => [number, number, number, number];
    readonly scoreTitleSimilarity: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly scoreTitlesBatchJoined: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly scoretitlesimilaritybatch_fromJoined: (a: number, b: number, c: number, d: number) => number;
    readonly scoretitlesimilaritybatch_rank: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly scoretitlesimilaritybatch_run: (a: number, b: number, c: number) => [number, number, number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
