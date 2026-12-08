"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * Draws `children` at `scale`, in a box the size of the scaled result, so
 * whatever measures the box (the corner drag, the court's column) gets the
 * size on screen.
 *
 * A transform, not CSS `zoom`: Safari holds zoomed text to its minimum font
 * size, so at the phone room's 64% and 55% the text stayed near full size
 * while the boxes shrank, and the court's labels spilled out of the card. A
 * transform scales text and box together in every browser; the outer box is
 * sized from the content's own (untransformed) layout size.
 */
export function Scaled({
  scale,
  children,
}: {
  scale: number | undefined;
  children: ReactNode;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el || scale === undefined) return;
    const measure = () =>
      setSize({ width: el.offsetWidth, height: el.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [scale]);

  if (scale === undefined) return <>{children}</>;
  return (
    <div
      style={{
        width: size ? size.width * scale : undefined,
        height: size ? size.height * scale : undefined,
        // Until measured, nothing on screen: no frame of the full size.
        visibility: size ? undefined : "hidden",
      }}
    >
      <div
        ref={innerRef}
        style={{
          width: "max-content",
          transform: `scale(${scale})`,
          transformOrigin: "top left",
        }}
      >
        {children}
      </div>
    </div>
  );
}
