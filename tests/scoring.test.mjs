import { test } from "node:test";
import assert from "node:assert/strict";
import { lib } from "./helpers.mjs";

const { quickScore, requiredYears } = lib("jobScore");
const { matchesRole, matchesQuery, htmlToText, jdExcerpt } = lib("companyBoards");

test("common Indian titles are recognised", () => {
  for (const title of [
    "Software Development Engineer II",
    "MERN Stack Developer",
    "UI/UX Developer",
    "Engineer II - Web",
    "Software Engineer, Web",
  ]) {
    assert.equal(matchesRole(title, [], 4), true, title);
  }
  assert.equal(matchesRole("Engineer, Web Security", [], 4), false);
});

test("what was typed decides which titles come first", () => {
  assert.equal(matchesQuery("Java Backend Engineer", "java backend"), true);
  assert.equal(matchesQuery("Frontend Engineer", "java backend"), false);
  assert.equal(matchesQuery("Front-End Engineer", "frontend developer"), true);
  assert.equal(matchesQuery("Backend Developer", "react developer"), false);
});
const { newClaims, confirmMarkers } = lib("claimCheck");
const { isTransactional, trimForStorage, needsSorting, LOCAL_SUMMARY } = lib("inboxFilters");
const { safeHref } = lib("safeUrl");

const profile = {
  skills: ["React", "TypeScript", "Redux", "Tailwind CSS", "Git"],
  desiredRoles: "Frontend Engineer",
  yearsExperience: 4.5,
};

test("required years reads the floor of a range", () => {
  assert.equal(requiredYears("3-5 years of experience with React"), 3);
  assert.equal(requiredYears("Minimum 4+ yrs in frontend"), 4);
  assert.equal(requiredYears("no number here"), null);
});

test("a posting that fits scores above one that asks for far more", () => {
  const fit = quickScore(
    { title: "Frontend Engineer", description: "React, TypeScript and Redux. 3+ years experience." },
    profile
  );
  const reach = quickScore(
    { title: "Frontend Engineer", description: "React and TypeScript. 9+ years experience." },
    profile
  );
  assert.ok(fit.score > reach.score, `${fit.score} should beat ${reach.score}`);
  assert.ok(reach.cons.some((c) => /9\+ years/.test(c)));
});

test("a skill is matched as a whole term", () => {
  const s = quickScore({ title: "Engineer", description: "We use Google Cloud." }, { skills: ["Go"], yearsExperience: 3 });
  assert.ok(!s.pros.some((p) => /Go\b/.test(p)));
});

test("title matching: generic words no longer admit unrelated roles", () => {
  assert.equal(matchesRole("Salesforce Developer", ["react", "frontend", "developer"], 4), false);
  assert.equal(matchesRole("Backend Engineer", ["react", "developer"], 4), false);
  assert.equal(matchesRole("Frontend Platform Engineer", [], 4), true);
  assert.equal(matchesRole("Staff Frontend Engineer", [], 4), false);
  assert.equal(matchesRole("Staff Frontend Engineer", [], 9), true);
  assert.equal(matchesRole("Engineering Manager, Frontend", [], 12), false);
});

test("title hints are whole words", () => {
  assert.equal(matchesRole("Revenue Analyst", [], 4), false);
  assert.equal(matchesRole("Reactor Operator", [], 4), false);
  assert.equal(matchesRole("React.js Developer", [], 4), true);
  assert.equal(matchesRole("Vue.js Engineer", [], 4), true);
  assert.equal(matchesRole("AngularJS Developer", [], 4), true);
  assert.equal(matchesRole("Front-End Engineer", [], 4), true);
});

test("a chip design engineer is not a design engineer", () => {
  assert.equal(matchesRole("Analog Design Engineer", [], 4), false);
  assert.equal(matchesRole("Design Engineer", [], 4), true);
});

test("a profile's skill matches however a posting writes it", () => {
  const p = { skills: ["Node.js (basics)", "Tailwind CSS", "Next.js"], yearsExperience: 3 };
  const s = quickScore({ title: "Engineer", description: "Node, Tailwind and NextJS in production." }, p);
  assert.match(s.pros.join(), /Node\.js \(basics\)/);
  assert.match(s.pros.join(), /Tailwind CSS/);
  assert.match(s.pros.join(), /Next\.js/);
});

