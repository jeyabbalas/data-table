[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / BrushCapable

# Interface: BrushCapable

Defined in: [visualizations/InteractionManager.ts:27](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/visualizations/InteractionManager.ts#L27)

Capability marker — visualizations that expose `clearBrush()` for
brush-style range selection. Combined with [SelectionCapable](SelectionCapable.md) into
[InteractiveVisualization](../type-aliases/InteractiveVisualization.md); subclass implementers picking one or both
capabilities should reference this from their `implements` clause.

## Methods

### clearBrush()

> **clearBrush**(): `void`

Defined in: [visualizations/InteractionManager.ts:28](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/visualizations/InteractionManager.ts#L28)

#### Returns

`void`
