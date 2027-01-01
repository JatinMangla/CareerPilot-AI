import { test } from "node:test";
import assert from "node:assert/strict";
import { lib } from "./helpers.mjs";

const { coversLocation, requestCount, searchHimalayas, toListing } = lib("himalayas");
const { isExpired, matchesLocation, pruneJobs, shareOut, spreadCompanies } = lib("jobFilters");
const { detectAts, isVerifiedSource } = lib("ats");

const now = Date.now();
const secs = (days) => Math.floor(now / 1000) + days * 86_400;
const link = "https://himalayas.app/companies/acme/jobs/react-developer?utm_source=api";
const api = (over = {}) => ({
  title: "React Developer",
  companyName: "Acme",
  locationRestrictions: ["India"],
  description: "<p>React &amp; TypeScript</p>",
  pubDate: secs(-2),
  expiryDate: secs(30),
  applicationLink: link,
  guid: "https://himalayas.app/companies/acme/jobs/react-developer",
  ...over,
});

test("a listing keeps the link unchanged and a stable id", () => {
  const l = toListing(api(), now);
  assert.equal(l.url, link);
  assert.equal(l.id, "hm-acme/jobs/react-developer");
  assert.match(l.description, /React & TypeScript/);
});

test("only jobs open to India, and still open, come through", () => {
  assert.equal(toListing(api({ locationRestrictions: ["United States"] }), now), null);
  assert.equal(toListing(api({ expiryDate: secs(-1) }), now), null);
  for (const where of [["India"], [], ["Germany", "India", "United States"]]) {
    const l = toListing(api({ locationRestrictions: where }), now);
    for (const wanted of ["India", "Remote", "Pune"]) assert.equal(matchesLocation(l.location, wanted), true, `${l.location} for ${wanted}`);
  }
});

test("salary reads as LPA in rupees, and in its own currency otherwise", () => {
  assert.match(toListing(api({ minSalary: 1200000, maxSalary: 1800000, currency: "INR", salaryPeriod: "annual" })).salary, /^₹12-18 LPA/);
  assert.equal(toListing(api({ minSalary: 30000, currency: "USD", salaryPeriod: "annual" })).salary, "USD 30,000 / year");
  assert.equal(toListing(api()).salary, "");
});

test("the source is asked only for places it covers", () => {
  assert.deepEqual(["India", "Bengaluru", "Remote", "London"].map(coversLocation), [true, true, true, false]);
});

test("a rate limit stops the search instead of asking again", async (t) => {
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  let calls = 0;
  globalThis.fetch = async () => (calls++, new Response("slow down", { status: 429 }));
  const failed = [];
  const queries = ["react", "frontend", "ui", "web"];
  assert.deepEqual(await searchHimalayas({ queries, onFail: (s) => failed.push(s) }), []);
  assert.ok(calls <= 4, `${calls} calls`);
  assert.equal(failed.length, requestCount(queries));
});

test("results are shared between sources, without gaps, duplicates or excluded jobs", () => {
  const jobs = (source, ...titles) => titles.map((title) => ({ title, company: "Acme", source }));
  const out = shareOut([jobs("board", "A", "B"), jobs("him", "B", "C", "D", "E"), []], 4, new Set(["acme::c"]));
  assert.deepEqual(out.map((j) => `${j.source}:${j.title}`), ["board:A", "him:D", "board:B", "him:E"]);
});

test("one employer cannot fill the top of the list, and none of its jobs are lost", () => {
  const jobs = [
    ...["A", "B", "C", "D", "E"].map((title) => ({ title, company: title === "B" ? "Acme Pvt Ltd" : "Acme" })),
    { title: "F", company: "Other" },
    ...["G", "H", "I", "J"].map((title) => ({ title, company: "Unknown" })),
  ];
  const order = (list) => list.map((j) => j.title).join("");
  assert.equal(order(spreadCompanies(jobs)), "ABCFGHIJDE");
  assert.equal(order(shareOut([jobs], 4)), "ABCF");
  assert.equal(shareOut([jobs.slice(0, 5)], 10).length, 5);
});

test("a closed listing is dropped unless an application refers to it", () => {
  const job = (id, days) => ({ id, matchScore: 90, aiScored: true, foundAt: now, expiresAt: new Date(now + days * 86_400_000).toISOString() });
  assert.deepEqual(pruneJobs([job("open", 5), job("closed", -1), job("used", -1)], new Set(["used"]), now).map((j) => j.id), ["open", "used"]);
  assert.equal(isExpired({}), false);
});

test("it can be prepared for, but never filled by the agent", () => {
  assert.equal(isVerifiedSource("himalayas"), true);
  assert.deepEqual([detectAts(link).kind, detectAts(link).autoFill], ["portal", false]);
});
