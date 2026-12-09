"use client";

import { useLayoutEffect, useRef, useState } from "react";

/**
 * The CSS width of a chart's container, measured (and re-measured on resize) so the SVG can use a
 * viewBox as wide as the container: 1 SVG unit = 1 CSS px and 11px text stays 11px. null until
 * the first measurement; `enabled` false skips observing (the ref element is not rendered).
 */
export function useChartWidth<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const measure = () =>
      setWidth(Math.max(160, Math.floor(el.getBoundingClientRect().width)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled]);
  return [ref, width] as const;
}
