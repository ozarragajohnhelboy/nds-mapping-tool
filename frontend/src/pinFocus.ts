import { useEffect, useState } from "react";

/**
 * The active pin (DEV-377): the one location being configured. Its card in
 * Location details is lit up in the pin's own study colour and every other
 * card in the list fades back, so the one being worked on stands out; on the
 * map it wears the picked-out border, and the other pins are left exactly as
 * they are.
 *
 * It is the map's pick — the pin a marker click picks out — reached from the
 * list as well now: a click on a pin's card, or into one of its fields, picks
 * that pin too. So nothing new lets go of it. Esc, a click on bare map, picking
 * something else, or the pin being deleted drop it, as they always dropped the
 * pick.
 *
 * Display only. Nothing here reaches the document: no pin's colour, no
 * visibility setting, nothing the export writes. And it is not the ticks —
 * those belong to the bulk actions and are set by their checkboxes alone.
 */

/**
 * Whether a click or focus that landed on `target`, inside a pin's card, makes
 * that pin the active one.
 *
 * Anything in the card does — the card itself, its fields, the controls that
 * edit it — except what is marked `data-card-control`: the bulk-selection tick
 * and the delete button, which act on the pin from outside the editing rather
 * than open it. The tick in particular stays its own thing, so ticking pins for
 * the bulk actions never moves the focus between them.
 */
export function activatesPin(target: EventTarget | null): boolean {
  return !(target instanceof Element && target.closest("[data-card-control]"));
}

/** Length of the .is-activating pulse in styles.css. */
export const ACTIVATION_PULSE_MS = 750;

/**
 * True for a moment each time a card becomes the active one, while
 * styles.css plays its pulse (.is-activating).
 *
 * A class of its own rather than an animation on .is-active: the card's flash,
 * renumber pulse and drag glow are box-shadow animations too, and one set on
 * .is-active would hold them off for as long as the card stayed active rather
 * than just for the pulse.
 */
export function useActivationPulse(active: boolean): boolean {
  const [pulsing, setPulsing] = useState(false);
  useEffect(() => {
    if (!active) return;
    setPulsing(true);
    const timer = window.setTimeout(() => setPulsing(false), ACTIVATION_PULSE_MS);
    return () => {
      window.clearTimeout(timer);
      setPulsing(false);
    };
  }, [active]);
  return pulsing;
}
