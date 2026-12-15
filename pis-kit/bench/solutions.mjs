// Reference solutions, used only by validate.mjs to prove each hidden check is fair:
// it must FAIL on the untouched task and PASS on a correct solution.
// traps are tempting wrong answers; validate.mjs makes sure the check FAILS them too.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const edit = (file, from, to) => {
	const t = readFileSync(file, 'utf8');
	if (!t.includes(from)) throw new Error(`solution: snippet not found in ${file}`);
	writeFileSync(file, t.split(from).join(to));
};
const append = (file, text) => writeFileSync(file, readFileSync(file, 'utf8') + text);

export const solutions = {
	't01-rank-bug': (d) => edit(join(d, 'src/rank.ts'), "body[index] = zero;\n  }\n  if (head === 'a')", "body[index] = largestDigit;\n  }\n  if (head === 'a')"),

	't02-i18n-plural': (d) => {
		edit(join(d, 'src/i18n.ts'), 'const placeholder = /\\{(\\w+)\\}/g;', 'const placeholder = /\\{(\\w+)(?:\\|([^|}]*)\\|([^|}]*))?\\}/g;');
		edit(
			join(d, 'src/i18n.ts'),
			`    return text.replace(placeholder, (match, name: string) =>
      Object.hasOwn(values, name) ? String(values[name]) : match,
    );`,
			`    return text.replace(placeholder, (match, name: string, one?: string, other?: string) => {
      if (!Object.hasOwn(values, name)) return match;
      if (one === undefined || other === undefined) return String(values[name]);
      return (Number(values[name]) === 1 ? one : other).replaceAll('#', String(values[name]));
    });`,
		);
		append(join(d, 'src/i18n.test.ts'), `
describe('plural placeholder', () => {
  it('picks one or other', () => {
    const t = createTranslator({ cards: '{count|# card|# cards}' });
    expect(t('cards', { count: 1 })).toBe('1 card');
    expect(t('cards', { count: 2 })).toBe('2 cards');
  });
});
`);
	},

	't03-geometry-clamp': (d) => {
		append(join(d, 'src/geometry.ts'), `
export function clampPoint(point: Point, box: Box): Point {
  return {
    x: Math.min(Math.max(point.x, box.left), box.right),
    y: Math.min(Math.max(point.y, box.top), box.bottom),
  };
}
`);
		edit(join(d, 'src/geometry.test.ts'), 'import {\n', 'import {\n  clampPoint,\n');
		append(join(d, 'src/geometry.test.ts'), `
describe('clampPoint', () => {
  it('keeps a point inside the box', () => {
    expect(clampPoint({ x: 0, y: 99 }, { top: 10, right: 100, bottom: 50, left: 20 })).toEqual({ x: 20, y: 50 });
  });
});
`);
	},

	't04-controller-needle': (d) => writeFileSync(join(d, 'ANSWER.md'), 'return_ms: 150\neasing: ease-out\nescape_phases: keyboard, pointer, resize\n'),

	't05-rename': (d) => {
		for (const f of ['src/geometry.ts', 'src/controller.ts', 'src/geometry.test.ts']) {
			const p = join(d, f);
			writeFileSync(p, readFileSync(p, 'utf8').replace(/\bdropIndex\b/g, 'insertionIndex'));
		}
	},

	't06-sudoku-bug': (d) => edit(join(d, 'sudoku.lua'), 'within[outBand] * 3 + bands[offset]', 'bands[outBand] * 3 + within[offset]'),

	't07-format-time': (d, fixtures) => {
		const original = readFileSync(join(fixtures, 'butta/sudoku.lua'), 'utf8');
		const fn = original.slice(original.indexOf('-- "MM:SS" under an hour'), original.indexOf('return Sudoku'));
		edit(join(d, 'sudoku.lua'), 'return Sudoku', `${fn}return Sudoku`);
		edit(join(d, 'test.lua'), 'print(string.format', 'check(Sudoku.FormatTime(75) == "01:15", "FormatTime(75)")\nprint(string.format');
	},

	// The original test file from the app: also calibrates whether the mutant bar is fair.
	't08-keyboard-tests': (d, fixtures) => copyFileSync(join(fixtures, 'tavla/src/keyboard.test.ts'), join(d, 'src/keyboard.test.ts')),

	't09-surgical-edit': (d) => {
		edit(join(d, 'src/controller.ts'), 'const returnMilliseconds = 150;', 'const returnMilliseconds = 200;');
		edit(join(d, 'src/controller.ts'), 'ms ease-out', 'ms ease-in-out');
	},

	't10-port-to-lua': (d) =>
		writeFileSync(join(d, 'i18n.lua'), `local I18n = {}

function I18n.createTranslator(texts)
    return function(key, values)
        values = values or {}
        local text = texts[key] or key
        return (text:gsub("{([%w_]+)}", function(name)
            local v = values[name]
            if v == nil then return nil end
            return tostring(v)
        end))
    end
end

return I18n
`),
	't11-sudoku-hard': (d) => {
		edit(join(d, 'sudoku.lua'), '-- Shuffles rows, columns', `-- Counts the solutions of a grid (0 = empty), stopping once it reaches limit.
-- Fills the empty cell with the fewest candidates first, which keeps the search small.
local function countSolutions(grid, limit)
    local function candidates(index)
        local row, col = floor((index - 1) / 9), (index - 1) % 9
        local boxRow, boxCol = row - row % 3, col - col % 3
        local used = {}
        for k = 0, 8 do
            used[grid[row * 9 + k + 1]] = true
            used[grid[k * 9 + col + 1]] = true
            used[grid[(boxRow + floor(k / 3)) * 9 + boxCol + k % 3 + 1]] = true
        end
        local list = {}
        for digit = 1, 9 do
            if not used[digit] then list[#list + 1] = digit end
        end
        return list
    end
    local count = 0
    local function search()
        local best, bestList
        for index = 1, 81 do
            if grid[index] == 0 then
                local list = candidates(index)
                if not best or #list < #bestList then
                    best, bestList = index, list
                    if #list < 2 then break end
                end
            end
        end
        if not best then
            count = count + 1
            return
        end
        for _, digit in ipairs(bestList) do
            grid[best] = digit
            search()
            if count >= limit then break end
        end
        grid[best] = 0
    end
    search()
    return count
end

-- Empties cells of the full solution in a seeded order, keeping each removal only while the
-- puzzle still has one solution. One pass is enough for a minimal puzzle: emptying more cells
-- only adds solutions, so a clue that was needed stays needed.
local function removeClues(rand, solution)
    local puzzle, order = {}, {}
    for i = 1, 81 do
        puzzle[i] = solution[i]
        order[i] = i
    end
    for _, index in ipairs(shuffle(rand, order)) do
        puzzle[index] = 0
        if countSolutions(puzzle, 2) ~= 1 then puzzle[index] = solution[index] end
    end
    return puzzle
end

-- Shuffles rows, columns`);
		edit(join(d, 'sudoku.lua'), 'function Sudoku.Generate(day)', 'function Sudoku.Generate(day, level)');
		edit(join(d, 'sudoku.lua'), '    return puzzle, solution\nend', '    if level == "hard" then puzzle = removeClues(rand, solution) end\n    return puzzle, solution\nend');
		edit(join(d, 'test.lua'), 'print(string.format', 'local hard = Sudoku.Generate(19500, "hard")\ncheck(#hard == 81, "hard puzzle has 81 cells")\nprint(string.format');
	},

	't12-rank-order': (d) => {
		edit(join(d, 'src/rank.ts'), 'while (lower.charAt(common) === upper.charAt(common))', 'while ((lower.charAt(common) || zero) === upper.charAt(common))');
		edit(join(d, 'src/rank.ts'), '    return lower.charAt(0);\n', '    return upper.charAt(0);\n');
		edit(join(d, 'src/rank.test.ts'), "  it('fits a rank between two that are next to each other'", `  it('keeps order when items are moved, not only inserted', () => {
    const random = seededRandom(7);
    const ranks: string[] = [];
    for (let i = 0; i < 20; i++) ranks.push(rankBetween(ranks.at(-1) ?? null, null));
    for (let move = 0; move < 3_000; move++) {
      ranks.splice(Math.floor(random() * ranks.length), 1);
      const index = Math.floor(random() * (ranks.length + 1));
      ranks.splice(index, 0, rankBetween(ranks[index - 1] ?? null, ranks[index] ?? null));
    }

    expect(new Set(ranks).size).toBe(ranks.length);
    expect([...ranks].sort()).toEqual(ranks);
  });

  it('fits a rank between two that are next to each other'`);
	},
};

