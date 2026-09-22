export function recordPage(value: unknown): number { const n=Number(value); return Number.isSafeInteger(n) && n>0 ? Math.min(n,100000) : 1; }
