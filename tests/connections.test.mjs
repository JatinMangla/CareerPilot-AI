import { test } from "node:test";
import assert from "node:assert/strict";
import { lib } from "./helpers.mjs";

const { askPlan, contactsAt, indexContacts, parseConnections } = lib("connections");

const CSV = `\uFEFFNotes:
"When exporting your connection data, you may notice that some of the email addresses are missing."

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Asha,Rao,https://www.linkedin.com/in/asha,asha@private.example,Razorpay,"Engineer, ""Payments""",01 Dec 2026
Vik,Shah,https://www.linkedin.com/in/vik,,Razorpay Software Private Limited,Talent Partner,02 Dec 2026
,,,,,,03 Dec 2026
Meera,Iyer,https://www.linkedin.com/in/meera,,Metabase,Designer,04 Dec 2026
Om,Das,https://www.linkedin.com/in/om,,Freelance,Developer,05 Dec 2026
Lee,Wong,https://www.linkedin.com/in/lee,,Amazon Web Services (AWS),"Manager
Sales",06 Dec 2026
`;

test("LinkedIn's file is read, without the email addresses", () => {
  const list = parseConnections(CSV);
  assert.deepEqual(list.map((c) => c.name), ["Asha Rao", "Vik Shah", "Meera Iyer", "Om Das", "Lee Wong"]);
  assert.equal(list[0].position, 'Engineer, "Payments"');
  assert.doesNotMatch(JSON.stringify(list), /private\.example/);
  assert.deepEqual(parseConnections(CSV.replace(/\n/g, "\r\n")).length, 5);
});

test("another file is refused with a message to act on", () => {
  assert.throws(() => parseConnections("a,b\n1,2"), /Connections\.csv/);
});

test("people are matched by employer, engineers first, and look-alikes are not", () => {
  const index = indexContacts(parseConnections(CSV));
  const at = (company) => contactsAt(company, index).map((c) => c.name);
  assert.deepEqual(at("Razorpay"), ["Asha Rao", "Vik Shah"]);
  assert.deepEqual(at("Amazon"), ["Lee Wong"]);
  assert.deepEqual(at("Meta"), []);
  assert.deepEqual(at("Freelance"), []);
  assert.deepEqual(at(""), []);
});

test("the ask says only what the profile says", () => {
  const job = { title: "Frontend Engineer", company: "Razorpay", url: "https://x.example/1", description: "We use TypeScript and React." };
  const profile = { name: "J M", skills: ["Git", "React", "TypeScript", "Node.js (basics)"], yearsExperience: 4 };
  const plan = askPlan({ name: "Asha Rao", company: "Razorpay", position: "Engineer", url: "" }, job, profile);
  assert.match(plan.referralMessage, /^Hi Asha,/);
  assert.match(plan.referralMessage, /I have 4 years of experience with React and TypeScript, and/);
  assert.match(plan.referralMessage, /https:\/\/x\.example\/1/);
  const bare = askPlan({ name: "Asha", company: "R", position: "", url: "" }, job, { name: "J M", skills: [] });
  assert.doesNotMatch(bare.referralMessage, /undefined|I have ,|I have  /);
});
