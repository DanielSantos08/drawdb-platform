import { DomainError } from "../../domain/errors.js";
import { assertSafeOutboundUrl } from "../security/urlSecurity.js";

export interface GitHubRepoSummary {
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  private: boolean;
}

export interface GitHubBranchSummary {
  name: string;
  sha: string;
}

export interface GitHubRepoFileSummary {
  path: string;
  format: "sql" | "dbml" | "json";
  size: number;
}

export class GitHubRestClient {
  private readonly baseUrl: string;

  constructor(
    private readonly token: string,
    apiBaseUrl = "https://api.github.com",
  ) {
    this.baseUrl = assertSafeOutboundUrl(apiBaseUrl, "GitHub API base URL");
  }

  private async request<T>(
    method: string,
    endpointPath: string,
    body?: unknown,
  ): Promise<{ status: number; data: T }> {
    const res = await fetch(`${this.baseUrl}${endpointPath}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "drawdb-selfhosted-platform/1.0",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { message: text };
      }
    }

    if (!res.ok) {
      const ghMsg =
        (parsed as { message?: string } | null)?.message ||
        `GitHub API responded with HTTP ${res.status}`;
      throw new DomainError(
        `GitHub API error: ${ghMsg}`,
        "GITHUB_API_ERROR",
        res.status >= 400 && res.status < 500 ? 400 : 502,
      );
    }

    return { status: res.status, data: parsed as T };
  }

  async listRepositories(): Promise<GitHubRepoSummary[]> {
    const { data } = await this.request<
      Array<{
        full_name: string;
        name: string;
        owner: { login: string };
        default_branch: string;
        private: boolean;
      }>
    >("GET", "/user/repos?sort=updated&per_page=50");

    return data.map((r) => ({
      fullName: r.full_name,
      owner: r.owner.login,
      name: r.name,
      defaultBranch: r.default_branch,
      private: Boolean(r.private),
    }));
  }

  async listBranches(
    owner: string,
    repo: string,
  ): Promise<GitHubBranchSummary[]> {
    try {
      const { data } = await this.request<
        Array<{ name: string; commit: { sha: string } }>
      >(
        "GET",
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=50`,
      );
      return data.map((b) => ({ name: b.name, sha: b.commit.sha }));
    } catch (err) {
      if (
        err instanceof DomainError &&
        /empty/i.test(err.message)
      ) {
        return [];
      }
      throw err;
    }
  }

  async listRepositoryFiles(
    owner: string,
    repo: string,
    branch: string,
  ): Promise<GitHubRepoFileSummary[]> {
    try {
      const { data } = await this.request<{
        tree?: Array<{ path?: string; type?: string; size?: number }>;
      }>(
        "GET",
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      );
      const ignoredNames = new Set([
        "package.json",
        "package-lock.json",
        "tsconfig.json",
        "manifest.json",
        "metadata.json",
        "eslint.config.json",
        ".prettierrc.json",
      ]);

      const files: GitHubRepoFileSummary[] = [];
      for (const entry of data.tree ?? []) {
        if (entry.type !== "blob" || !entry.path) continue;
        const p = entry.path;
        if (
          p.includes("node_modules/") ||
          p.startsWith(".git/") ||
          p.startsWith("dist/") ||
          p.startsWith("build/")
        ) {
          continue;
        }
        const lower = p.toLowerCase();
        const baseName = lower.split("/").pop() ?? "";
        if (ignoredNames.has(baseName)) continue;

        if (lower.endsWith(".sql")) {
          files.push({ path: p, format: "sql", size: entry.size ?? 0 });
        } else if (lower.endsWith(".dbml")) {
          files.push({ path: p, format: "dbml", size: entry.size ?? 0 });
        } else if (lower.endsWith(".json")) {
          files.push({ path: p, format: "json", size: entry.size ?? 0 });
        }
      }

      // Prioritize .drawdb.json, .sql, .dbml before generic .json files
      const priority = (f: GitHubRepoFileSummary): number => {
        const l = f.path.toLowerCase();
        if (l.endsWith(".drawdb.json")) return 0;
        if (f.format === "sql") return 1;
        if (f.format === "dbml") return 2;
        return 3;
      };
      return files.sort(
        (a, b) => priority(a) - priority(b) || a.path.localeCompare(b.path),
      );
    } catch (err) {
      if (
        err instanceof DomainError &&
        (/empty/i.test(err.message) || /not found/i.test(err.message))
      ) {
        return [];
      }
      throw err;
    }
  }

  async getBranchHeadSha(
    owner: string,
    repo: string,
    branch: string,
  ): Promise<string> {
    const { data } = await this.request<{ object: { sha: string } }>(
      "GET",
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`,
    );
    return data.object.sha;
  }

  async createBranch(
    owner: string,
    repo: string,
    newBranch: string,
    baseSha: string,
  ): Promise<void> {
    await this.request(
      "POST",
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
      {
        ref: `refs/heads/${newBranch}`,
        sha: baseSha,
      },
    );
  }

  async getFile(
    owner: string,
    repo: string,
    filePath: string,
    ref: string,
  ): Promise<{ sha: string; content: string } | null> {
    const encodedPath = filePath
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    const url = `${this.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`;

    const res = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "drawdb-selfhosted-platform/1.0",
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (res.status === 404) return null;

    if (!res.ok) {
      throw new DomainError(
        `GitHub file read failed (HTTP ${res.status}).`,
        "GITHUB_API_ERROR",
        400,
      );
    }

    const data = (await res.json()) as {
      sha: string;
      content?: string;
      encoding?: string;
    };
    const decoded =
      data.encoding === "base64" && data.content
        ? Buffer.from(data.content.replace(/\n/g, ""), "base64").toString("utf8")
        : (data.content ?? "");

    return { sha: data.sha, content: decoded };
  }

  async upsertFile(params: {
    owner: string;
    repo: string;
    filePath: string;
    branch: string;
    content: string;
    message: string;
    existingSha?: string;
  }): Promise<{ commitSha: string; htmlUrl: string | null }> {
    const encodedPath = params.filePath
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");

    const { data } = await this.request<{
      commit: { sha: string; html_url?: string };
    }>(
      "PUT",
      `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encodedPath}`,
      {
        message: params.message,
        content: Buffer.from(params.content, "utf8").toString("base64"),
        branch: params.branch,
        ...(params.existingSha ? { sha: params.existingSha } : {}),
      },
    );

    return {
      commitSha: data.commit.sha,
      htmlUrl: data.commit.html_url ?? null,
    };
  }

  async createPullRequest(params: {
    owner: string;
    repo: string;
    title: string;
    body: string;
    head: string;
    base: string;
  }): Promise<{ number: number; htmlUrl: string }> {
    const { data } = await this.request<{ number: number; html_url: string }>(
      "POST",
      `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/pulls`,
      {
        title: params.title,
        body: params.body,
        head: params.head,
        base: params.base,
      },
    );
    return { number: data.number, htmlUrl: data.html_url };
  }
}
