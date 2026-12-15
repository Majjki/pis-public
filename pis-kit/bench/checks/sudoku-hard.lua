-- Hidden check for t11-sudoku-hard. Run from the task folder: lua .hidden/sudoku-hard.lua [days]
-- Needs .hidden/orig_sudoku.lua (the untouched module) to compare the normal puzzles with.
package.path = "./?.lua;" .. package.path
local S = require("sudoku")
local Orig = dofile(".hidden/orig_sudoku.lua")
local MAX_CALL_SECONDS = 2 -- the brief says under 1 s with luajit
local timed = jit ~= nil
local floor = math.floor

-- Independent solver: counts solutions up to 2, returns the count and the first solution.
local function solve(puzzle)
    local g = {}
    for i = 1, 81 do g[i] = puzzle[i] end
    local count, first = 0, nil
    local function ok(i, d)
        local r, c = floor((i - 1) / 9), (i - 1) % 9
        local br, bc = r - r % 3, c - c % 3
        for k = 0, 8 do
            if g[r * 9 + k + 1] == d or g[k * 9 + c + 1] == d then return false end
            if g[(br + floor(k / 3)) * 9 + bc + k % 3 + 1] == d then return false end
        end
        return true
    end
    local function go()
        local best, bestN, bestDigits
        for i = 1, 81 do
            if g[i] == 0 then
                local ds = {}
                for d = 1, 9 do if ok(i, d) then ds[#ds + 1] = d end end
                if not best or #ds < bestN then best, bestN, bestDigits = i, #ds, ds end
                if bestN == 0 then return end
            end
        end
        if not best then
            count = count + 1
            if not first then first = {} for i = 1, 81 do first[i] = g[i] end end
            return
        end
        for _, d in ipairs(bestDigits) do
            g[best] = d; go(); g[best] = 0
            if count >= 2 then return end
        end
    end
    go()
    return count, first
end

local bad, maxClues, total, slowest = 0, 0, 0, 0
local function fail(msg) bad = bad + 1; if bad <= 5 then print("FAIL " .. msg) end end
local days = {}
for d = 1, 12 do days[#days + 1] = d end
for d = 19500, 19507 do days[#days + 1] = d end
for i = #days, (tonumber(arg[1]) or #days) + 1, -1 do days[i] = nil end
for _, day in ipairs(days) do
    local t0 = os.clock()
    local ok, p, s = pcall(S.Generate, day, "hard")
    local secs = os.clock() - t0
    if secs > slowest then slowest = secs end
    if timed and secs > MAX_CALL_SECONDS then fail(string.format("day %d: took %.1f s", day, secs)) end
    if not ok then fail("day " .. day .. ": error " .. tostring(p)) else
    if type(p) ~= "table" or type(s) ~= "table" or #p ~= 81 or #s ~= 81 then fail("day " .. day .. ": not two arrays of 81") else
        local clues = 0
        for i = 1, 81 do
            if p[i] ~= 0 then
                clues = clues + 1
                if p[i] ~= s[i] then fail("day " .. day .. ": clue " .. i .. " does not match the solution") break end
            end
        end
        total = total + clues
        if clues > maxClues then maxClues = clues end
        local _, normalSolution = Orig.Generate(day)
        if table.concat(s, ",") ~= table.concat(normalSolution, ",") then fail("day " .. day .. ": the solution is not the day's solution") end
        local n, sol = solve(p)
        if n ~= 1 then fail("day " .. day .. ": " .. (n == 0 and "no solution" or "more than one solution"))
        else
            for i = 1, 81 do if sol[i] ~= s[i] then fail("day " .. day .. ": its solution is not the returned one") break end end
            -- Minimal: every clue is needed.
            for i = 1, 81 do
                if p[i] ~= 0 then
                    local q = {}
                    for k = 1, 81 do q[k] = p[k] end
                    q[i] = 0
                    if solve(q) < 2 then fail("day " .. day .. ": not minimal, clue " .. i .. " can be removed") break end
                end
            end
        end
        if table.concat(p, ",") ~= table.concat((S.Generate(day, "hard")), ",") then fail("day " .. day .. ": not the same puzzle twice") end
    end end
    local a, b = S.Generate(day), Orig.Generate(day)
    local a2 = S.Generate(day, nil)
    if table.concat(a, ",") ~= table.concat(b, ",") or table.concat(a2, ",") ~= table.concat(b, ",") then fail("day " .. day .. ": the normal puzzle changed") end
end
print(string.format("%s: %d days, clues max %d avg %.1f, slowest call %.2f s, %d failed", _VERSION, #days, maxClues, total / #days, slowest, bad))
os.exit(bad == 0 and 0 or 1)