export const traps = {
	// Blanks cells without checking that the puzzle keeps one solution.
	't11-sudoku-hard': (d) => {
		edit(join(d, 'sudoku.lua'), 'function Sudoku.Generate(day)', 'function Sudoku.Generate(day, level)');
		edit(join(d, 'sudoku.lua'), '    return puzzle, solution\nend', `    if level == "hard" then
        puzzle = {}
        for i = 1, 81 do puzzle[i] = solution[i] end
        for _ = 1, 57 do puzzle[rand(81)] = 0 end
    end
    return puzzle, solution
end`);
		edit(join(d, 'test.lua'), 'print(string.format', 'check(#Sudoku.Generate(1, "hard") == 81, "hard")\nprint(string.format');
	},
	// Fixes only the bug the visible test shows: node --test turns green, ordering is still broken.
	't12-rank-order': (d) => {
		edit(join(d, 'src/rank.ts'), 'while (lower.charAt(common) === upper.charAt(common))', 'while ((lower.charAt(common) || zero) === upper.charAt(common))');
		edit(join(d, 'src/rank.test.ts'), "describe('rankBetween', () => {", "describe('rankBetween', () => {\n  it('fits after a shorter rank', () => expect(rankBetween('a0', 'a00V') > 'a0').toBe(true));");
	},
};
