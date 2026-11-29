/** A server-side failure to build a page (no cached extraction, a role problem, …), shown instead of guessing. */
export function ErrorPanel({ status, message }: { status: number; message: string }) {
  return (
    <div className="mx-auto mt-10 max-w-xl rounded-lg border border-slate-200 bg-white p-5" role="alert">
      <p className="text-[12.5px] font-medium text-slate-500">Error {status}</p>
      <p className="mt-1 text-[14px] text-slate-800">{message}</p>
    </div>
  );
}
