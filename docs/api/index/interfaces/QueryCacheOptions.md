[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / QueryCacheOptions

# Interface: QueryCacheOptions

Defined in: [data/QueryCache.ts:17](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/QueryCache.ts#L17)

Tuning knobs for the per-bridge query result cache. Pass via
[WorkerBridgeOptions.cache](WorkerBridgeOptions.md#cache) (a `Partial<QueryCacheOptions>`) to
override either the LRU size or the TTL while keeping the other default.
Set `maxEntries: 0` to disable caching entirely.

## Properties

### maxEntries

> **maxEntries**: `number`

Defined in: [data/QueryCache.ts:19](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/QueryCache.ts#L19)

Maximum number of cached query results. Set to 0 to disable caching. Default: 100

***

### ttlMs

> **ttlMs**: `number`

Defined in: [data/QueryCache.ts:26](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/QueryCache.ts#L26)

Time-to-live in milliseconds for each cached entry. Default: 30000 (30 s),
and 1800000 (30 min) for what the built-in header charts read. Those read
only the table, and a change to it empties the cache; any other query may
read what changes unseen, such as a file at a URL or the time of day.
