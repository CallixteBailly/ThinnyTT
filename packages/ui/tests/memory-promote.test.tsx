import { expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LearnedSkill } from "@thinnytt/shared";
import { LearnedSkillRow } from "../src/components/LearnedSkillRow";

test("the learned skill row offers promotion beside its existing actions", () => {
  const now = new Date().toISOString();
  const skill: LearnedSkill = {
    id: "fixture", name: "Draft notes", description: "Draft a note", body: "Read the brief",
    sourceSessionId: null, version: 1, history: [], stale: false, createdAt: now, updatedAt: now,
  };
  const noop = () => undefined;
  const view = renderToStaticMarkup(<LearnedSkillRow skill={skill} lang="fr" busy={false}
    onEdit={noop} onRollback={noop} onDelete={noop} onPromote={async () => ({ path: "/fixture/SKILL.md" })}>
    <pre>{skill.body}</pre>
  </LearnedSkillRow>);
  expect(view).toContain("Promouvoir en compétence");
  expect(view).toContain("Modifier");
  expect(view).toContain("Read the brief");
  expect(view).not.toMatch(/[\u2014\u2019\p{Extended_Pictographic}]/u);
});
