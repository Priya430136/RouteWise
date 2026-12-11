import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppLayout } from './components/layout/AppLayout';
import { LandingPage } from './pages/LandingPage';
import { LiveMonitorPage } from './pages/LiveMonitorPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RiskRulesPage } from './pages/RiskRulesPage';
import { RoutePlannerPage } from './pages/RoutePlannerPage';
import { SavedTripsPage } from './pages/SavedTripsPage';

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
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
      </BrowserRouter>
    </ErrorBoundary>
  );
}
