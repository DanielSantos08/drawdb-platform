import { Link } from "react-router-dom";
import { Button } from "@douyinfe/semi-ui";
import { socials } from "../data/socials";

export default function NotFound() {
  return (
    <div
      className="min-h-screen flex items-center justify-center p-6"
      style={{
        backgroundColor: "var(--semi-color-bg-0)",
        color: "var(--semi-color-text-0)",
      }}
    >
      <div
        className="max-w-md w-full rounded-2xl p-8 text-center space-y-4"
        style={{
          backgroundColor: "var(--semi-color-bg-1)",
          border: "1px solid var(--semi-color-border)",
        }}
      >
        <div
          className="text-5xl font-extrabold"
          style={{ color: "var(--semi-color-primary)" }}
        >
          404
        </div>
        <h1 className="text-xl font-bold">Page not found</h1>
        <p className="text-sm" style={{ color: "var(--semi-color-text-2)" }}>
          The page or diagram link you requested does not exist or may have been
          moved.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <Link to="/dashboard">
            <Button theme="solid" type="primary">
              Go to Dashboard
            </Button>
          </Link>
          <Link to={socials.docs}>
            <Button type="secondary">Documentation</Button>
          </Link>
          <a href={socials.issues} target="_blank" rel="noreferrer">
            <Button type="tertiary">Report an Issue</Button>
          </a>
        </div>
      </div>
    </div>
  );
}
