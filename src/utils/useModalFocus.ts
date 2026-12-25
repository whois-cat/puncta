import { useEffect, useRef, useState, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keyboard focus for a modal that is mounted only while open: moves inside, stays inside on Tab,
 * and returns to where it was on close. Give the element `tabIndex={-1}`.
 */
export function useModalFocus<T extends HTMLElement>(): RefObject<T> {
  const ref = useRef<T>(null);
  const [openedFrom] = useState(() => document.activeElement);

  useEffect(() => {
    const modal = ref.current;
    if (!modal) return;
    if (!modal.contains(document.activeElement)) modal.focus({ preventScroll: true });

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Tab') return;
      const items = Array.from(modal.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.getClientRects().length > 0
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = active === modal || !modal.contains(active);
      if (ev.shiftKey && (outside || active === first)) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && (outside || active === last)) {
        ev.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      // Leave focus alone if something else, like search, has already taken it
      const active = document.activeElement;
      const isFree = !active || active === document.body || modal.contains(active);
      if (isFree && openedFrom instanceof HTMLElement && openedFrom.isConnected) {
        openedFrom.focus({ preventScroll: true });
      }
    };
  }, [openedFrom]);

  return ref;
}
