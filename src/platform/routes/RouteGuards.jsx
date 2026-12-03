import { Navigate, useLocation } from "react-router-dom";
import { Spin } from "@douyinfe/semi-ui";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { getActiveShareTokenFromUrl } from "../api/diagramApiClient";

/**
 * Prevents Open Redirect vulnerabilities by permitting only internal relative paths.
 */
export function sanitizeRedirectPath(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return "/dashboard";
  const trimmed = rawPath.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\")
  ) {
    return "/dashboard";
  }
  if (trimmed === "/login" || trimmed.startsWith("/login?")) {
    return "/dashboard";
  }
  return trimmed;
}

function FullscreenLoader() {
  return (
    <div
      className="min-h-screen w-full flex items-center justify-center theme"
      style={{
        backgroundColor: "var(--semi-color-bg-0)",
        color: "var(--semi-color-text-0)",
      }}
    >
      <Spin size="large" />
    </div>
  );
}

export function RootEntryRoute() {
  const session = usePlatformSession();
  if (!session || !session.authChecked) {
    return <FullscreenLoader />;
  }
  if (session.authUser || !session.authRequired) {
    return <Navigate to="/dashboard" replace />;
  }
  return <Navigate to="/login" replace />;
}

export function RequireAuthRoute({ children, allowShareToken = false }) {
  const session = usePlatformSession();
  const location = useLocation();

  if (!session || !session.authChecked) {
    return <FullscreenLoader />;
  }

  if (session.authUser || !session.authRequired) {
    return children;
  }

  if (allowShareToken && getActiveShareTokenFromUrl()) {
    return children;
  }

  const target = `${location.pathname}${location.search || ""}`;
  const redirectParam = encodeURIComponent(sanitizeRedirectPath(target));
  return <Navigate to={`/login?redirect=${redirectParam}`} replace />;
}
