import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { Suspense, lazy, useLayoutEffect } from "react";
import { Spin } from "@douyinfe/semi-ui";
import SettingsContextProvider from "./context/SettingsContext";
import NotFound from "./pages/NotFound";
import MigrationBanner, { isLegacyHost } from "./components/MigrationBanner";
import { PlatformSessionProvider } from "./platform/session/PlatformSessionContext";
import {
  RequireAuthRoute,
  RootEntryRoute,
} from "./platform/routes/RouteGuards";

const Editor = lazy(() => import("./pages/Editor"));
const BugReport = lazy(() => import("./pages/BugReport"));
const Templates = lazy(() => import("./pages/Templates"));
const LandingPage = lazy(() => import("./pages/LandingPage"));
const AuthPortalPage = lazy(() => import("./platform/pages/AuthPortalPage"));
const DashboardLayout = lazy(() => import("./platform/pages/DashboardLayout"));

function RouteLoadingFallback() {
  return (
    <div
      className="h-full w-full flex items-center justify-center"
      style={{ backgroundColor: "var(--semi-color-bg-0)" }}
    >
      <Spin size="large" />
    </div>
  );
}

export default function App() {
  const routes = (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        <Route path="/" element={<RootEntryRoute />} />
        <Route path="/login" element={<AuthPortalPage />} />
        <Route path="/invite/:token" element={<AuthPortalPage />} />
        <Route
          path="/dashboard/*"
          element={
            <RequireAuthRoute>
              <DashboardLayout />
            </RequireAuthRoute>
          }
        />
        <Route
          path="/editor"
          element={
            <RequireAuthRoute allowShareToken>
              <Editor />
            </RequireAuthRoute>
          }
        />
        <Route
          path="/editor/diagrams/:id"
          element={
            <RequireAuthRoute allowShareToken>
              <Editor />
            </RequireAuthRoute>
          }
        />
        <Route
          path="/editor/templates/:id"
          element={
            <RequireAuthRoute allowShareToken>
              <Editor />
            </RequireAuthRoute>
          }
        />
        <Route path="/welcome" element={<LandingPage />} />
        <Route path="/bug-report" element={<BugReport />} />
        <Route path="/templates" element={<Templates />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );

  return (
    <BrowserRouter>
      <SettingsContextProvider>
        <PlatformSessionProvider>
          <RestoreScroll />
          {isLegacyHost() ? (
            <div className="h-full flex flex-col">
              <MigrationBanner />
              <div className="flex-1 min-h-0">{routes}</div>
            </div>
          ) : (
            routes
          )}
        </PlatformSessionProvider>
      </SettingsContextProvider>
    </BrowserRouter>
  );
}

function RestoreScroll() {
  const location = useLocation();
  useLayoutEffect(() => {
    window.scroll(0, 0);
  }, [location.pathname]);
  return null;
}
