/** Shown when SWR's background refresh fails. The server-rendered data stays on screen; nothing is faked. */
export function RefreshNotice({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : "unknown error";
  return (
    <p
      role="status"
      data-refresh-error=""
      className="shrink-0 border-b border-amber-200 bg-amber-50 px-6 py-1 text-[12.5px] text-amber-900"
    >
      Couldn&apos;t refresh from the API ({message}). Showing the data the server rendered.
    </p>
  );
}
