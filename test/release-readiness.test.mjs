import { test } from "node:test";
import assert from "node:assert/strict";
import { assessReadiness } from "../server/release-readiness.mjs";
const now=Date.parse("2026-12-11T00:00:00Z");
test("empty state is valid",()=>assert.equal(assessReadiness({articles:{},assignments:[],runs:[]},now).status,"no-issues-detected"));
test("missing citation blocks readiness and no identifiers leak",()=>{const out=assessReadiness({articles:{},assignments:[{pmid:"secret-id",reviewer:"private@example.com"}],runs:[]},now);assert.equal(out.status,"blocked");assert.equal(out.counts.missingCitation,1);assert.doesNotMatch(JSON.stringify(out),/secret-id|private@example/);});
test("overdue and unassigned active work",()=>{const out=assessReadiness({articles:{a:{}},assignments:[{pmid:"a",dueAt:"2026-12-10"},{pmid:"a",status:"Complete",dueAt:"2026-12-10"}],runs:[]},now);assert.equal(out.status,"attention");assert.equal(out.counts.overdue,1);assert.equal(out.counts.unassigned,1);});
test("historical failures do not block readiness",()=>{const out=assessReadiness({articles:{},assignments:[],runs:[{status:"Failed",windows:[{expected:4,retrieved:2}]}]},now);assert.equal(out.status,"no-issues-detected");assert.equal(out.counts.incompleteWindows,1);});
test("malformed state fails closed",()=>assert.throws(()=>assessReadiness({}),TypeError));
