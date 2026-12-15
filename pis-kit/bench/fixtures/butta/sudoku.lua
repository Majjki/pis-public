-- Daily Sudoku: the puzzle of the day and time formatting.
-- Everyone gets the same puzzle for the same day: the grid is one base puzzle with its rows,
-- columns and digits shuffled by a generator seeded with the day number.
local Sudoku = {}

local floor = math.floor
local basePuzzle = "530070000600195000098000060800060003400803001700020006060000280000419005000080079"
local baseSolution = "534678912672195348198342567859761423426853791713924856961537284287419635345286179"

-- Seeded random generator so everyone gets the same puzzle for the same day.
-- Kept separate so it does not touch math.random.
local function makeRandom(day)
    local state = ((day + 22117) * 374761 + 1013904223) % 2147483647
    if state < 1 then state = 1 end
    return function(maximum)
        state = (state * 48271) % 2147483647
        return 1 + (state % maximum)
    end
end

local function shuffle(rand, list)
    for i = #list, 2, -1 do
        local j = rand(i)
        list[i], list[j] = list[j], list[i]
    end
    return list
end

local function permuteLines(rand)
    local bands = shuffle(rand, {0, 1, 2})
    local lines = {}
    for outBand = 1, 3 do
        local within = shuffle(rand, {0, 1, 2})
        for offset = 1, 3 do
            lines[#lines + 1] = bands[outBand] * 3 + within[offset]
        end
    end
    return lines
end

-- Shuffles rows, columns and digits of one base puzzle. Every shuffle keeps the
-- grid valid and keeps exactly one solution.
-- Returns two arrays of 81 numbers: the puzzle (0 = empty cell) and its solution.
function Sudoku.Generate(day)
    local rand = makeRandom(day)
    local rows, columns = permuteLines(rand), permuteLines(rand)
    local digits = shuffle(rand, {1, 2, 3, 4, 5, 6, 7, 8, 9})
    local transpose = (rand(2) == 1)
    local puzzle, solution = {}, {}
    for row = 1, 9 do
        for col = 1, 9 do
            local sr, sc = rows[row], columns[col]
            if transpose then sr, sc = sc, sr end
            local index = sr * 9 + sc + 1
            local clue = tonumber(basePuzzle:sub(index, index))
            local answer = tonumber(baseSolution:sub(index, index))
            puzzle[#puzzle + 1] = clue == 0 and 0 or digits[clue]
            solution[#solution + 1] = digits[answer]
        end
    end
    return puzzle, solution
end

-- "MM:SS" under an hour, "H:MM:SS" from an hour. nil means no time yet.
function Sudoku.FormatTime(seconds)
    if not seconds then return "--:--" end
    seconds = math.max(0, floor(seconds))
    local h, m, s = floor(seconds / 3600), floor(seconds / 60) % 60, seconds % 60
    if h > 0 then return string.format("%d:%02d:%02d", h, m, s) end
    return string.format("%02d:%02d", m, s)
end

return Sudoku
