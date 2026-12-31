[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / BrushCapable

# Interface: BrushCapable

Defined in: [visualizations/InteractionManager.ts:32](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L32)

Capability marker — visualizations that expose `clearBrush()` for
brush-style range selection. Combined with [SelectionCapable](SelectionCapable.md) into
[InteractiveVisualization](../type-aliases/InteractiveVisualization.md); subclass implementers picking one or both
capabilities should reference this from their `implements` clause.

## Methods

### clearBrush()

> **clearBrush**(): `void`

Defined in: [visualizations/InteractionManager.ts:33](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L33)

#### Returns

`void`
