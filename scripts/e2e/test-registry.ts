import { execFile, type ExecException } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout } from "node:timers/promises";
import { exec, type Options as ExecOptions } from "tinyexec";
import { expect } from "vitest";
import {
  createTempDir,
  e2ePackageRoot,
  getFreePort,
  type TestRegistryConfig,
} from "./e2e-utils.ts";
import {
  getPackageTarballFilename,
  packTarball,
} from "./publish-test-fixtures.ts";

type RegistryRequestRecord = {
  bodyJson?: unknown;
  bodyLength?: number;
  headers: http.IncomingHttpHeaders;
  method: string;
  packageName?: string;
  pathname: string;
  authorization?: string;
  otpCode?: string;
  statusCode?: number;
  stageId?: string;
};

type PackageAuthRequirement = {
  token: string;
  otp?: {
    code: string;
    webAuth?: boolean;
  };
};

type AuthProxyConfig = {
  packages?: Record<string, PackageAuthRequirement>;
  scopes?: Record<string, PackageAuthRequirement>;
};

type RegistryProxyConfig = {
  auth?: AuthProxyConfig;
  middleware?: RegistryMiddleware;
};

type SeedPackageState = {
  tags: Record<string, string>;
  versions: (string | { version: string; staged: true })[];
};

type SeedRegistryState = Record<string, SeedPackageState>;

type ProxyMiddlewareContext = {
  pnpr: {
    fetch(request: Request): Promise<Response>;
    seedPackage(packageName: string, state: SeedPackageState): Promise<void>;
  };
  record: RegistryRequestRecord;
  request: Request;
};

type RegistryMiddleware = (
  context: ProxyMiddlewareContext,
) => Promise<Response | undefined>;

type TestRegistry = {
  host: string;
  pnprToken: string;
  requests: RegistryRequestRecord[];
  url: string;
  [Symbol.asyncDispose](): Promise<void>;
};

function getPackageName(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0]?.startsWith("@") && parts[1]) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0];
}

function withBearerToken(request: Request, token: string) {
  const headers = new Headers(request.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return new Request(request, { headers });
}

function getAuthRequirement(
  packageName: string | undefined,
  config: AuthProxyConfig,
) {
  if (!packageName) return;
  const packageRequirement = config.packages?.[packageName];
  if (packageRequirement) return packageRequirement;

  const scope = packageName.startsWith("@")
    ? packageName.split("/")[0]
    : undefined;
  return scope ? config.scopes?.[scope] : undefined;
}

function tryParseJson(input: Buffer) {
  try {
    return JSON.parse(input.toString("utf8"));
  } catch {
    return undefined;
  }
}

function toWebHeaders(
  headers: http.IncomingHttpHeaders | http.OutgoingHttpHeaders,
) {
  const result = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        result.append(key, item);
      }
    } else if (value != null) {
      result.set(key, String(value));
    }
  }
  return result;
}

function hasRequestBody(headers: Headers) {
  return (
    headers.get("content-length") != null ||
    headers.get("transfer-encoding") != null
  );
}

function createWebRequest(req: http.IncomingMessage) {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  const headers = toWebHeaders(req.headers);
  return new Request(url, {
    body: hasRequestBody(headers) ? req : undefined,
    duplex: "half",
    headers,
    method,
  });
}

async function recordRequestBody(
  request: Request,
  record: RegistryRequestRecord,
) {
  if (!hasRequestBody(request.headers)) {
    return;
  }
  const body = Buffer.from(await request.clone().arrayBuffer());
  record.bodyLength = body.byteLength;
  if (/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) {
    record.bodyJson = tryParseJson(body);
  }
  return record.bodyJson;
}

async function writeResponse(res: http.ServerResponse, response: Response) {
  if (res.destroyed || res.writableEnded || res.socket?.destroyed) {
    return;
  }
  const headers: http.OutgoingHttpHeaders = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  delete headers["content-encoding"];
  delete headers["transfer-encoding"];
  res.writeHead(response.status, response.statusText, headers);
  if (response.body) {
    await pipeline(Readable.fromWeb(response.body), res);
  } else {
    res.end();
  }
}

