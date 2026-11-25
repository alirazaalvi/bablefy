import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Wraps a horizontally scrolling strip and fades the edge that has more content, so hidden items are discoverable. */
export function ScrollFade({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  useEffect(() => {
    const scroller = box.current?.firstElementChild as HTMLElement | null;
    if (!scroller) return;
    const update = () =>
      setEdge({
        left: scroller.scrollLeft > 1,
        right: scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1,
      });
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    ro?.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", update);
      ro?.disconnect();
    };
  }, []);
  const fade = "pointer-events-none absolute inset-y-0 w-8 from-card to-transparent";
  return (
    <div ref={box} className={cn("relative", className)}>
      {children}
      {edge.left && (
        <span aria-hidden data-fade="left" className={cn(fade, "left-0 bg-gradient-to-r")} />
      )}
      {edge.right && (
        <span aria-hidden data-fade="right" className={cn(fade, "right-0 bg-gradient-to-l")} />
      )}
    </div>
  );
}
