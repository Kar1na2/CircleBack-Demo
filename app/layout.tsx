import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Follow-through",
  description: "After-meeting signals, one view per attendee, every item backed by a transcript quote.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-white text-slate-900">
        <div className="flex-1">{children}</div>
        <footer className="border-t border-slate-200 px-6 py-3 text-xs text-slate-500">
          Unofficial prototype · not affiliated with Circleback · meetings are scripted · payloads follow
          Circleback&apos;s documented webhook schema · extraction runs on a live LLM (cached) · CRM and
          tracker are mocks
        </footer>
      </body>
    </html>
  );
}
