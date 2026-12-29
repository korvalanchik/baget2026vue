import assert from "node:assert/strict";
import test from "node:test";
import { filterProfiles, MAX_PROFILE_RESULTS } from "../src/calculation/profileSearch.js";

const profiles = [
  { partNo: 81234, description: "Золотий класичний", profilWidth: 45, listPrice: 120 },
  { partNo: 8123, description: "Срібний вузький", profilWidth: 20, listPrice: 80 },
  { partNo: 91234, description: "8123 декор", profilWidth: 30, listPrice: 95 },
  { partNo: 33190, description: "Технічна позиція", profilWidth: 0, listPrice: 0 },
  { partNo: 81230, description: "Золотий 8123", profilWidth: 35, listPrice: 110 },
];

test("ranks exact article, article prefix, description prefix, then contains", () => {
  assert.deepEqual(
    filterProfiles(profiles, "8123").map((profile) => profile.partNo),
    [8123, 81234, 81230, 91234],
  );
});

test("searches descriptions case-insensitively in Ukrainian", () => {
  assert.deepEqual(
    filterProfiles(profiles, "ЗОЛОТИЙ").map((profile) => profile.partNo),
    [81234, 81230],
  );
});

test("excludes the technical profile and returns no results for an empty query", () => {
  assert.deepEqual(filterProfiles(profiles, "33190"), []);
  assert.deepEqual(filterProfiles(profiles, "   "), []);
});

test("limits the result count to 40 by default", () => {
  const many = Array.from({ length: 60 }, (_, index) => ({
    partNo: 90000 + index,
    description: `Профіль ${index}`,
  }));
  assert.equal(filterProfiles(many, "профіль").length, MAX_PROFILE_RESULTS);
});
