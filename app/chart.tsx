'use client';
import { useEffect, useRef } from 'react';
import type { ChartSpec } from '../src/chart.ts';

/** Renders a validated Vega-Lite spec. vega-embed is loaded on first use, so the page itself stays light. */
export function Chart({ spec }: { spec: ChartSpec }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let finalize: (() => void) | undefined;
    let cancelled = false;
    import('vega-embed').then(async ({ default: embed }) => {
      if (cancelled || !container.current) return;
      const sized = { width: 'container', autosize: { type: 'fit', contains: 'padding' }, ...spec } as ChartSpec;
      const result = await embed(container.current, sized, {
        actions: { export: true, source: true, compiled: false, editor: false },
      });
      finalize = result.finalize;
    });
    return () => {
      cancelled = true;
      finalize?.();
    };
  }, [spec]);

  return <div ref={container} className="w-full" />;
}
