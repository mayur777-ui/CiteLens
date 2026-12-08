"use client";

import { motion } from "framer-motion";

/**
 * Paints citation rectangles over a rendered PDF page using Archival Highlighter Yellow.
 */
export function HighlightOverlay({
  rects,
  width,
  height,
  nonce,
}: {
  rects: number[][];
  width: number;
  height: number;
  nonce: number;
}) {
  if (!rects.length || !width || !height) return null;

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[4px]"
      aria-hidden="true"
    >
      {rects.map(([x0, top, x1, bottom], index) => {
        const left = x0 * width;
        const boxTop = top * height;
        const boxWidth = (x1 - x0) * width;
        const boxHeight = (bottom - top) * height;

        return (
          <motion.span
            key={`${nonce}-${index}`}
            initial={{ opacity: 0, scaleX: 0.9 }}
            animate={{ opacity: 1, scaleX: 1 }}
            transition={{
              delay: index * 0.025,
              duration: 0.24,
              ease: [0.16, 1, 0.3, 1],
            }}
            style={{
              position: "absolute",
              left: left - 1.5,
              top: boxTop - 1.5,
              width: boxWidth + 3,
              height: boxHeight + 3,
              transformOrigin: "left center",
              background: "var(--highlight)",
              boxShadow: "0 0 0 1px var(--highlight-active)",
              borderRadius: 2,
              mixBlendMode: "multiply",
            }}
          />
        );
      })}
    </div>
  );
}