function createWebServer(handler: (request: Request) => Promise<Response>) {
  return http.createServer((req, res) => {
    void (async () => {
      try {
        await writeResponse(res, await handler(createWebRequest(req)));
      } catch (error) {
        // Clients can disconnect while the response body is still streaming.
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ERR_STREAM_PREMATURE_CLOSE"
        ) {
          res.destroy();
          return;
        }
        try {
          if (!res.headersSent) {
            await writeResponse(
              res,
              Response.json(
                { error: "Internal Server Error" },
                { status: 500 },
              ),
            );
          } else if (!res.writableFinished) {
            res.destroy();
          }
        } catch {
          // A failed error response must not replace the original failure.
          res.destroy();
        }
        // Vitest reports unexpected server failures as unhandled rejections.
        throw error;
      }
    })();
  });
}

export async function fetchPackument(
  registry: TestRegistry,
  packageName: string,
) {
  const response = await fetch(
    new URL(encodeURIComponent(packageName), registry.url),
    {
      signal: AbortSignal.timeout(5_000),
    },
  );
  expect.soft(response.status).toBe(200);
  return response.json();
}

async function waitForRegistry(url: string, signal: AbortSignal) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 50; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch(url, {
        method: "HEAD",
        signal: AbortSignal.any([signal, AbortSignal.timeout(250)]),
      });
      if (response.status < 500) return;
    } catch (error) {
      signal.throwIfAborted();
      lastError = error;
    }
    await setTimeout(100, undefined, { signal });
  }
  throw new Error(`Timed out waiting for pnpr at ${url}`, {
    cause: lastError,
  });
}

async function createPnprUser(pnprUrl: string, signal: AbortSignal) {
  const username = `test-${randomUUID()}`;
  const response = await fetch(
    new URL(`/-/user/org.couchdb.user:${username}`, pnprUrl),
    {
      method: "PUT",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        _id: `org.couchdb.user:${username}`,
        name: username,
        password: "Seed-password-123!",
        email: `${username}@example.com`,
        type: "user",
        roles: [],
        date: new Date().toISOString(),
      }),
    },
  );
  const body = await response.json();
  if (
    !response.ok ||
    typeof body !== "object" ||
    body == null ||
    !("token" in body) ||
    typeof body.token !== "string"
  ) {
    throw new Error(
      `Failed to create pnpr user: ${response.status} ${JSON.stringify(body)}`,
    );
  }
  return body.token;
}

