import { test } from "node:test";
import assert from "node:assert/strict";
import { lib } from "./helpers.mjs";

const { MAX_ITEMS, buildDigest, pickNew } = lib("digest");
const now = Date.now();
const profile = { skills: ["React", "TypeScript"], desiredRoles: "Frontend Developer", yearsExperience: 4 };
const job = (over = {}) => ({
  id: "1",
  title: "Frontend Developer",
  company: "Acme",
  location: "Remote - India",
  salary: "",
  url: "https://example.com/job",
  description: "React and TypeScript. 3+ years of experience.",
  source: "company-boards",
  postedAt: new Date(now - 86_400_000).toISOString(),
  ...over,
});

test("only fresh, fitting, unseen jobs are picked", () => {
  const pick = (over, skip = new Set()) => pickNew([job(over)], profile, skip, now).items.length;
  assert.equal(pick({}), 1);
  assert.equal(pick({}, new Set(["acme::frontend developer"])), 0);
  assert.equal(pick({ postedAt: new Date(now - 9 * 86_400_000).toISOString() }), 0);
  assert.equal(pick({ postedAt: undefined }), 0);
  assert.equal(pick({ title: "Accounts Clerk", description: "Ledger work. 9+ years of experience." }), 0);
  assert.equal(pick({ url: "javascript:alert(1)" }), 0);
});

test("the email is capped, and says how many are left", () => {
  const many = Array.from({ length: 20 }, (_, i) => job({ company: `Company ${i}` }));
  const { items, total } = pickNew(many, profile, new Set(), now);
  assert.equal(items.length, MAX_ITEMS);
  const { subject, html } = buildDigest(items, total, "https://app.example", now);
  assert.match(subject, /^12 new jobs: Frontend Developer at Company/);
  assert.match(html, /8 more matched/);
  assert.match(html, /https:\/\/app\.example\/profile/);
});

test("text from a listing cannot add markup or headers", () => {
  const nasty = job({ title: '<img src=x onerror="a">\r\nBcc: x@y.z', company: "<b>A</b>", url: 'https://example.com/"><script>', source: "himalayas" });
  const { subject, html } = buildDigest([{ ...nasty, score: 80, why: "<i>" }], 1, "https://app.example", now);
  assert.doesNotMatch(html, /<img|<script|<b>A|<i>/);
  assert.doesNotMatch(subject, /[\r\n]/);
  assert.match(html, /View on Himalayas/);
});
