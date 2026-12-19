import { describe, expect, test } from "bun:test";
import { skillUsageOf } from "../src/skill-usage";

const base = [
  { name: "redis-caching", source: "alpha", dir: "/base/alpha/redis-caching" },
  { name: "react-testing", source: "beta", dir: "/base/beta/react-testing" },
];
const local = [{ name: "deploy-notes", path: "/proj/.claude/skills/deploy-notes" }];

describe("what a project made of the skills", () => {
  test("counts as offered the skills of the notes, once by note and by session", () => {
    const usage = skillUsageOf({
      base,
      local,
      messages: [
        { sessionId: "s1", role: "system", content: "Skills offered: redis-caching, react-testing", createdAt: "2026-12-16T10:00:00.000Z" },
        { sessionId: "s1", role: "system", content: "Skills offered: redis-caching", createdAt: "2026-12-16T11:00:00.000Z" },
        { sessionId: "s2", role: "system", content: "Skills offered: redis-caching", createdAt: "2026-12-16T09:00:00.000Z" },
        { sessionId: "s2", role: "system", content: "Skills offered: no-such-skill" },
        { sessionId: "s2", role: "user", content: "Skills offered: redis-caching" },
      ],
    });
    expect(usage.offered).toEqual([
      { name: "redis-caching", source: "alpha", count: 3, sessions: 2, lastUsedAt: "2026-12-16T11:00:00.000Z" },
      // A skill the base no longer holds stays in the history, without a source.
      { name: "no-such-skill", source: null, count: 1, sessions: 1, lastUsedAt: null },
      { name: "react-testing", source: "beta", count: 1, sessions: 1, lastUsedAt: "2026-12-16T10:00:00.000Z" },
    ]);
    expect(usage.opened).toEqual([]);
  });

  test("counts as opened the files of the tool calls under a skill, of the base or of the folder", () => {
    const usage = skillUsageOf({
      base,
      local,
      messages: [
        { sessionId: "s1", role: "assistant", filePaths: ["/base/alpha/redis-caching/SKILL.md", "/proj/src/index.ts", "/base/alpha/redis-caching/scripts/evict.sh"], createdAt: "2026-12-16T10:00:00.000Z" },
        { sessionId: "s2", role: "assistant", filePaths: ["/base/alpha/redis-caching/SKILL.md", "/proj/.claude/skills/deploy-notes/SKILL.md"] },
        { sessionId: "s2", role: "assistant", filePaths: ["/base/alpha/redis-caching-other/file.md"] },
        { sessionId: "s2", role: "assistant" },
      ],
    });
    expect(usage.opened).toEqual([
      { name: "redis-caching", source: "alpha", count: 3, sessions: 2, lastUsedAt: "2026-12-16T10:00:00.000Z" },
      { name: "deploy-notes", source: null, path: "/proj/.claude/skills/deploy-notes", count: 1, sessions: 1, lastUsedAt: null },
    ]);
    expect(usage.offered).toEqual([]);
  });

  test("skips a system message without content and counts a name of one note once", () => {
    const usage = skillUsageOf({
      base,
      local,
      messages: [
        { sessionId: "s1", role: "system" },
        { sessionId: "s1", role: "system", content: "Skills offered: redis-caching, redis-caching, react-testing" },
      ],
    });
    expect(usage.offered).toEqual([
      { name: "react-testing", source: "beta", count: 1, sessions: 1, lastUsedAt: null },
      { name: "redis-caching", source: "alpha", count: 1, sessions: 1, lastUsedAt: null },
    ]);
    expect(usage.opened).toEqual([]);
  });

  test("counts the folder of a skill of the folder itself and credits an ancestor with nothing", () => {
    const usage = skillUsageOf({
      base,
      local,
      messages: [
        { sessionId: "s1", role: "assistant", filePaths: ["/proj/.claude/skills/deploy-notes"] },
        { sessionId: "s2", role: "assistant", filePaths: ["/proj"] },
        { sessionId: "s2", role: "assistant", filePaths: ["/proj/.claude"] },
      ],
    });
    expect(usage.opened).toEqual([
      { name: "deploy-notes", source: null, path: "/proj/.claude/skills/deploy-notes", count: 1, sessions: 1, lastUsedAt: null },
    ]);
    expect(usage.offered).toEqual([]);
  });

  test("resolves a path given relative to the folder of the project, like the absolute one", () => {
    const usage = skillUsageOf({
      base,
      local,
      projectDir: "/proj",
      messages: [
        { sessionId: "s1", role: "assistant", filePaths: [".claude/skills/deploy-notes/SKILL.md"] },
        { sessionId: "s2", role: "assistant", filePaths: ["/proj/.claude/skills/deploy-notes/SKILL.md"] },
      ],
    });
    // The relative path and the absolute one are the same file: one skill, two opens, two sessions.
    expect(usage.opened).toEqual([
      { name: "deploy-notes", source: null, path: "/proj/.claude/skills/deploy-notes", count: 2, sessions: 2, lastUsedAt: null },
    ]);
    expect(usage.offered).toEqual([]);
  });
});