async function seedPackageVersion(
  pnprUrl: string,
  pnprToken: string,
  packageName: string,
  version: string,
  tags: string[],
  staged = false,
  signal?: AbortSignal,
) {
  const manifest = {
    name: packageName,
    version,
    description: "",
    files: ["index.js"],
    license: "MIT",
    type: "module",
  };
  const tarball = await packTarball([
    {
      path: "package/package.json",
      content: `${JSON.stringify(manifest, undefined, 2)}\n`,
    },
    { path: "package/index.js", content: "export default 1;\n" },
  ]);
  const filename = getPackageTarballFilename(
    packageName.split("/").at(-1)!,
    version,
  );
  const response = await fetch(
    new URL(
      staged
        ? `-/stage/package/${encodeURIComponent(packageName)}`
        : encodeURIComponent(packageName),
      pnprUrl,
    ),
    {
      method: staged ? "POST" : "PUT",
      signal,
      headers: {
        authorization: `Bearer ${pnprToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        _attachments: {
          [filename]: {
            content_type: "application/octet-stream",
            data: tarball.toString("base64"),
            length: tarball.byteLength,
          },
        },
        _id: packageName,
        "dist-tags": Object.fromEntries(tags.map((tag) => [tag, version])),
        name: packageName,
        versions: {
          [version]: {
            ...manifest,
            _id: `${manifest.name}@${manifest.version}`,
            dist: {
              integrity: `sha512-${createHash("sha512").update(tarball).digest("base64")}`,
              shasum: createHash("sha1").update(tarball).digest("hex"),
              tarball: new URL(
                `${encodeURIComponent(packageName)}/-/${filename}`,
                pnprUrl,
              ).href,
            },
          },
        },
      }),
    },
  );

  if (!response.ok) {
    throw new Error(
      `Failed to seed ${packageName}@${version}: ${response.status} ${await response.text()}`,
    );
  }
}

async function seedPackage(
  pnprUrl: string,
  pnprToken: string,
  packageName: string,
  state: SeedPackageState,
  signal?: AbortSignal,
) {
  const versions = state.versions.map((version) =>
    typeof version === "string" ? { version, staged: false } : version,
  );
  const versionSet = new Set(versions.map(({ version }) => version));
  for (const [tag, version] of Object.entries(state.tags)) {
    if (!versionSet.has(version)) {
      throw new Error(
        `Cannot seed ${packageName}: dist-tag ${tag} points to missing version ${version}`,
      );
    }
  }

  for (const { version, staged } of versions) {
    const tags = Object.entries(state.tags)
      .filter(([, taggedVersion]) => taggedVersion === version)
      .map(([tag]) => tag);
    await seedPackageVersion(
      pnprUrl,
      pnprToken,
      packageName,
      version,
      tags,
      staged,
      signal,
    );
  }
}

function execChild(
  command: Parameters<typeof exec>[0],
  args?: Parameters<typeof exec>[1],
  options?: Partial<Omit<ExecOptions, "persist">>,
) {
  const child = exec(command, args, {
    ...options,
    // so the dispose can kill the whole process group
    persist: true,
  });

  let disposing: Promise<void> | undefined;

  async function dispose(): Promise<void> {
    const processHandle = child.process;
    const pid = child.pid;

    if (
      !processHandle ||
      !pid ||
      processHandle.exitCode != null ||
      processHandle.signalCode != null
    ) {
      return;
    }

    const closed = once(processHandle, "close");

    if (process.platform === "win32") {
      const taskkillError = await new Promise<(ExecException & Error) | null>(
        (resolve) => {
          execFile(
            "taskkill.exe",
            ["/PID", String(pid), "/T", "/F"],
            { windowsHide: true },
            (error) => resolve(error),
          );
        },
      );

      if (taskkillError && taskkillError.code !== 128) {
        // A child can exit while taskkill is walking the process tree. It then
        // reports failure even when it successfully terminated the root.
        const closedDespiteError = await Promise.race([
          closed.then(() => true),
          setTimeout(1_000, false),
        ]);
        if (!closedDespiteError) {
          throw taskkillError;
        }
        return;
      }

      await closed;
      return;
    }

    const killGroup = (signal: NodeJS.Signals) => {
      try {
        process.kill(-pid, signal);
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !("code" in error) ||
          error.code !== "ESRCH"
        ) {
          throw error;
        }
      }
    };

    killGroup("SIGTERM");

    const closedGracefully = await Promise.race([
      closed.then(() => true),
      setTimeout(1_000, false),
    ]);

    if (!closedGracefully) {
      killGroup("SIGKILL");
      await closed;
    }
  }

  return {
    child,

    [Symbol.asyncDispose]() {
      return (disposing ??= dispose());
    },
  };
}

async function createPnprRegistry(signal: AbortSignal) {
  signal.throwIfAborted();
  await using stack = new AsyncDisposableStack();
  const root = stack.use(await createTempDir("changesets-pnpr-"));
  const storage = path.join(root.path, "storage");
  const config = path.join(root.path, "pnpr.yaml");
  const registries = path.join(root.path, "registries.yaml");
  const grants = path.join(root.path, "grants.yaml");
  const pnprBin = path.join(e2ePackageRoot, "node_modules", ".bin", "pnpr");
  // pnpr accepts `--listen 127.0.0.1:0`, but it currently doesn't expose the
  // actual bound port to the parent process, and its default/public tarball
  // URLs are derived from the configured address (`:0`) rather than the bound
  // listener address. Precompute for now so `--public-url` is usable.
  const port = await getFreePort();
  const url = `http://127.0.0.1:${port}/`;
  await fs.mkdir(storage);
  await fs.writeFile(
    config,
    `
storage: ${JSON.stringify(storage)}
secret: changesets-test-secret-key-32-bytes
auth:
  users:
    maxUsers: 100
ui:
  enabled: false
log:
  format: pretty
  level: error
`.trimStart(),
  );
  await fs.writeFile(
    registries,
    `
registries:
  local:
    type: hosted
  main:
    type: router
    sources: [local]
defaultRegistry: main
`.trimStart(),
  );
  await fs.writeFile(
    grants,
    `
grants:
  local:
    registries: [local]
    subjects:
      $all: [read]
      $authenticated: [publish, annotate, delete]
`.trimStart(),
  );
  await exec(
    pnprBin,
    ["--config", config, "registries", "import", registries],
    {
      throwOnError: true,
    },
  );
  await exec(pnprBin, ["--config", config, "grants", "import", grants], {
    throwOnError: true,
  });

  signal.throwIfAborted();
  const execResult = stack.use(
    execChild(
      pnprBin,
      [
        "--config",
        config,
        "--listen",
        `127.0.0.1:${port}`,
        "--storage",
        storage,
        "--public-url",
        url,
      ],
      {
        nodeOptions: {
          cwd: e2ePackageRoot,
          stdio: ["ignore", "pipe", "pipe"],
        },
      },
    ),
  );
  const { child } = execResult;
  const pnprProcess = child.process!;
  const pnprStdout = pnprProcess.stdout!;
  const pnprStderr = pnprProcess.stderr!;
  let output = "";
  const collectOutput = (chunk: string) => {
    output += chunk;
  };
  pnprStdout.setEncoding("utf8");
  pnprStdout.on("data", collectOutput);
  pnprStderr.setEncoding("utf8");
  pnprStderr.on("data", collectOutput);

  const startupFailure = Promise.withResolvers<never>();
  const rejectStartupOnError = (error: Error) => {
    startupFailure.reject(error);
  };
  const rejectStartupOnExit = (
    code: number | null,
    signal: NodeJS.Signals | null,
  ) => {
    startupFailure.reject(
      new Error(`pnpr exited before startup: ${code ?? signal}\n${output}`),
    );
  };
  pnprProcess.once("error", rejectStartupOnError);
  pnprProcess.once("exit", rejectStartupOnExit);
  if (pnprProcess.exitCode != null || pnprProcess.signalCode != null) {
    rejectStartupOnExit(pnprProcess.exitCode, pnprProcess.signalCode);
  }

  const readiness = new AbortController();
  try {
    await Promise.race([
      waitForRegistry(url, AbortSignal.any([signal, readiness.signal])),
      startupFailure.promise,
    ]);
  } finally {
    readiness.abort();
    pnprProcess.removeListener("error", rejectStartupOnError);
    pnprProcess.removeListener("exit", rejectStartupOnExit);
    pnprStdout.removeListener("data", collectOutput);
    pnprStderr.removeListener("data", collectOutput);
  }

  signal.throwIfAborted();
  const cleanup = stack.move();
  return {
    url: new URL("npm/", url).href,
    async [Symbol.asyncDispose]() {
      await cleanup[Symbol.asyncDispose]();
    },
  };
}

async function fetchPnpr(pnprUrl: string, request: Request): Promise<Response> {
  const requestUrl = new URL(request.url);
  const upstream = new URL(
    `${requestUrl.pathname.slice(1)}${requestUrl.search}`,
    pnprUrl,
  );
  const headers = new Headers(request.headers);
  headers.set("host", upstream.host);
  headers.delete("content-length");

  try {
    return await fetch(upstream, {
      body: hasRequestBody(request.headers) ? request.body : undefined,
      duplex: "half",
      headers,
      method: request.method,
    });
  } catch {
    return new Response("Bad Gateway", { status: 502 });
  }
}

async function createAuthProxy(
  pnprUrl: string,
  pnprToken: string,
  config: RegistryProxyConfig = {},
) {
  const requests: RegistryRequestRecord[] = [];

  const server = createWebServer(async (webRequest) => {
    const url = new URL(webRequest.url);
    const pathname = decodeURIComponent(url.pathname);
    const packageName = getPackageName(pathname);
    const authRequirement = getAuthRequirement(packageName, config.auth ?? {});
    const request: RegistryRequestRecord = {
      headers: Object.fromEntries(webRequest.headers),
      method: webRequest.method,
      packageName,
      pathname,
      authorization: webRequest.headers.get("authorization") ?? undefined,
      otpCode: webRequest.headers.get("npm-otp") ?? undefined,
    };
    requests.push(request);
    await recordRequestBody(webRequest, request);

    if (authRequirement && packageName) {
      if (request.method !== "PUT") {
        webRequest = withBearerToken(webRequest, pnprToken);
      } else {
        if (request.authorization !== `Bearer ${authRequirement.token}`) {
          request.statusCode = 401;
          return Response.json(
            {
              error: "Unauthorized",
              code: "E401",
              reason: "Invalid authentication token.",
            },
            { status: 401 },
          );
        }

        if (
          authRequirement.otp &&
          request.otpCode !== authRequirement.otp.code
        ) {
          request.statusCode = 401;
          if (
            authRequirement.otp.webAuth &&
            webRequest.headers.get("npm-auth-type") === "web"
          ) {
            const authId = randomUUID();
            const registryUrl = `http://${webRequest.headers.get("host")}/`;
            return Response.json(
              {
                authUrl: new URL(`-/auth/cli/${authId}`, registryUrl).href,
                doneUrl: new URL(`-/v1/done?authId=${authId}`, registryUrl)
                  .href,
              },
              {
                headers: { "www-authenticate": "OTP" },
                status: 401,
              },
            );
          }
          return Response.json(
            {
              error:
                "You must provide a one-time pass. Upgrade your client to npm@latest in order to use 2FA.",
            },
            {
              headers: { "www-authenticate": "OTP" },
              status: 401,
            },
          );
        }
        webRequest = withBearerToken(webRequest, pnprToken);
      }
    }

    const middlewareResponse = await config.middleware?.({
      pnpr: {
        fetch(pnprRequest) {
          return fetchPnpr(pnprUrl, pnprRequest);
        },
        seedPackage(packageName, state) {
          return seedPackage(pnprUrl, pnprToken, packageName, state);
        },
      },
      record: request,
      request: webRequest,
    });
    if (middlewareResponse) {
      request.statusCode = middlewareResponse.status;
      return middlewareResponse;
    }

    const response = await fetchPnpr(pnprUrl, webRequest);
    request.statusCode = response.status;
    if (
      response.ok &&
      request.method === "POST" &&
      pathname.startsWith("/-/stage/package/")
    ) {
      const body: unknown = await response.clone().json();
      if (
        !body ||
        typeof body !== "object" ||
        !("stageId" in body) ||
        typeof body.stageId !== "string"
      ) {
        throw new Error("Expected pnpr to return a stage ID");
      }
      request.stageId = body.stageId;
    }
    return response;
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected proxy server to listen on a TCP port");
  }

  return {
    requests,
    url: `http://127.0.0.1:${address.port}/`,
    [Symbol.asyncDispose]: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      }),
  };
}

export async function createTestRegistry({
  auth,
  middleware,
  packages = {},
  signal,
}: {
  auth?: AuthProxyConfig;
  middleware?: RegistryProxyConfig["middleware"];
  packages?: SeedRegistryState;
  signal: AbortSignal;
}): Promise<TestRegistry> {
  await using stack = new AsyncDisposableStack();
  const pnpr = stack.use(await createPnprRegistry(signal));
  const pnprToken = await createPnprUser(pnpr.url, signal);
  for (const [packageName, state] of Object.entries(packages)) {
    await seedPackage(pnpr.url, pnprToken, packageName, state, signal);
  }
  signal.throwIfAborted();
  const proxy = stack.use(
    await createAuthProxy(pnpr.url, pnprToken, { auth, middleware }),
  );
  const cleanup = stack.move();

  return {
    host: new URL(proxy.url).host,
    pnprToken,
    requests: proxy.requests,
    url: proxy.url,
    async [Symbol.asyncDispose]() {
      await cleanup[Symbol.asyncDispose]();
    },
  };
}

export async function fetchStage(registry: TestRegistry, stageId: string) {
  const response = await fetch(new URL(`-/stage/${stageId}`, registry.url), {
    headers: { authorization: `Bearer ${registry.pnprToken}` },
  });
  expect(response.status).toBe(200);
  return response.json();
}

export function createPmContext(
  registry: TestRegistry,
  pmBinPath: string,
  {
    authToken = registry.pnprToken,
    signal,
  }: { authToken?: TestRegistryConfig["authToken"]; signal: AbortSignal },
) {
  return {
    pmBinPath,
    signal,
    registry: {
      authToken,
      host: registry.host,
      url: registry.url,
    },
  };
}
