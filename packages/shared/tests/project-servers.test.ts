import { describe, expect, test } from "bun:test";
import { localServerUrl } from "../src/index";

describe("The address of a local server of a project", () => {
  test("is read on localhost when it listens on every interface or on the loopback", () => {
    expect(localServerUrl("*", 3000)).toBe("http://localhost:3000");
    expect(localServerUrl("127.0.0.1", 5173)).toBe("http://localhost:5173");
    expect(localServerUrl("::1", 8000)).toBe("http://localhost:8000");
    expect(localServerUrl("0.0.0.0", 8080)).toBe("http://localhost:8080");
  });

  test("keeps the address it chose when it is neither", () => {
    expect(localServerUrl("192.168.1.8", 3000)).toBe("http://192.168.1.8:3000");
  });
});
