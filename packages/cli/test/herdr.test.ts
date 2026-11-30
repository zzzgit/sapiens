import { describe, expect, test } from "bun:test";
import {
  HERDR_AGENT,
  HERDR_SOURCE,
  buildSapiensResumeArgv,
  createHerdrReporter,
  detectHerdr,
  isValidResumeArgv,
  type HerdrCommandRunner,
} from "../src/herdr";

const herdrEnv: Record<string, string> = {
  HERDR_ENV: "1",
  HERDR_BIN_PATH: "/opt/herdr/bin/herdr",
  HERDR_PANE_ID: "w1:p1",
};

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function recorder(): { calls: string[][]; run: HerdrCommandRunner } {
  const calls: string[][] = [];
  return {
    calls,
    run: (_binPath, args) => {
      calls.push([...args]);
    },
  };
}

describe("detectHerdr", () => {
  test("returns the pane context inside Herdr", () => {
    expect(detectHerdr(herdrEnv)).toEqual({
      binPath: "/opt/herdr/bin/herdr",
      paneId: "w1:p1",
    });
  });

  test("does nothing outside Herdr or with missing variables", () => {
    expect(detectHerdr({})).toBeUndefined();
    expect(detectHerdr({ ...herdrEnv, HERDR_ENV: "0" })).toBeUndefined();
    expect(detectHerdr({ ...herdrEnv, HERDR_PANE_ID: "" })).toBeUndefined();
    expect(detectHerdr({ ...herdrEnv, HERDR_BIN_PATH: "" })).toBeUndefined();
  });
});

describe("isValidResumeArgv", () => {
  test("accepts a plain command with arguments", () => {
    expect(isValidResumeArgv(["sapiens", "--session", "abcd1234"])).toBe(true);
  });

  test("rejects bad commands and arguments", () => {
    expect(isValidResumeArgv(undefined)).toBe(false);
    expect(isValidResumeArgv([])).toBe(false);
    expect(isValidResumeArgv(["/usr/bin/sapiens"])).toBe(false);
    expect(isValidResumeArgv(["sapiens", "it's"])).toBe(false);
    expect(isValidResumeArgv(["sapiens", "line\nbreak"])).toBe(false);
    expect(isValidResumeArgv(new Array(66).fill("x"))).toBe(false);
    expect(isValidResumeArgv(["sapiens", "x".repeat(9 * 1024)])).toBe(false);
  });
});

describe("buildSapiensResumeArgv", () => {
  test("includes the session, model, and working directory", () => {
    expect(
      buildSapiensResumeArgv({
        sessionId: "abcd1234",
        modelId: "anthropic/claude-sonnet-4",
        cwd: "/work/project",
      }),
    ).toEqual([
      "sapiens",
      "--session",
      "abcd1234",
      "--model",
      "anthropic/claude-sonnet-4",
      "--cwd",
      "/work/project",
    ]);
  });

  test("drops an unquotable working directory but keeps the session", () => {
    expect(
      buildSapiensResumeArgv({
        sessionId: "abcd1234",
        modelId: "anthropic/claude-sonnet-4",
        cwd: "/work/it's here",
      }),
    ).toEqual(["sapiens", "--session", "abcd1234", "--model", "anthropic/claude-sonnet-4"]);
  });

  test("falls back to the minimal command when nothing else is valid", () => {
    expect(buildSapiensResumeArgv({ sessionId: "abcd1234" })).toEqual([
      "sapiens",
      "--session",
      "abcd1234",
    ]);
  });
});

describe("createHerdrReporter", () => {
  test("is disabled outside Herdr", () => {
    const { calls, run } = recorder();
    const reporter = createHerdrReporter({ env: {}, run });
    expect(reporter.enabled).toBe(false);
    reporter.report("working");
    reporter.release();
    expect(calls).toEqual([]);
  });

  test("reports state with source, agent, sequence, and resume command", async () => {
    const { calls, run } = recorder();
    const reporter = createHerdrReporter({
      env: herdrEnv,
      sessionId: "abcd1234",
      resumeArgv: ["sapiens", "--session", "abcd1234"],
      run,
      now: () => 1000,
    });
    expect(reporter.enabled).toBe(true);

    reporter.report("idle");
    reporter.report("working", { message: "thinking" });
    await reporter.flush();

    expect(calls).toEqual([
      [
        "pane",
        "report-agent",
        "w1:p1",
        "--source",
        HERDR_SOURCE,
        "--agent",
        HERDR_AGENT,
        "--state",
        "idle",
        "--seq",
        "1000",
        "--agent-session-id",
        "abcd1234",
        "--",
        "sapiens",
        "--session",
        "abcd1234",
      ],
      [
        "pane",
        "report-agent",
        "w1:p1",
        "--source",
        HERDR_SOURCE,
        "--agent",
        HERDR_AGENT,
        "--state",
        "working",
        "--seq",
        "1001",
        "--message",
        "thinking",
        "--agent-session-id",
        "abcd1234",
        "--",
        "sapiens",
        "--session",
        "abcd1234",
      ],
    ]);
  });

  test("keeps sequences increasing even if the clock goes backwards", async () => {
    const { calls, run } = recorder();
    let now = 5000;
    const reporter = createHerdrReporter({ env: herdrEnv, run, now: () => now });
    reporter.report("idle");
    now = 10;
    reporter.report("working");
    await reporter.flush();

    const sequences = calls.map((args) => args[args.indexOf("--seq") + 1]);
    expect(sequences).toEqual(["5000", "5001"]);
  });

  test("drops queued states while a report is in flight", async () => {
    const calls: string[][] = [];
    const first = deferred();
    const run: HerdrCommandRunner = (_binPath, args) => {
      calls.push([...args]);
      return calls.length === 1 ? first.promise : undefined;
    };
    const reporter = createHerdrReporter({ env: herdrEnv, run });

    reporter.report("idle");
    reporter.report("working");
    reporter.report("blocked", { message: "approve" });

    expect(calls).toHaveLength(1);
    expect(calls[0]![calls[0]!.indexOf("--state") + 1]).toBe("idle");

    first.resolve();
    await reporter.flush();

    expect(calls).toHaveLength(2);
    expect(calls[1]![calls[1]!.indexOf("--state") + 1]).toBe("blocked");
    expect(calls[1]![calls[1]!.indexOf("--message") + 1]).toBe("approve");
  });

  test("releases the pane and waits for in-flight work on flush", async () => {
    const { calls, run } = recorder();
    const reporter = createHerdrReporter({ env: herdrEnv, run });

    reporter.report("working");
    reporter.release();
    reporter.report("idle");
    await reporter.flush();

    expect(calls).toHaveLength(2);
    expect(calls[0]![0]).toBe("pane");
    expect(calls[0]![1]).toBe("report-agent");
    expect(calls[1]!.slice(0, 2)).toEqual(["pane", "release-agent"]);
    expect(calls[1]![calls[1]!.indexOf("--source") + 1]).toBe(HERDR_SOURCE);
    expect(calls[1]![calls[1]!.indexOf("--agent") + 1]).toBe(HERDR_AGENT);
  });

  test("stays disabled without HERDR_BIN_PATH", () => {
    const { calls, run } = recorder();
    const reporter = createHerdrReporter({
      env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" },
      run,
    });
    expect(reporter.enabled).toBe(false);
    reporter.report("idle");
    expect(calls).toEqual([]);
  });

  test("ignores runner failures", async () => {
    const reporter = createHerdrReporter({
      env: herdrEnv,
      run: () => {
        throw new Error("herdr is missing");
      },
    });
    reporter.report("working");
    await reporter.flush();
  });
});
