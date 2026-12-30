<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

const props = defineProps<{ source: string }>();
const host = ref<HTMLElement | null>(null);
let table: DataTable | undefined;
let cancelled = false;

onMounted(async () => {
  if (!host.value) return;
  const { source } = props;
  const created = await createDataTable({
    container: host.value,
    source,
  });
  if (cancelled) {
    // The page was left while the table was loading.
    await created.destroy();
    return;
  }
  table = created;
  // `source` changed while the table was loading.
  if (props.source !== source) await created.loadData(props.source);
});

watch(
  () => props.source,
  async (next) => {
    if (table && !table.isDestroyed()) await table.loadData(next);
  },
);

onBeforeUnmount(async () => {
  cancelled = true;
  if (table && !table.isDestroyed()) await table.destroy();
});
</script>

<template>
  <div ref="host" style="height: 600px" />
</template>
