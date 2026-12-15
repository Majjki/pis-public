-- Tests for sudoku.lua. Run from this folder: lua test.lua
package.path = "./?.lua;" .. package.path
local Sudoku = require("sudoku")

local failed, checks = 0, 0
local function check(ok, message)
    checks = checks + 1
    if not ok then
        failed = failed + 1
        print("FAIL  " .. message)
    end
end

-- Every row, column and 3x3 box of a solution holds 1..9 exactly once.
local function validSolution(grid)
    local function group(cells)
        local seen = {}
        for _, i in ipairs(cells) do
            local v = grid[i]
            if v == nil or v < 1 or v > 9 or seen[v] then return false end
            seen[v] = true
        end
        return true
    end
    for r = 0, 8 do
        local row, col, box = {}, {}, {}
        for c = 0, 8 do
            row[#row + 1] = r * 9 + c + 1
            col[#col + 1] = c * 9 + r + 1
            local br, bc = math.floor(r / 3) * 3 + math.floor(c / 3), (r % 3) * 3 + c % 3
            box[#box + 1] = br * 9 + bc + 1
        end
        if not (group(row) and group(col) and group(box)) then return false end
    end
    return true
end

for day = 19000, 19060 do
    local puzzle, solution = Sudoku.Generate(day)
    check(#puzzle == 81 and #solution == 81, "day " .. day .. ": 81 cells")
    check(validSolution(solution), "day " .. day .. ": the solution is a valid sudoku")
    local cluesMatch = true
    for i = 1, 81 do
        if puzzle[i] ~= 0 and puzzle[i] ~= solution[i] then cluesMatch = false end
    end
    check(cluesMatch, "day " .. day .. ": every clue matches the solution")
end

local a = table.concat(Sudoku.Generate(19500), "")
local b = table.concat(Sudoku.Generate(19500), "")
local c = table.concat(Sudoku.Generate(19501), "")
check(a == b, "the same day gives the same puzzle")
check(a ~= c, "the next day gives another puzzle")

check(Sudoku.FormatTime(nil) == "--:--", "FormatTime(nil)")
check(Sudoku.FormatTime(75) == "01:15", "FormatTime(75)")
check(Sudoku.FormatTime(3725) == "1:02:05", "FormatTime(3725)")

print(string.format("%d checks, %d failed", checks, failed))
os.exit(failed == 0 and 0 or 1)
