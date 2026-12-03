import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { useLayoutEffect } from "react";
import Editor from "./pages/Editor";
import BugReport from "./pages/BugReport";
import Templates from "./pages/Templates";
import LandingPage from "./pages/LandingPage";
import SettingsContextProvider from "./context/SettingsContext";
import NotFound from "./pages/NotFound";
import MigrationBanner, { isLegacyHost } from "./components/MigrationBanner";
import { PlatformSessionProvider } from "./platform/session/PlatformSessionContext";
import {
  RequireAuthRoute,
  RootEntryRoute,
} from "./platform/routes/RouteGuards";
import AuthPortalPage from "./platform/pages/AuthPortalPage";
import DashboardLayout from "./platform/pages/DashboardLayout";

export default function App() {
  const routes = (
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
