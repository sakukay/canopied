export default function LoadingPage() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="min-h-dvh bg-[var(--bg)] px-5 py-8"
    >
      <div className="mx-auto grid max-w-[1120px] gap-6">
        <div className="flex items-center justify-between gap-4">
          <div className="sk h-10 w-36 rounded-full" />
          <div className="flex gap-2">
            <div className="sk h-9 w-24 rounded-full" />
            <div className="sk h-9 w-24 rounded-full" />
          </div>
        </div>

        <div className="panel grid gap-4 p-7">
          <div className="sk h-6 w-48 rounded-full" />
          <div className="sk h-12 w-3/4 rounded-[14px]" />
          <div className="sk h-5 w-1/2 rounded-[10px]" />
          <div className="grid gap-3 pt-2 sm:grid-cols-3">
            <div className="sk h-28 rounded-[16px]" />
            <div className="sk h-28 rounded-[16px]" />
            <div className="sk h-28 rounded-[16px]" />
          </div>
        </div>
      </div>
    </div>
  );
}
