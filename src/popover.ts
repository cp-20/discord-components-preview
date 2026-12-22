import { useLayoutEffect, useRef, useState } from "preact/hooks";

/** Open state for a menu under its trigger: closes on outside press or Escape, and flips to the right edge when it would be cut off */
export function usePopover() {
  const [open, setOpen] = useState(false);
  const [alignEnd, setAlignEnd] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !wrap.current || !pop.current) return setAlignEnd(false);
    const bounds = wrap.current.closest(".dc")?.getBoundingClientRect();
    setAlignEnd(!!bounds && wrap.current.getBoundingClientRect().left + pop.current.offsetWidth > bounds.right - 8);
  }, [open]);

  // Layout effect, so a key pressed right after opening is not missed
  useLayoutEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      wrap.current?.querySelector("button")?.focus();
    };
    addEventListener("pointerdown", onDown);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", onDown);
      removeEventListener("keydown", onKey);
    };
  }, [open]);

  return { open, setOpen, wrap, pop, alignEnd };
}
