[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / defaultVisualizationRegistry

# Variable: defaultVisualizationRegistry

> `const` **defaultVisualizationRegistry**: [`VisualizationRegistry`](../classes/VisualizationRegistry.md)

Defined in: [visualizations/VisualizationRegistry.ts:253](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/VisualizationRegistry.ts#L253)

Shared module-scoped registry: the one a table uses when
`createDataTable()` gets no `visualizationRegistry`. A registration on it
reaches every such table on the page.
