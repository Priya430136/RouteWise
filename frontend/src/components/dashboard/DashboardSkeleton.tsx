export function DashboardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Analyzing routes and checkpoint forecasts"
      className="space-y-6 animate-pulse"
    >
      {/* Recommendation Banner Skeleton */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-2.5 flex-1">
            <div className="h-3.5 w-48 bg-slate-200 rounded" />
            <div className="h-6 w-72 bg-slate-200 rounded" />
            <div className="h-4 w-full max-w-xl bg-slate-100 rounded" />
          </div>
          <div className="grid grid-cols-4 gap-6 w-full xl:w-96">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="space-y-2">
                <div className="h-3 w-12 bg-slate-100 rounded" />
                <div className="h-5 w-16 bg-slate-200 rounded" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Route Comparison Cards Skeleton */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {[0, 1, 2].map((card) => (
          <div
            key={card}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="h-3.5 w-24 bg-slate-200 rounded" />
              <div className="h-3.5 w-20 bg-slate-200 rounded" />
            </div>
            <div className="h-5 w-44 bg-slate-200 rounded" />
            <div className="grid grid-cols-3 gap-3 py-3 border-y border-slate-100">
              {[0, 1, 2].map((cell) => (
                <div key={cell} className="space-y-1.5">
                  <div className="h-3 w-12 bg-slate-100 rounded" />
                  <div className="h-4 w-16 bg-slate-200 rounded" />
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[0, 1, 2, 3].map((cell) => (
                <div key={cell} className="h-4 bg-slate-100 rounded" />
              ))}
            </div>
            <div className="h-2 w-full bg-slate-200 rounded-full" />
          </div>
        ))}
      </div>

      {/* Map + Weather Summary Skeleton */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-100 space-y-2">
          <div className="h-4 w-44 bg-slate-200 rounded" />
          <div className="h-3 w-72 bg-slate-100 rounded" />
        </div>
        <div className="h-[380px] bg-slate-100" />
      </div>

      {/* Table Skeleton */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-100 space-y-2">
          <div className="h-4 w-56 bg-slate-200 rounded" />
          <div className="h-3 w-80 bg-slate-100 rounded" />
        </div>
        <div className="divide-y divide-slate-100">
          {[0, 1, 2, 3, 4].map((row) => (
            <div key={row} className="px-5 py-4 flex items-center justify-between gap-4">
              <div className="h-4 w-20 bg-slate-200 rounded" />
              <div className="h-4 w-28 bg-slate-100 rounded" />
              <div className="h-4 w-16 bg-slate-100 rounded" />
              <div className="h-4 w-16 bg-slate-100 rounded" />
              <div className="h-4 w-36 bg-slate-200 rounded" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
