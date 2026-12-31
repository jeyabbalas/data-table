<template>
  <div>
    <h1>Dashboard</h1>
    <ClientOnly>
      <DataTableView source="/data/trips.csv" />
      <template #fallback>
        <p>Loading table…</p>
      </template>
    </ClientOnly>
  </div>
</template>
