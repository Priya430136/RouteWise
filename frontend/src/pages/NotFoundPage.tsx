import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="max-w-lg py-12 space-y-4">
      <p className="font-mono text-xs text-slate-500">404</p>
      <h1 className="text-2xl font-bold text-navy-900">Page not found</h1>
      <p className="text-sm text-slate-600">
        The route you requested does not exist in RouteWise.
      </p>
      <div className="pt-2">
        <Link
          to="/"
          className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white bg-navy-900 rounded-lg hover:bg-navy-800 transition-colors"
        >
          Back to Route Planner
        </Link>
      </div>
    </div>
  );
}
