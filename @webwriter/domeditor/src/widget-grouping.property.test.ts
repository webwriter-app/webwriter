// @vitest-environment node
import fc from "fast-check"
import {expect, it} from "vitest"
import {propertyOptions} from "./property.test-utils"
import {defaultGroupingRules, formWidgetGroups} from "./widget-grouping.js"

it("checks every eligibility and membership relation for three participants and two groups", () => {
  const users = ["ada", "constructor", "__proto__"]
  const subsets = Array.from({length: 2 ** users.length}, (_, mask) => users.filter((_, i) => mask & (1 << i)))
  for(const active of subsets) for(const left of subsets) for(const right of subsets) {
    const groups = [{id: "a", name: "A", members: left}, {id: "b", name: "B", members: right}]
    const context = {
      canManage: false, participants: users.map(id => ({id, active: active.includes(id)})),
      groups, groupings: [{id: "pair", name: "Pair", groups: ["a", "b"]}],
    }
    // Existing catalogues can include excluded users. Manual rosters must
    // already contain only eligible people. Neither may assign one person twice.
    const overlap = active.some(id => left.includes(id) && right.includes(id))
    const excluded = [...left, ...right].some(id => !active.includes(id))
    for(const method of ["manual", "existing"] as const) {
      const rules = {...defaultGroupingRules("pair"), method, manualGroups: groups, existingGroupingId: "pair"}
      const label = JSON.stringify({method, active, left, right})
      if(overlap || method === "manual" && excluded) {
        expect(() => formWidgetGroups(rules, context), label).toThrow(/eligible participant|more than one/)
        continue
      }
      const {groups: actual, assignments} = formWidgetGroups(rules, context)
      const expected = groups.map(group => ({...group, members: group.members.filter(id => active.includes(id))}))
      expect(actual, label).toEqual(expected)
      const entries = expected.flatMap(group => group.members.map(id => [id, group.id] as const))
      expect(new Map(Object.entries(assignments)), label).toEqual(new Map(entries))
    }
  }
})

it("partitions eligible learners evenly and independently of the roster order", () => {
  const participant = fc.record({
    excludedBy: fc.constantFrom("none", "none", "role", "cohort", "inactive"),
    membership: fc.constantFrom("roster", "catalogue", "neither"),
  })
  const options = fc.record({
    number: fc.integer({min: 1, max: 10}), preventSmallGroup: fc.boolean(),
    allocateBy: fc.constantFrom("random", "firstname", "lastname", "idnumber"), seed: fc.string({maxLength: 10}),
  })
  fc.assert(fc.property(fc.array(participant, {maxLength: 35}), options, (people, config) => {
    const roster = people.map(({excludedBy, membership}, i) => ({
      id: "p" + i, active: excludedBy !== "inactive", firstName: "Alex", lastName: String(i % 3), idNumber: String(i),
      roles: excludedBy === "role" ? [] : ["learner"], cohorts: excludedBy === "cohort" ? [] : ["red"],
      groups: membership === "roster" ? ["source"] : [],
    }))
    const members = roster.filter((_, i) => people[i].membership === "catalogue").map(p => p.id)
    const context = {canManage: false, participants: roster, groups: [{id: "source", name: "Source", members}],
      groupings: [{id: "class", name: "Class", groups: ["source"]}]}
    for(const grouped of [true, false]) {
      const rules = {...defaultGroupingRules(config.seed), ...config, roleId: "learner", cohortId: "red",
        sourceGroupingId: grouped ? "class" : "", ignoreGrouped: !grouped}
      const eligible = roster.filter((_, i) => people[i].excludedBy === "none" && (people[i].membership !== "neither") === grouped)
      const result = formWidgetGroups(rules, context)
      expect(formWidgetGroups(rules, {...context, participants: [...roster].reverse()})).toEqual(result)
      const assigned = result.groups.flatMap(group => group.members)
      expect(assigned.sort()).toEqual(eligible.map(person => person.id).sort())
      for(const group of result.groups) for(const id of group.members) expect(result.assignments[id]).toBe(group.id)
      const remainder = eligible.length % config.number
      const merge = config.preventSmallGroup && eligible.length > config.number && remainder > 0 && 10 * remainder < 7 * config.number
      expect(result.groups).toHaveLength(Math.ceil(eligible.length / config.number) - Number(merge))
      const sizes = result.groups.map(group => group.members.length)
      if(sizes.length) expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1)
    }
  }), propertyOptions(60))
})
