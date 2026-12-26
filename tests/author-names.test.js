import { test } from "node:test";
import assert from "node:assert/strict";

const { cleanAuthorName, cleanAuthors } = await import("../src/lib/authorNames.js");
const { formatAuthorsForScholar } = await import("../src/modules/scholar/scholar.service.js");

// Every honorific form found on www.ijsds.org on 26 Dec 2026.
const LIVE = [
  ["Abu, Christian Ukeame, PhD ", "Abu, Christian Ukeame"],
  ["Adeoti A. B. PhD", "Adeoti A. B."],
  ["Dr Obuzor Mezewo", "Obuzor Mezewo"],
  ["Dr Patience Obunezi Odungweru ", "Patience Obunezi Odungweru"],
  ["Dr. Leton De-Great, Kasi Blessing", "Leton De-Great, Kasi Blessing"],
  ["Dr. Mackintosh, Chinyere Linda (Ph.D)", "Mackintosh, Chinyere Linda"],
  ["Dr. URIEN, James", "URIEN, James"],
  ["Emeodu, Elijah Nwabueze (Ph.D)", "Emeodu, Elijah Nwabueze"],
  ["Evelyn I UK-Azaka, PhD", "Evelyn I UK-Azaka"],
  ["Mina Margaret Ogbanga (PhD)", "Mina Margaret Ogbanga"],
  ["Onya, Reason, PhD", "Onya, Reason"],
  ["PROFESSOR CHINWE NWANNA", "CHINWE NWANNA"],
  ["Professor Mina Margaret Ogbanga", "Mina Margaret Ogbanga"],
  ["Rev. Sr. Felicia Ozoeme", "Felicia Ozoeme"],
  ["Sw. Chioma Okwuchi M boho", "Chioma Okwuchi M boho"],
  ["Vivian Aliemeke Yuka, PhD", "Vivian Aliemeke Yuka"],
];

const OTHER_FORMS = [
  ["Dr. (Mrs.) Jane Doe", "Jane Doe"],
  ["Prof. Dr. Hans Müller", "Hans Müller"],
  ["Assoc. Prof. Kemi Ade", "Kemi Ade"],
  ["Rev. Fr. Dr. John Okeke", "John Okeke"],
  ["Chief (Dr.) Ade Bello, FCA, FNIM", "Ade Bello"],
  ["Engr. Musa Bello, MNSE", "Musa Bello"],
  ["Barr. Ngozi Eze LLB", "Ngozi Eze"],
  ["Alhaji Musa Sani mni", "Musa Sani"],
  ["Okon, Grace (Mrs.)", "Okon, Grace"],
  ["Smith, Dr", "Smith"],
  ["Dr.Ade Bello", "Ade Bello"],
  ["OBARA RONALD PHD", "OBARA RONALD"],
  ["Adeyemi O.A. Ph.D.", "Adeyemi O.A."],
  ["Ada Obi, MBA", "Ada Obi"],
];

// Real names that look like titles or degrees must not change.
const UNCHANGED = [
  "Justice Okoro", "Prince Ade", "Amartya Sen", "Sen Amartya", "Imam Ibrahim", "He Wei",
  "Eze Obi", "John Mba", "Okafor, Mba", "Mba Chidi", "Drake Smith", "Bishop, John",
  "Okoro, M.A.", "John MA", "John Smith Sr.", "Victoria Folake IYANDA", "Kleber Aparecido da Silva",
  "Dr", "Sister", "Ph.D",
];

test("strips every honorific form seen on the live site", () => {
  for (const [input, expected] of LIVE) assert.equal(cleanAuthorName(input), expected, input);
});

test("strips other common title and degree forms", () => {
  for (const [input, expected] of OTHER_FORMS) assert.equal(cleanAuthorName(input), expected, input);
});

test("leaves real names alone", () => {
  for (const name of UNCHANGED) assert.equal(cleanAuthorName(name), name, name);
});

test("handles empty values", () => {
  assert.equal(cleanAuthorName(null), "");
  assert.equal(cleanAuthorName(undefined), "");
  assert.equal(cleanAuthorName("   "), "");
});

test("cleanAuthors only changes the name", () => {
  const input = [{ name: "Dr. Ada Obi (PhD)", email: "a@b.c", affiliation: "RSU" }];
  assert.deepEqual(cleanAuthors(input), [{ name: "Ada Obi", email: "a@b.c", affiliation: "RSU" }]);
  assert.equal(input[0].name, "Dr. Ada Obi (PhD)");
});

test("scholar metadata uses cleaned names", () => {
  const [a, b] = formatAuthorsForScholar([
    { name: "Dr. Mackintosh, Chinyere Linda (Ph.D)" },
    { name: "Rev. Sr. Felicia Ozoeme" },
  ]);
  assert.equal(a.formattedName, "Mackintosh, Chinyere Linda");
  assert.equal(b.formattedName, "Ozoeme, Felicia");
});
