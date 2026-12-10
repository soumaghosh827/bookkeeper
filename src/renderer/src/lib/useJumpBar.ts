import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Jump bar behaviour for the import review screens.
 * Sections are elements with class "imp-sec" and an id, inside the same ".import" as the bar.
 * Attach navRef to the <nav className="imp-jump">. Master and Transactions can both be open
 * at once, so every lookup stays inside this screen's own ".import".
 */
export function useJumpBar(firstId = "") {
  const navRef = useRef<HTMLElement>(null);
  const [activeSec, setActiveSec] = useState("");
  const jumping = useRef(false); // while a chip click scrolls, the click decides
  const flashStop = useRef<() => void>();
  useEffect(() => () => flashStop.current?.(), []);

  // this screen's bar and root; null while the bar is not on screen (no bar, or another tab is showing)
  const scope = useCallback(() => {
    const nav = navRef.current;
    if (!nav || nav.getClientRects().length === 0) return null;
    const root = nav.closest<HTMLElement>(".import") ?? document.body;
    return { nav, root };
  }, []);

  useEffect(() => {
    let raf = 0;
    const update = (e: Event) => {
      if (jumping.current) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const s = scope();
        if (!s) return;
        const secs = [
          ...s.root.querySelectorAll<HTMLElement>(".imp-sec[id]"),
        ];
        if (!secs.length) return;
        const line = s.nav.getBoundingClientRect().bottom + 24;
        const t = e.target as HTMLElement;
        const atEnd =
          !!t.scrollHeight && t.scrollTop + t.clientHeight >= t.scrollHeight - 2;
        let cur = secs[0];
        for (const sec of secs)
          if (sec.getBoundingClientRect().top <= line) cur = sec;
        setActiveSec((atEnd ? secs[secs.length - 1] : cur).id);
      });
    };
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("scroll", update, true);
      cancelAnimationFrame(raf);
    };
  }, [scope]);

  const jumpTo = useCallback(
    (id: string) => {
      const s = scope();
      if (!s) return;
      const el = s.root.querySelector<HTMLElement>(`[id="${id}"]`);
      if (!el) return;
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      flashStop.current?.(); // clears any earlier jump
      jumping.current = true;
      setActiveSec(id);
      // land the section just below the pinned chips row, measured, not guessed
      const pinnedTop = parseFloat(getComputedStyle(s.nav).top);
      if (Number.isFinite(pinnedTop))
        el.style.scrollMarginTop = `${pinnedTop + s.nav.offsetHeight + 20}px`;
      el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
      let wait = 0;
      let hide = 0;
      const show = () => {
        jumping.current = false;
        window.removeEventListener("scroll", quiet, true);
        void el.offsetWidth; // lets the same chip restart the flash
        el.classList.add("imp-flash");
        hide = window.setTimeout(() => el.classList.remove("imp-flash"), 1200);
      };
      // flash only after the page has stopped scrolling
      const arm = (ms: number) => {
        window.clearTimeout(wait);
        wait = window.setTimeout(show, ms);
      };
      const quiet = () => arm(150);
      window.addEventListener("scroll", quiet, true);
      arm(200); // covers a jump that needs no scrolling
      flashStop.current = () => {
        jumping.current = false;
        window.removeEventListener("scroll", quiet, true);
        window.clearTimeout(wait);
        window.clearTimeout(hide);
        el.classList.remove("imp-flash");
      };
    },
    [scope],
  );

  return { active: activeSec || firstId, jumpTo, navRef };
}