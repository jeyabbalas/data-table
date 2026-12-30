'use client';

import { useEffect, useRef } from 'react';
import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

export function DataTableView({ source }: { source: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hostRef.current) return;
    let cancelled = false;
    let instance: DataTable | undefined;

    void createDataTable({
      container: hostRef.current,
      source,
    })
      .then((t) => {
        if (cancelled) {
          void t.destroy();
          return;
        }
        instance = t;
      })
      .catch((error: unknown) => {
        // A table that could not start has removed itself; report it.
        if (!cancelled) console.error(error);
      });

    return () => {
      cancelled = true;
      if (instance && !instance.isDestroyed()) void instance.destroy();
    };
  }, [source]);

  return <div ref={hostRef} style={{ height: 600 }} />;
}
