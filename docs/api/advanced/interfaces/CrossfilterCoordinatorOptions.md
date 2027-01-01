[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / CrossfilterCoordinatorOptions

# Interface: CrossfilterCoordinatorOptions

Defined in: [visualizations/CrossfilterCoordinator.ts:47](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/CrossfilterCoordinator.ts#L47)

Optional hooks the facade can pass into the coordinator. `onFilterCycleComplete`
fires for a filter cycle as soon as its async row-count query has settled,
unless a newer cycle has started by then — that's the contract the public
`filterChange` event relies on so its `filteredRowCount` payload is never
stale. It does not wait for the charts' refetches, which run alongside the
count and can take seconds longer on a large table.

`onFilterCycleFailed` fires instead when the row-count query failed: the
count is not known, and `state.filteredRows` is 0. Without it,
`onFilterCycleComplete` fires then too.

## Properties

### onFilterCycleComplete?

> `optional` **onFilterCycleComplete?**: (`filters`) => `void`

Defined in: [visualizations/CrossfilterCoordinator.ts:48](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/CrossfilterCoordinator.ts#L48)

#### Parameters

##### filters

[`Filter`](../../index/type-aliases/Filter.md)[]

#### Returns

`void`

***

### onFilterCycleFailed?

> `optional` **onFilterCycleFailed?**: (`filters`, `error`) => `void`

Defined in: [visualizations/CrossfilterCoordinator.ts:49](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/CrossfilterCoordinator.ts#L49)

#### Parameters

##### filters

[`Filter`](../../index/type-aliases/Filter.md)[]

##### error

`unknown`

#### Returns

`void`