test("the word next does not count as Next.js", () => {
  const s = quickScore({ title: "Engineer", description: "Join the next generation of builders." }, { skills: ["Next.js"], yearsExperience: 3 });
  assert.ok(!s.pros.some((x) => /Next\.js/.test(x)));
});

test("a role phrase matches a hyphenated title and a short one", () => {
  const front = quickScore({ title: "Front-End Engineer", description: "x" }, { skills: [], desiredRoles: "Frontend Developer" });
  assert.ok(front.pros.some((x) => /targeting/.test(x)));
  const ui = quickScore({ title: "Senior UI Engineer", description: "x" }, { skills: [], desiredRoles: "UI Engineer" });
  assert.ok(ui.pros.some((x) => /targeting/.test(x)));
});

test("Greenhouse's escaped HTML becomes text", () => {
  assert.equal(htmlToText("&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;ul&gt;&lt;li&gt;React&lt;/li&gt;&lt;/ul&gt;").includes("- React"), true);
  const long = "About us. ".repeat(300) + "Requirements: 3+ years of React.";
  assert.match(jdExcerpt(long), /Requirements: 3\+ years/);
});

test("claims not in the original are reported", () => {
  const r = newClaims(
    "Built dashboards in React used by the sales team.",
    "Built React dashboards used by 200+ users, cutting load time 40% with GraphQL."
  );
  assert.ok(r.numbers.includes("200+"));
  assert.ok(r.numbers.some((n) => n.startsWith("40")));
  assert.deepEqual(r.technologies, ["GraphQL"]);
  assert.equal(confirmMarkers("Led a team [confirm: size] of 4 [confirm]"), 2);
});

test("transactional mail is filed locally, job mail never is", () => {
  assert.equal(isTransactional({ subject: "Your OTP is 123456", from: "bank", snippet: "" }), true);
  assert.equal(isTransactional({ subject: "Rs 500 debited from a/c", from: "HDFC", snippet: "" }), true);
  assert.equal(
    isTransactional({ subject: "Interview invitation", from: "hr@acme.com", snippet: "Use code 1234 to join" }),
    false
  );
});

test("fintech recruiters are not filed as bank mail, and a rescan recovers them", () => {
  const mail = { subject: "Senior React Developer opportunity at a UPI fintech", from: "Asha", snippet: "" };
  assert.equal(isTransactional(mail), false);
  assert.equal(
    isTransactional({ subject: "We are recruiting for our credit card platform", from: "Asha", snippet: "" }),
    false
  );
  assert.equal(needsSorting(mail, { classifiedAt: "2026-12-01", summary: LOCAL_SUMMARY }), true);
  assert.equal(needsSorting(mail, { classifiedAt: "2026-12-01", summary: "Recruiter" }), false);
  const bank = { subject: "Rs 500 debited from a/c", from: "HDFC", snippet: "" };
  assert.equal(needsSorting(bank, { classifiedAt: "2026-12-01", summary: LOCAL_SUMMARY }), false);
});

test("claim check ignores ordinary words and catches invented counts", () => {
  const plain = newClaims("Built dashboards.", "Built dashboards with less code, ready to go live, with the rest of the team.");
  assert.deepEqual(plain.technologies, []);
  assert.deepEqual(newClaims("Used NodeJS.", "Used Node.js.").technologies, []);
  assert.deepEqual(newClaims("Led the team.", "Led 12 developers across 8 React apps.").numbers, [
    "12 developers",
    "8 React apps",
  ]);
  assert.deepEqual(newClaims("Led 12 frontend developers.", "Led 12 developers.").numbers, []);
  assert.deepEqual(newClaims("Cut load time 40%.", "Cut load time 40 percent in 2019, then left.").numbers, []);
});

test("storage trim empties non-job mail and caps the list", () => {
  const many = Array.from({ length: 900 }, (_, i) => ({
    uid: String(i),
    category: i % 2 ? "not_job" : "recruiter_outreach",
    body: "x".repeat(5000),
    snippet: "s",
  }));
  const out = trimForStorage(many);
  assert.equal(out.length, 800);
  assert.ok(out.every((m) => m.category !== "not_job" || m.body === ""));
  assert.ok(out.every((m) => m.body.length <= 2000));
});

test("only http(s) links become hrefs", () => {
  assert.equal(safeHref("javascript:alert(1)"), undefined);
  assert.equal(safeHref("https://boards.greenhouse.io/x"), "https://boards.greenhouse.io/x");
  assert.equal(safeHref("not a url"), undefined);
});
