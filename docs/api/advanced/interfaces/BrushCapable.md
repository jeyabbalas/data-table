[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / BrushCapable

# Interface: BrushCapable

Defined in: [visualizations/InteractionManager.ts:32](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/visualizations/InteractionManager.ts#L32)

Capability marker — visualizations that expose `clearBrush()` for
brush-style range selection. Combined with [SelectionCapable](SelectionCapable.md) into
[InteractiveVisualization](../type-aliases/InteractiveVisualization.md); subclass implementers picking one or both
capabilities should reference this from their `implements` clause.

## Methods

### clearBrush()

> **clearBrush**(): `void`

Defined in: [visualizations/InteractionManager.ts:33](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/visualizations/InteractionManager.ts#L33)

#### Returns

`void`
