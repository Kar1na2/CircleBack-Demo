import type { Metadata } from "next";
import { AppBar } from "@/components/AppBar";
import { HonestyFooter } from "@/components/HonestyFooter";
import "./globals.css";

export const metadata: Metadata = {
  title: "Follow-through",
  description: "After-meeting signals, one view per attendee, every item backed by a transcript quote.",
};

/** A full-height app frame: each page scrolls inside `main`, so the honesty footer is always on screen. */
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex h-full flex-col overflow-hidden bg-slate-50 text-slate-900">
        <AppBar />
        <main className="min-h-0 flex-1">{children}</main>
        <HonestyFooter />
      </body>
    </html>
  );
}
