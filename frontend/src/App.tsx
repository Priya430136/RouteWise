import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppLayout } from './components/layout/AppLayout';
import { NotFoundPage } from './pages/NotFoundPage';

const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const LiveMonitorPage = lazy(() =>
  import('./pages/LiveMonitorPage').then((m) => ({ default: m.LiveMonitorPage })),
);
const RiskRulesPage = lazy(() =>
  import('./pages/RiskRulesPage').then((m) => ({ default: m.RiskRulesPage })),
);
const RoutePlannerPage = lazy(() =>
  import('./pages/RoutePlannerPage').then((m) => ({ default: m.RoutePlannerPage })),
);
const SavedTripsPage = lazy(() =>
  import('./pages/SavedTripsPage').then((m) => ({ default: m.SavedTripsPage })),
);

function PageFallback() {
  return (
    <div className="min-h-[40vh] flex items-center justify-center text-sm text-slate-500">
      Loading page…
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route element={<AppLayout />}>
              <Route path="/dashboard" element={<RoutePlannerPage />} />
              <Route path="/monitor" element={<LiveMonitorPage />} />
              <Route path="/risk-rules" element={<RiskRulesPage />} />
              <Route path="/trips" element={<SavedTripsPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
