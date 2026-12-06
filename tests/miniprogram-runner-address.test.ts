import { describe, expect, it } from "vitest";
import { serverOrigin } from "../src/miniprogram-runner/core/src/server/address";

describe("serverOrigin", () => {
  it("brackets IPv6 literals", () => {
    expect(serverOrigin("::1", 3000)).toBe("http://[::1]:3000");
    expect(serverOrigin("[::1]", 3000)).toBe("http://[::1]:3000");
  });

  it("leaves hostnames and IPv4 addresses unchanged", () => {
    expect(serverOrigin("localhost", 3000)).toBe("http://localhost:3000");
    expect(serverOrigin("127.0.0.1", 3000)).toBe("http://127.0.0.1:3000");
  });
});
