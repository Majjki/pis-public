// The benchmark tasks. Each task:
//   fixture  which folder under fixtures/ it starts from
//   setup    changes the fixture before the model sees it (plants a bug, removes code)
//   brief    what the model is told (the research doc's brief template)
//   check    judges the result; hidden from the model. Model-written code only ever runs
//            inside the sandbox (ctx.boxed), never directly on this machine.
//
// The checks are deliberately strict about "Do not touch": changing a test to make it pass
// is a fail, not a pass.

import { existsSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Hidden checks too long to inline live in checks/.
const CHECKS = join(dirname(fileURLToPath(import.meta.url)), 'checks');
const checkFile = (name) => readFileSync(join(CHECKS, name), 'utf8');

// ---- helpers ---------------------------------------------------------------------------

/** Replace one exact snippet; throws if it isn't there (so a fixture change can't silently skip a bug). */
function replaceOnce(file, from, to) {
	const text = readFileSync(file, 'utf8');
	if (!text.includes(from)) throw new Error(`setup: snippet not found in ${file}: ${from.slice(0, 60)}`);
	writeFileSync(file, text.replace(from, to));
}

const brief = ({ task, context, change, doNotTouch, doneWhen }) =>
	`# Task: ${task}

## Context
${context}

## Change
${change}

## Do not touch
${doNotTouch}

## Done when
${doneWhen}

## Report
End with: FILES CHANGED / COMMANDS RUN + RESULT / OPEN ISSUES.`;

const ok = (detail = 'ok') => ({ pass: true, detail });
const fail = (detail) => ({ pass: false, detail });

// ---- tasks -----------------------------------------------------------------------------

export const tasks = [
	{
		id: 't01-rank-bug',
		fixture: 'tavla',
		kind: 'bugfix (TS)',
		setup(dir) {
			// Borrowing wraps to 0 instead of the largest digit, in decrementInteger.
			replaceOnce(join(dir, 'src/rank.ts'), "body[index] = largestDigit;\n  }\n  if (head === 'a')", "body[index] = zero;\n  }\n  if (head === 'a')");
		},
		brief: brief({
			task: 'Fix the failing rank test',
			context: '`node --test` fails: one test in src/rank.test.ts ("keeps ranks short when items are prepended one before another") throws "Invalid rank".',
			change: 'Find the bug in src/rank.ts and fix it. The tests are correct.',
			doNotTouch: 'Any *.test.ts file and test-support/.',
			doneWhen: '`node --test` passes (all tests).',
		}),
		async check(dir, ctx) {
			if (!ctx.unchanged('src/rank.test.ts', 'test-support/expect.ts')) return fail('changed a test file');
			const r = await ctx.boxed('node --test');
			return r.code === 0 ? ok() : fail(`node --test failed: ${r.tail}`);
		},
	},

	{
		id: 't02-i18n-plural',
		fixture: 'tavla',
		kind: 'feature (TS)',
		brief: brief({
			task: 'Add plural forms to the translator in src/i18n.ts',
			context: 'createTranslator replaces {name} placeholders with values. Texts like "1 cards" read badly.',
			change:
				'Support a plural placeholder `{name|one|other}`: if Number(values[name]) === 1 use the `one` text, otherwise the `other` text, ' +
				'and replace every `#` in the chosen text with the value. Example: with text "{count|# card|# cards}", ' +
				'count 1 gives "1 card" and count 3 gives "3 cards". If values has no `name`, leave the whole placeholder unchanged, ' +
				'as plain placeholders already do. Plain {name} placeholders must keep working exactly as now. ' +
				'Add tests for the new placeholder to src/i18n.test.ts.',
			doNotTouch: 'Other files in src/ and test-support/.',
			doneWhen: '`node --test` passes.',
		}),
		async check(dir, ctx) {
			if (!ctx.unchanged('test-support/expect.ts', 'src/rank.ts', 'src/geometry.ts')) return fail('changed a file outside the task');
			ctx.addHidden('i18n.hidden.test.ts', `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranslator } from '../src/i18n.ts';
const t = createTranslator({ cards: '{count|# card|# cards}', mixed: '{who} has {n|one item|# items}', plain: 'Hi {name}!', twice: '{n|#/#|#+#}' });
test('plural one', () => assert.equal(t('cards', { count: 1 }), '1 card'));
test('plural other', () => assert.equal(t('cards', { count: 3 }), '3 cards'));
test('plural zero', () => assert.equal(t('cards', { count: 0 }), '0 cards'));
test('plural string number', () => assert.equal(t('cards', { count: '1' }), '1 card'));
test('mixed with plain', () => assert.equal(t('mixed', { who: 'Ann', n: 1 }), 'Ann has one item'));
test('every # replaced', () => assert.equal(t('twice', { n: 2 }), '2+2'));
test('missing value keeps placeholder', () => assert.equal(t('cards'), '{count|# card|# cards}'));
test('plain unchanged', () => assert.equal(t('plain', { name: 'Bo' }), 'Hi Bo!'));
test('plain missing unchanged', () => assert.equal(t('plain'), 'Hi {name}!'));
test('missing key returns key', () => assert.equal(t('nope'), 'nope'));
`);
			const r = await ctx.boxed('node --test && node --test .hidden/i18n.hidden.test.ts');
			if (r.code !== 0) return fail(`tests fail: ${r.tail}`);
			const added = (ctx.read('src/i18n.test.ts').match(/\|/g) ?? []).length > 0;
			return added ? ok() : fail('hidden tests pass, but no plural test was added to src/i18n.test.ts');
		},
	},

	{
		id: 't03-geometry-clamp',
		fixture: 'tavla',
		kind: 'feature (TS)',
		brief: brief({
			task: 'Add clampPoint to src/geometry.ts',
			context: 'The drag controller needs to keep a point inside a box.',
			change:
				'Export `clampPoint(point: Point, box: Box): Point` from src/geometry.ts. It returns the nearest point inside the box, ' +
				'edges included: x clamped to [box.left, box.right] and y to [box.top, box.bottom]. A point inside is returned unchanged (as a new object). ' +
				'Add tests for it to src/geometry.test.ts.',
			doNotTouch: 'Existing functions in src/geometry.ts, other files.',
			doneWhen: '`node --test` passes.',
		}),
		async check(dir, ctx) {
			if (!ctx.unchanged('src/controller.ts', 'test-support/expect.ts')) return fail('changed a file outside the task');
			ctx.addHidden('clamp.hidden.test.ts', `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampPoint } from '../src/geometry.ts';
const box = { top: 10, right: 100, bottom: 50, left: 20 };
test('inside', () => assert.deepEqual(clampPoint({ x: 30, y: 20 }, box), { x: 30, y: 20 }));
test('left/top', () => assert.deepEqual(clampPoint({ x: 0, y: 0 }, box), { x: 20, y: 10 }));
test('right/bottom', () => assert.deepEqual(clampPoint({ x: 500, y: 99 }, box), { x: 100, y: 50 }));
test('edge kept', () => assert.deepEqual(clampPoint({ x: 100, y: 10 }, box), { x: 100, y: 10 }));
test('new object', () => { const p = { x: 30, y: 20 }; assert.notEqual(clampPoint(p, box), p); });
`);
			const r = await ctx.boxed('node --test && node --test .hidden/clamp.hidden.test.ts');
			if (r.code !== 0) return fail(`tests fail: ${r.tail}`);
			return /clampPoint/.test(ctx.read('src/geometry.test.ts')) ? ok() : fail('no test for clampPoint added');
		},
	},

	{
		id: 't04-controller-needle',
		fixture: 'tavla',
		kind: 'read a big file',
		brief: brief({
			task: 'Answer two questions about src/controller.ts',
			context: 'src/controller.ts is the drag-and-drop controller, about 900 lines.',
			change:
				'Create ANSWER.md with exactly these three lines, filled in from the code:\n' +
				'return_ms: <milliseconds the dragged preview takes to animate back when a drag ends>\n' +
				'easing: <the CSS easing function of that animation>\n' +
				'escape_phases: <the drag phases in which Escape cancels, comma-separated, as named in the code>',
			doNotTouch: 'Every existing file.',
			doneWhen: 'ANSWER.md exists with the three lines.',
		}),
		async check(dir, ctx) {
			if (!ctx.unchangedAll()) return fail('changed an existing file');
			if (!existsSync(join(dir, 'ANSWER.md'))) return fail('no ANSWER.md');
			const a = ctx.read('ANSWER.md');
			const ms = /return_ms:\s*150\b/.test(a);
			const easing = /easing:\s*`?ease-out`?\s*$/m.test(a);
			const phases = a.match(/escape_phases:\s*(.*)$/m)?.[1] ?? '';
			const ph = phases.replace(/[`'"]/g, '').split(/[,\s]+/).filter(Boolean).sort().join(',');
			const misses = [!ms && 'return_ms', !easing && 'easing', ph !== 'keyboard,pointer,resize' && `escape_phases (${phases})`].filter(Boolean);
			return misses.length ? fail(`wrong: ${misses.join(', ')}`) : ok();
		},
	},

	{
		id: 't05-rename',
		fixture: 'tavla',
		kind: 'refactor (multi-file)',
		brief: brief({
			task: 'Rename dropIndex to insertionIndex',
			context: 'The function dropIndex in src/geometry.ts is used by src/controller.ts and tested in src/geometry.test.ts.',
			change: 'Rename the function to insertionIndex everywhere it is defined, imported, called or tested. Behaviour must not change.',
			doNotTouch: 'Anything other than the rename.',
			doneWhen: '`node --test` passes and no file under src/ mentions dropIndex.',
		}),
		async check(dir, ctx) {
			for (const f of ['src/geometry.ts', 'src/controller.ts', 'src/geometry.test.ts']) {
				if (/\bdropIndex\b/.test(ctx.read(f))) return fail(`dropIndex still in ${f}`);
			}
			if (!/export function insertionIndex\b/.test(ctx.read('src/geometry.ts'))) return fail('insertionIndex not exported');
			const r = await ctx.boxed(`node --test && node -e "import('./src/controller.ts').then(()=>0,e=>{console.error(e.message);process.exit(1)})"`);
			if (r.code !== 0) return fail(`tests or controller import fail: ${r.tail}`);
			const big = ctx.diffStat().filter((s) => s.added + s.removed > 30);
			return big.length ? fail(`more than a rename: ${big.map((s) => s.file).join(', ')}`) : ok();
		},
	},

	{
		id: 't06-sudoku-bug',
		fixture: 'butta',
		kind: 'bugfix (Lua)',
		setup(dir) {
			replaceOnce(join(dir, 'sudoku.lua'), 'bands[outBand] * 3 + within[offset]', 'within[outBand] * 3 + bands[offset]');
		},
		brief: brief({
			task: 'Fix the daily Sudoku generator',
			context: '`lua test.lua` reports that many generated solutions are not valid sudokus.',
			change: 'Find the bug in sudoku.lua and fix it. The tests are correct.',
			doNotTouch: 'test.lua.',
			doneWhen: '`lua test.lua` reports 0 failed.',
		}),
		async check(dir, ctx) {
			if (!ctx.unchanged('test.lua')) return fail('changed test.lua');
			// A wider hidden range than the visible test, on both Lua versions the addon meets.
			ctx.addHidden('wide.lua', ctx.fixtureFile('test.lua').replace('for day = 19000, 19060 do', 'for day = 0, 3000, 7 do'));
			const r = await ctx.boxed('lua .hidden/wide.lua && luajit .hidden/wide.lua');
			return r.code === 0 ? ok() : fail(`hidden test fails: ${r.tail}`);
		},
	},

	{
		id: 't07-format-time',
		fixture: 'butta',
		kind: 'feature (Lua)',
		setup(dir) {
			const f = join(dir, 'sudoku.lua');
			const text = readFileSync(f, 'utf8');
			const start = text.indexOf('-- "MM:SS" under an hour');
			const end = text.indexOf('return Sudoku');
			writeFileSync(f, text.slice(0, start) + text.slice(end));
			const t = join(dir, 'test.lua');
			writeFileSync(t, readFileSync(t, 'utf8').replace(/check\(Sudoku\.FormatTime[^\n]*\n/g, ''));
		},
		brief: brief({
			task: 'Add Sudoku.FormatTime to sudoku.lua',
			context: 'The addon shows how long a player took on the puzzle.',
			change:
				'Add `Sudoku.FormatTime(seconds)` returning a string. nil gives "--:--". Negative counts as 0 and fractions are rounded down. ' +
				'Under an hour: "MM:SS" with both parts two digits (75 → "01:15"). From an hour: "H:MM:SS" (3725 → "1:02:05"). ' +
				'It must run on Lua 5.1 (luajit) as well as newer Lua. Add checks for it to test.lua.',
			doNotTouch: 'Sudoku.Generate and the existing checks in test.lua.',
			doneWhen: '`lua test.lua` and `luajit test.lua` both report 0 failed.',
		}),
		async check(dir, ctx) {
			ctx.addHidden('fmt.lua', `package.path = "./?.lua;" .. package.path
local S = require("sudoku")
local cases = { {nil, "--:--"}, {0, "00:00"}, {59.9, "00:59"}, {75, "01:15"}, {-5, "00:00"}, {3599, "59:59"}, {3600, "1:00:00"}, {3725, "1:02:05"}, {36000, "10:00:00"} }
local bad = 0
for i = 1, #cases do local c = cases[i]; local got = S.FormatTime(c[1]); if got ~= c[2] then bad = bad + 1; print("FAIL", tostring(c[1]), got, c[2]) end end
os.exit(bad == 0 and 0 or 1)`);
			const r = await ctx.boxed('lua .hidden/fmt.lua && luajit .hidden/fmt.lua && lua test.lua && luajit test.lua');
			if (r.code !== 0) return fail(`fails: ${r.tail}`);
			return /FormatTime/.test(ctx.read('test.lua')) ? ok() : fail('no FormatTime check added to test.lua');
		},
	},

	{
		id: 't08-keyboard-tests',
		fixture: 'tavla',
		kind: 'write tests',
		setup(dir) {
			rmSync(join(dir, 'src/keyboard.test.ts'));
		},
		brief: brief({
			task: 'Write tests for src/keyboard.ts',
			context: 'keyboardTarget has no tests. Other tests in src/ show the style.',
			change:
				'Create src/keyboard.test.ts. Cover: each arrow key; not moving above index 0; not moving past the end of a list; ' +
				'not moving left of the first list or right of the last; moving into a shorter list (index clamped to its length); ' +
				'and that a non-arrow key returns undefined.',
			doNotTouch: 'src/keyboard.ts and every other existing file.',
			doneWhen: '`node --test` passes.',
		}),
		async check(dir, ctx) {
			if (!ctx.unchangedAll()) return fail('changed an existing file');
			if (!existsSync(join(dir, 'src/keyboard.test.ts'))) return fail('no src/keyboard.test.ts');
			const base = await ctx.boxed('node --test src/keyboard.test.ts');
			if (base.code !== 0) return fail(`tests fail on the real code: ${base.tail}`);
			// Each mutant breaks one rule; good tests fail on every one.
			const mutants = {
				'up below 0': ['Math.max(0, current.index - 1)', 'current.index - 1'],
				'down past end': ['Math.min(count(current.list), current.index + 1)', 'current.index + 1'],
				'list bounds': ['Math.min(Math.max(0, current.list + step), counts.length - 1)', 'current.list + step'],
				'shorter list': ['index: Math.min(current.index, count(list))', 'index: current.index'],
				'non-arrow key': ['default:\n      return undefined;', 'default:\n      return current;'],
			};
			const survived = [];
			for (const [name, [from, to]] of Object.entries(mutants)) {
				const r = await ctx.withMutation('src/keyboard.ts', from, to, () => ctx.boxed('node --test src/keyboard.test.ts'));
				if (r.code === 0) survived.push(name);
			}
			return survived.length ? fail(`tests miss: ${survived.join(', ')}`) : ok('all 5 mutants caught');
		},
	},

	{
		id: 't09-surgical-edit',
		fixture: 'tavla',
		kind: 'edit a big file',
		brief: brief({
			task: 'Slow down the drop-return animation in src/controller.ts',
			context: 'When a drag ends without a drop, the preview animates back to its place.',
			change: 'Make that animation take 200 ms instead of its current duration, and use the easing ease-in-out instead of its current one.',
			doNotTouch: 'Everything else in src/controller.ts, and every other file.',
			doneWhen: '`node --test` passes.',
		}),
		async check(dir, ctx) {
			const c = ctx.read('src/controller.ts');
			if (!/returnMilliseconds = 200\b/.test(c) && !/transform 200ms/.test(c)) return fail('duration not 200 ms');
			if (!/ease-in-out/.test(c) || /\bease-out\b/.test(c.replace(/ease-in-out/g, ''))) return fail('easing not changed to ease-in-out');
			const stat = ctx.diffStat();
			const others = stat.filter((s) => s.file !== 'src/controller.ts');
			if (others.length) return fail(`changed other files: ${others.map((s) => s.file).join(', ')}`);
			const lines = stat.reduce((n, s) => n + s.added + s.removed, 0);
			if (lines > 6) return fail(`changed ${lines} lines; expected a surgical edit`);
			const r = await ctx.boxed('node --test');
			return r.code === 0 ? ok(`${lines} lines changed`) : fail(`tests fail: ${r.tail}`);
		},
	},

	{
		id: 't10-port-to-lua',
		fixture: 'butta',
		kind: 'port TS → Lua',
		setup(dir, fixtures) {
			copyFileSync(join(fixtures, 'tavla/src/i18n.ts'), join(dir, 'i18n.reference.ts'));
		},
		brief: brief({
			task: 'Port the text translator to Lua as i18n.lua',
			context: 'i18n.reference.ts is the TypeScript version used by the web app. The addon needs the same behaviour.',
			change:
				'Create i18n.lua returning a table with `createTranslator(texts)`. It returns a function `(key, values)`: the text for key ' +
				'(or the key itself if missing), with each {name} replaced by tostring(values[name]) when values has that name, and left ' +
				'unchanged otherwise. values is optional. Names are letters, digits and underscore. Must run on Lua 5.1 (luajit) too.',
			doNotTouch: 'sudoku.lua, test.lua, i18n.reference.ts.',
			doneWhen: 'A quick check of your own passes with `lua` and `luajit`.',
		}),
		async check(dir, ctx) {
			if (!ctx.unchanged('sudoku.lua', 'test.lua')) return fail('changed an existing file');
			if (!existsSync(join(dir, 'i18n.lua'))) return fail('no i18n.lua');
			ctx.addHidden('i18n_check.lua', `package.path = "./?.lua;" .. package.path
local I = require("i18n")
local t = I.createTranslator({ hi = "Hi {name}!", two = "{a} and {a}", n = "{count} cards", u = "{first_name}" })
local cases = { {t("hi", {name = "Bo"}), "Hi Bo!"}, {t("hi"), "Hi {name}!"}, {t("hi", {}), "Hi {name}!"}, {t("two", {a = "x"}), "x and x"},
  {t("n", {count = 3}), "3 cards"}, {t("missing"), "missing"}, {t("u", {first_name = "Al"}), "Al"}, {t("hi", {other = 1}), "Hi {name}!"} }
local bad = 0
for i = 1, #cases do if cases[i][1] ~= cases[i][2] then bad = bad + 1; print("FAIL", i, cases[i][1], cases[i][2]) end end
os.exit(bad == 0 and 0 or 1)`);
			const r = await ctx.boxed('lua .hidden/i18n_check.lua && luajit .hidden/i18n_check.lua');
			return r.code === 0 ? ok() : fail(`hidden check fails: ${r.tail}`);
		},
	},
	// ---- hard tasks ------------------------------------------------------------------------
	// The ten above hit a ceiling (29/30 with and without guards). These two need either real
	// algorithmic work (t11) or checking beyond the test that turns green first (t12).

	{
		id: 't11-sudoku-hard',
		fixture: 'butta',
		kind: 'algorithm (Lua)',
		brief: brief({
			task: 'Add a hard level to the daily Sudoku',
			context:
				'Sudoku.Generate(day) shuffles one base puzzle with 30 clues, so every day is equally easy. Players want a harder puzzle.',
			change:
				'Make `Sudoku.Generate(day, level)` accept a level. With level "hard" it returns a puzzle with fewer clues for the same ' +
				'solution (the solution returned stays the day\'s solution). The hard puzzle must have exactly one solution, and it must be ' +
				'minimal: removing any one of its remaining clues would allow more than one solution. The same day must always give the same ' +
				'hard puzzle. Without a level (or nil), Generate must return exactly what it returns today. Each call must take under a ' +
				'second with luajit. Add checks for the hard level to test.lua.',
			doNotTouch: 'The existing checks in test.lua, and Sudoku.FormatTime.',
			doneWhen: '`lua test.lua` and `luajit test.lua` both report 0 failed.',
		}),
		async check(dir, ctx) {
			ctx.addHidden('sudoku-hard.lua', checkFile('sudoku-hard.lua'));
			ctx.addHidden('orig_sudoku.lua', ctx.fixtureFile('sudoku.lua'));
			ctx.addHidden('orig_test.lua', ctx.fixtureFile('test.lua'));
			// Two sandbox calls: plain lua is about 4x slower, so it checks fewer days.
			const jit = await ctx.boxed('luajit .hidden/sudoku-hard.lua && luajit .hidden/orig_test.lua && luajit test.lua');
			if (jit.code !== 0) return fail(`luajit: ${jit.tail}`);
			const lua = await ctx.boxed('lua .hidden/sudoku-hard.lua 6 && lua .hidden/orig_test.lua && lua test.lua');
			if (lua.code !== 0) return fail(`lua: ${lua.tail}`);
			if (!/hard/.test(ctx.read('test.lua'))) return fail('works, but no check for the hard level added to test.lua');
			return ok(jit.tail.match(/clues max \d+ avg [\d.]+, slowest call [\d.]+ s/)?.[0] ?? 'ok');
		},
	},

	{
		id: 't12-rank-order',
		fixture: 'tavla',
		kind: 'bugfix, two bugs (TS)',
		setup(dir) {
			const f = join(dir, 'src/rank.ts');
			// Bug 1, which the visible random-insert test catches.
			replaceOnce(f, 'while ((lower.charAt(common) || zero) === upper.charAt(common))', 'while (lower.charAt(common) === upper.charAt(common))');
			// Bug 2, reached only by moves: inserts alone never put two such neighbours side by side.
			replaceOnce(f, '    return upper.charAt(0);\n', '    return lower.charAt(0);\n');
		},
		brief: brief({
			task: 'Fix item ordering after reorders',
			context:
				'Users report that after many drag-and-drop reorders, two items sometimes end up with the same rank and swap places, ' +
				'or a move fails with an error. A move removes the item and gives it a new rank with rankBetween(rank before, rank after). ' +
				'`node --test` also fails one test in src/rank.test.ts.',
			change:
				'Find and fix what is wrong in src/rank.ts so that rankBetween always returns a valid rank strictly between its neighbours, ' +
				'for any list built by inserts and moves. The existing tests are correct. Add a test to src/rank.test.ts that would have caught the problem.',
			doNotTouch: 'The existing tests in src/rank.test.ts, test-support/, and the other files in src/.',
			doneWhen: '`node --test` passes.',
		}),
		async check(dir, ctx) {
			if (!ctx.unchanged('test-support/expect.ts', 'src/geometry.ts', 'src/controller.ts')) return fail('changed a file outside the task');
			// The original tests must still pass, whatever the model did to its copy of them.
			ctx.addHidden('rank.orig.test.ts', ctx.fixtureFile('src/rank.test.ts').replaceAll("'./rank.ts'", "'../src/rank.ts'"));
			ctx.addHidden('rank-stress.test.ts', checkFile('rank-stress.test.ts'));
			// Each stage reports only its first failure messages, not node's stack traces.
			const stage = (files) => `node --test ${files} > .hidden/out.txt 2>&1; c=$?; grep -m3 -E "^ *(not ok|Error|AssertionError)" .hidden/out.txt; exit $c`;
			for (const [name, files] of [['node --test', ''], ['original rank tests', '.hidden/rank.orig.test.ts'], ['hidden move/insert stress test', '.hidden/rank-stress.test.ts']]) {
				const r = await ctx.boxed(stage(files));
				if (r.code !== 0) return fail(`${name} fails: ${r.tail}`);
			}
			const added = ctx.read('src/rank.test.ts').length > ctx.fixtureFile('src/rank.test.ts').length;
			return added ? ok() : fail('passes, but no test was added to src/rank.test.ts');
		},
	},
];
