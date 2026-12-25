/* Report 90912324: on Windows, Hyper-V or WSL can reserve a block of 100 ports. A reserved port
   answers EACCES. The notes are stored per address, so the app must get the SAME port on each start. */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STABLE_PORTS, startServer, stopServer } from "./httpServer.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nitroai-ports-"));
afterEach(() => vi.restoreAllMocks());

describe("a reserved block of ports", () => {
  it("still gives the same port on two starts", async () => {
    const listen = http.Server.prototype.listen;
    vi.spyOn(http.Server.prototype, "listen").mockImplementation(function (...args) {
      const port = args[0];
      if (port >= 41700 && port < 41800) {
        queueMicrotask(() => this.emit("error", Object.assign(new Error("listen EACCES"), { code: "EACCES" })));
        return this;
      }
      return listen.apply(this, args);
    });
    const ports = [];
    for (let i = 0; i < 2; i++) {
      const s = await startServer({ distDir: dir, ports: STABLE_PORTS });
      ports.push(s.port);
      await stopServer(s.server);
    }
    expect(ports[1]).toBe(ports[0]);
    expect(STABLE_PORTS).toContain(ports[0]);
  });
});
