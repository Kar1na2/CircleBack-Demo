"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

/** One short confirmation at a time ("Sent to CRM (mock)"), bottom right above the footer, clear of the cards. */
const ToastContext = createContext<(message: string, tone?: "ok" | "error") => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; tone: "ok" | "error"; n: number } | null>(null);
  const show = useCallback((message: string, tone: "ok" | "error" = "ok") => {
    setToast((t) => ({ message, tone, n: (t?.n ?? 0) + 1 }));
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && (
        <div
          key={toast.n}
          role="status"
          data-toast={toast.tone}
          className={`pointer-events-none fixed right-6 bottom-12 z-50 flex items-center gap-2 rounded-lg px-4 py-2 text-[13.5px] font-medium shadow-lg ${
            toast.tone === "ok" ? "bg-slate-900 text-white" : "bg-red-700 text-white"
          }`}
        >
          {toast.tone === "ok" && (
            <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-accent-300">
              <path d="M6.2 11.4 2.8 8l1.1-1.1 2.3 2.3 5.9-5.9L13.2 4.4z" />
            </svg>
          )}
          {toast.message}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
