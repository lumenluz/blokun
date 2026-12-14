import { availableParallelism } from 'node:os';

process.env.UV_THREADPOOL_SIZE ??= String(Math.min(128, Math.max(4, availableParallelism())));
await import('./minerador.mjs');
