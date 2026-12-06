import { describe, expect, it } from "vitest";
import { DEFAULT_PORT, parseCliArgs } from "./cli-args.ts";

describe("task-inbox の引数", () => {
  it("引数がなければ既定のポートで起動する", () => {
    expect(parseCliArgs([])).toEqual({ kind: "run", port: DEFAULT_PORT });
  });

  it.each([["--port", "1"], ["--port", "65535"], ["--port=5180"]])("ポートを指定できる: %s %s", (...argv) => {
    const port = Number(argv.join("=").split("=").at(-1));
    expect(parseCliArgs(argv)).toEqual({ kind: "run", port });
  });

  it.each(["0", "65536", "08080", "", "abc", "-1", "5173.5", "1e3"])("範囲外や数でないポートは断る: %j", (raw) => {
    expect(parseCliArgs(["--port", raw]).kind).toBe("error");
  });

  it.each([["--help"], ["-h"], ["--port", "5180", "--help"]])("説明を表示する: %s", (...argv) => {
    expect(parseCliArgs(argv)).toEqual({ kind: "help" });
  });

  it.each([["--bogus"], ["serve"], ["--port"]])("知らない引数や値のない --port は断る: %s", (...argv) => {
    expect(parseCliArgs(argv).kind).toBe("error");
  });
});
