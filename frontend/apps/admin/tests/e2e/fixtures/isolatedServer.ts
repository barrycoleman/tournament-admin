import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// package.json sets "type": "module" (see playwright.config.ts).
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface IsolatedServer {
  /** The directory holding the database, server config and plugins root. */
  dir: string;
  baseUrl: string;
  apiUrl: string;
  stop: () => void;
}

function waitForPort(port: number, host: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.createConnection({ port, host }, () => {
        socket.destroy();
        resolve();
      });
      socket.on("error", () => {
        socket.destroy();
        if (Date.now() > deadline) reject(new Error(`Timed out waiting for ${host}:${port}`));
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

function portInUse(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

/**
 * A backend on its own fresh database plus a Vite dev server proxying to it
 * (and, given devicePort, the device app's dev server behind that one), for
 * scenarios the shared E2E event can't host (its game plugin is fixed
 * once chosen). Spawned like tournamentPicker.spec.ts's servers: no shell,
 * and each process leads its own group so stop() reaps the whole tree.
 */
export async function startIsolatedServer({
  backendPort,
  frontendPort,
  devicePort,
  dir: givenDir,
  dbFile = "event.db",
  allowedDirectories,
}: {
  backendPort: number;
  frontendPort: number;
  /** Also start the device app's dev server, proxied through the admin one at /device/ and /pair. */
  devicePort?: number;
  /** Use this directory instead of a fresh temp one (e.g. to start a second server beside the first one's file). */
  dir?: string;
  /** Database file name inside `dir`. */
  dbFile?: string;
  /** Written to server-config.json before the backend starts, for the copy-from-a-previous-event list. */
  allowedDirectories?: string[];
}): Promise<IsolatedServer> {
  const ports: [string, number][] = [
    ["backend", backendPort],
    ["frontend", frontendPort],
  ];
  if (devicePort !== undefined) ports.push(["device", devicePort]);
  for (const [label, port] of ports) {
    if (await portInUse(port, "127.0.0.1")) {
      throw new Error(
        `Isolated E2E ${label} port ${port} is already accepting connections; stop the leftover process before running the suite.`
      );
    }
  }
  const dir = givenDir ?? mkdtempSync(path.join(tmpdir(), "tournament-admin-isolated-e2e-"));
  if (allowedDirectories) {
    writeFileSync(
      path.join(dir, "server-config.json"),
      JSON.stringify({ allowed_directories: allowedDirectories })
    );
  }
  const backendEnv = { ...process.env };
  delete backendEnv.TOURNAMENT_DEFAULT_DIR;
  const spawned: ChildProcess[] = [];
  const stopAll = () => {
    for (const proc of spawned) {
      if (!proc.pid) continue;
      try {
        process.kill(-proc.pid, "SIGTERM");
      } catch {
        proc.kill();
      }
    }
  };
  try {
    const backend: ChildProcess = spawn(".venv/bin/python", ["-m", "tournament_server.main"], {
      cwd: path.resolve(__dirname, "../../../../../../server"),
      env: {
        ...backendEnv,
        TOURNAMENT_DB_PATH: path.join(dir, dbFile),
        TOURNAMENT_CONFIG_PATH: path.join(dir, "server-config.json"),
        TOURNAMENT_PLUGINS_ROOT: path.join(dir, "plugins"),
        TOURNAMENT_HOST: "127.0.0.1",
        TOURNAMENT_PORT: String(backendPort),
      },
      stdio: "ignore",
      detached: true,
    });
    spawned.push(backend);
    await waitForPort(backendPort, "127.0.0.1", 30_000);

    if (devicePort !== undefined) {
      const device: ChildProcess = spawn(
        "npm",
        ["run", "dev", "--", "--port", String(devicePort), "--strictPort"],
        {
          cwd: path.resolve(__dirname, "../../../../device"),
          env: { ...process.env, VITE_BACKEND_PORT: String(backendPort) },
          stdio: "ignore",
          detached: true,
        }
      );
      spawned.push(device);
      await waitForPort(devicePort, "127.0.0.1", 30_000);
    }

    const frontendEnv: NodeJS.ProcessEnv = { ...process.env, VITE_BACKEND_PORT: String(backendPort) };
    if (devicePort !== undefined) frontendEnv.VITE_DEVICE_PORT = String(devicePort);
    const frontend: ChildProcess = spawn(
      "npm",
      ["run", "dev", "--", "--port", String(frontendPort), "--strictPort"],
      {
        cwd: path.resolve(__dirname, "../../.."),
        env: frontendEnv,
        stdio: "ignore",
        detached: true,
      }
    );
    spawned.push(frontend);
    await waitForPort(frontendPort, "127.0.0.1", 30_000);
  } catch (error) {
    stopAll();
    throw error;
  }

  return {
    dir,
    baseUrl: `http://127.0.0.1:${frontendPort}`,
    apiUrl: `http://127.0.0.1:${backendPort}`,
    stop: stopAll,
  };
}
