"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { EvidenceRef } from "@/lib/perspectives/types";

/**
 * Links evidence chips to the transcript. A chip click sets the focused quote; the transcript panel scrolls
 * to `seg-<idx>`, flashes the exact quoted span, then leaves a subtle marker on it. `nonce` makes a second
 * click on the same chip replay the flash.
 */

export interface EvidenceFocusState {
  segment: number;
  quote: string;
  nonce: number;
}

interface EvidenceFocusValue {
  focus: EvidenceFocusState | null;
  focusEvidence: (ref: Pick<EvidenceRef, "segment" | "quote">) => void;
}

const EvidenceFocusContext = createContext<EvidenceFocusValue>({ focus: null, focusEvidence: () => {} });

export function EvidenceFocusProvider({
  children,
  onFocus,
}: {
  children: ReactNode;
  /** Called in the same event as the focus change (the compare page opens its transcript drawer here). */
  onFocus?: () => void;
}) {
  const [focus, setFocus] = useState<EvidenceFocusState | null>(null);
  const nonce = useRef(0);
  const focusEvidence = useCallback(
    (ref: Pick<EvidenceRef, "segment" | "quote">) => {
      nonce.current += 1;
      setFocus({ segment: ref.segment, quote: ref.quote, nonce: nonce.current });
      onFocus?.();
    },
    [onFocus],
  );
  const value = useMemo(() => ({ focus, focusEvidence }), [focus, focusEvidence]);
  return <EvidenceFocusContext.Provider value={value}>{children}</EvidenceFocusContext.Provider>;
}

export function useEvidenceFocus(): EvidenceFocusValue {
  return useContext(EvidenceFocusContext);
}
