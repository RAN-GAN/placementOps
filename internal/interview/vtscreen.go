package interview

import (
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// vtScreen is a lightweight VT100/ANSI terminal grid that resolves cursor
// positioning, line erasures, combining characters, and in-place Ink redraws
// before transcript extraction.
type vtScreen struct {
	rows       int
	cols       int
	grid       [][]string
	wrapped    []bool
	scrollback []string
	curRow     int
	curCol     int
	savedRow   int
	savedCol   int
	altScreen  bool

	escState int // 0=normal, 1=ESC, 2=CSI, 3=OSC, 4=OSC_ESC
	escBuf   []byte
	utf8Buf  []byte
}

func newVTScreen(rows, cols int) *vtScreen {
	if rows <= 0 {
		rows = defaultPTYRows
	}
	if cols <= 0 {
		cols = defaultPTYCols
	}
	s := &vtScreen{rows: rows, cols: cols}
	s.clearAll()
	return s
}

func (s *vtScreen) clearAll() {
	s.grid = make([][]string, s.rows)
	s.wrapped = make([]bool, s.rows)
	for r := 0; r < s.rows; r++ {
		s.grid[r] = makeLine(s.cols)
	}
	s.curRow = 0
	s.curCol = 0
}

func makeLine(cols int) []string {
	row := make([]string, cols)
	for i := range row {
		row[i] = " "
	}
	return row
}

func rowStringRaw(row []string) string {
	var b strings.Builder
	b.Grow(len(row))
	for _, cell := range row {
		if cell == "" {
			b.WriteByte(' ')
		} else {
			b.WriteString(cell)
		}
	}
	return b.String()
}

func rowString(row []string) string {
	return strings.TrimRight(rowStringRaw(row), " ")
}

func (s *vtScreen) resize(cols, rows int) {
	if cols <= 0 || rows <= 0 || (cols == s.cols && rows == s.rows) {
		return
	}
	newGrid := make([][]string, rows)
	newWrapped := make([]bool, rows)
	for r := 0; r < rows; r++ {
		newGrid[r] = makeLine(cols)
		if r < s.rows {
			copyCols := s.cols
			if cols < copyCols {
				copyCols = cols
			}
			copy(newGrid[r][:copyCols], s.grid[r][:copyCols])
			newWrapped[r] = s.wrapped[r]
		}
	}
	s.rows = rows
	s.cols = cols
	s.grid = newGrid
	s.wrapped = newWrapped
	if s.curRow >= s.rows {
		s.curRow = s.rows - 1
	}
	if s.curCol >= s.cols {
		s.curCol = s.cols - 1
	}
}

func (s *vtScreen) feed(data []byte) {
	for _, b := range data {
		switch s.escState {
		case 0: // Normal
			if b == 0x1b {
				s.escState = 1
				s.escBuf = s.escBuf[:0]
				s.utf8Buf = s.utf8Buf[:0]
				continue
			}
			if b < 0x20 {
				s.utf8Buf = s.utf8Buf[:0]
				s.handleControl(b)
				continue
			}
			if b < 0x80 {
				s.utf8Buf = s.utf8Buf[:0]
				s.putRune(rune(b))
				continue
			}
			s.utf8Buf = append(s.utf8Buf, b)
			if utf8.FullRune(s.utf8Buf) {
				r, _ := utf8.DecodeRune(s.utf8Buf)
				s.utf8Buf = s.utf8Buf[:0]
				if r != utf8.RuneError {
					s.putRune(r)
				}
			} else if len(s.utf8Buf) >= 4 {
				s.utf8Buf = s.utf8Buf[:0]
			}

		case 1: // After ESC
			switch b {
			case '[':
				s.escState = 2
				s.escBuf = s.escBuf[:0]
			case ']':
				s.escState = 3
				s.escBuf = s.escBuf[:0]
			case '(', ')', '*', '+', '>':
				// Charset designation / mode; ignore next byte via short CSI-like skip.
				s.escState = 5
			case '7':
				s.savedRow, s.savedCol = s.curRow, s.curCol
				s.escState = 0
			case '8':
				s.curRow, s.curCol = clamp(s.savedRow, 0, s.rows-1), clamp(s.savedCol, 0, s.cols-1)
				s.escState = 0
			case 'M': // Reverse index
				if s.curRow > 0 {
					s.curRow--
				}
				s.escState = 0
			default:
				s.escState = 0
			}

		case 2: // CSI
			if b >= 0x40 && b <= 0x7e {
				s.handleCSI(string(s.escBuf), b)
				s.escState = 0
				s.escBuf = s.escBuf[:0]
			} else if len(s.escBuf) < 64 {
				s.escBuf = append(s.escBuf, b)
			} else {
				s.escState = 0
			}

		case 3: // OSC
			if b == 0x07 {
				s.escState = 0
			} else if b == 0x1b {
				s.escState = 4
			}

		case 4: // OSC ESC
			if b == '\\' {
				s.escState = 0
			} else {
				s.escState = 3
			}

		case 5: // Single-byte ESC parameter
			s.escState = 0
		}
	}
}

func (s *vtScreen) handleControl(b byte) {
	switch b {
	case '\r':
		s.curCol = 0
	case '\n', '\v', '\f':
		s.lineFeed()
	case '\b':
		if s.curCol > 0 {
			s.curCol--
		}
	case '\t':
		next := ((s.curCol / 8) + 1) * 8
		if next >= s.cols {
			next = s.cols - 1
		}
		s.curCol = next
	}
}

func (s *vtScreen) lineFeed() {
	if s.curRow < s.rows-1 {
		s.curRow++
		return
	}
	s.scrollUp(1)
}

func (s *vtScreen) scrollUp(n int) {
	if n <= 0 {
		return
	}
	if n > s.rows {
		n = s.rows
	}
	if !s.altScreen {
		for k := 0; k < n; k++ {
			top := rowString(s.grid[k])
			if s.wrapped[k] && len(s.scrollback) > 0 {
				s.scrollback[len(s.scrollback)-1] += top
				continue
			}
			if top != "" {
				s.scrollback = append(s.scrollback, top)
				if len(s.scrollback) > 600 {
					s.scrollback = s.scrollback[len(s.scrollback)-600:]
				}
			}
		}
	}
	for r := 0; r < s.rows-n; r++ {
		copy(s.grid[r], s.grid[r+n])
		s.wrapped[r] = s.wrapped[r+n]
	}
	for r := s.rows - n; r < s.rows; r++ {
		s.grid[r] = makeLine(s.cols)
		s.wrapped[r] = false
	}
}

func (s *vtScreen) scrollDown(n int) {
	if n <= 0 {
		return
	}
	if n > s.rows {
		n = s.rows
	}
	for r := s.rows - 1; r >= n; r-- {
		copy(s.grid[r], s.grid[r-n])
		s.wrapped[r] = s.wrapped[r-n]
	}
	for r := 0; r < n; r++ {
		s.grid[r] = makeLine(s.cols)
		s.wrapped[r] = false
	}
}

func (s *vtScreen) putRune(r rune) {
	// Zero-width format characters (e.g. U+200B ZWSP) must not consume terminal cells.
	if unicode.Is(unicode.Cf, r) {
		return
	}
	// Combining marks attach to the preceding character cell without advancing curCol.
	if unicode.Is(unicode.Mn, r) || unicode.Is(unicode.Me, r) {
		if s.curCol > 0 && s.curCol <= s.cols {
			s.grid[s.curRow][s.curCol-1] += string(r)
		}
		return
	}
	if s.curCol >= s.cols {
		s.curCol = 0
		s.lineFeed()
		s.wrapped[s.curRow] = true
	}
	s.grid[s.curRow][s.curCol] = string(r)
	s.curCol++
}

func (s *vtScreen) handleCSI(params string, final byte) {
	private := strings.HasPrefix(params, "?")
	cleanParams := strings.TrimLeft(params, "?><=!")
	parts := strings.Split(cleanParams, ";")
	arg := func(idx, def int) int {
		if idx >= len(parts) || parts[idx] == "" {
			return def
		}
		v, err := strconv.Atoi(parts[idx])
		if err != nil || v <= 0 {
			return def
		}
		return v
	}
	arg0 := func(idx, def int) int {
		if idx >= len(parts) || parts[idx] == "" {
			return def
		}
		v, err := strconv.Atoi(parts[idx])
		if err != nil || v < 0 {
			return def
		}
		return v
	}

	switch final {
	case 'H', 'f':
		row := arg(0, 1) - 1
		col := arg(1, 1) - 1
		s.curRow = clamp(row, 0, s.rows-1)
		s.curCol = clamp(col, 0, s.cols-1)
	case 'A':
		s.curRow = clamp(s.curRow-arg(0, 1), 0, s.rows-1)
	case 'B':
		s.curRow = clamp(s.curRow+arg(0, 1), 0, s.rows-1)
	case 'C':
		s.curCol = clamp(s.curCol+arg(0, 1), 0, s.cols-1)
	case 'D':
		s.curCol = clamp(s.curCol-arg(0, 1), 0, s.cols-1)
	case 'G':
		s.curCol = clamp(arg(0, 1)-1, 0, s.cols-1)
	case 'd':
		s.curRow = clamp(arg(0, 1)-1, 0, s.rows-1)
	case 'E':
		s.curRow = clamp(s.curRow+arg(0, 1), 0, s.rows-1)
		s.curCol = 0
	case 'F':
		s.curRow = clamp(s.curRow-arg(0, 1), 0, s.rows-1)
		s.curCol = 0
	case 'K':
		mode := arg0(0, 0)
		switch mode {
		case 0:
			for c := s.curCol; c < s.cols; c++ {
				s.grid[s.curRow][c] = " "
			}
		case 1:
			for c := 0; c <= s.curCol && c < s.cols; c++ {
				s.grid[s.curRow][c] = " "
			}
		case 2:
			s.grid[s.curRow] = makeLine(s.cols)
		}
	case 'X': // ECH: Erase N characters without moving cursor.
		n := arg(0, 1)
		end := s.curCol + n
		if end > s.cols {
			end = s.cols
		}
		for c := s.curCol; c < end; c++ {
			s.grid[s.curRow][c] = " "
		}
	case '@': // ICH: Insert N blanks at cursor.
		n := arg(0, 1)
		if n > s.cols-s.curCol {
			n = s.cols - s.curCol
		}
		for c := s.cols - 1; c >= s.curCol+n; c-- {
			s.grid[s.curRow][c] = s.grid[s.curRow][c-n]
		}
		for c := s.curCol; c < s.curCol+n; c++ {
			s.grid[s.curRow][c] = " "
		}
	case 'P': // DCH: Delete N characters at cursor.
		n := arg(0, 1)
		if n > s.cols-s.curCol {
			n = s.cols - s.curCol
		}
		for c := s.curCol; c < s.cols-n; c++ {
			s.grid[s.curRow][c] = s.grid[s.curRow][c+n]
		}
		for c := s.cols - n; c < s.cols; c++ {
			s.grid[s.curRow][c] = " "
		}
	case 'L': // IL: Insert N blank lines at cursor row.
		n := arg(0, 1)
		if n > s.rows-s.curRow {
			n = s.rows - s.curRow
		}
		for r := s.rows - 1; r >= s.curRow+n; r-- {
			copy(s.grid[r], s.grid[r-n])
			s.wrapped[r] = s.wrapped[r-n]
		}
		for r := s.curRow; r < s.curRow+n; r++ {
			s.grid[r] = makeLine(s.cols)
			s.wrapped[r] = false
		}
	case 'M': // DL: Delete N lines at cursor row.
		n := arg(0, 1)
		if n > s.rows-s.curRow {
			n = s.rows - s.curRow
		}
		for r := s.curRow; r < s.rows-n; r++ {
			copy(s.grid[r], s.grid[r+n])
			s.wrapped[r] = s.wrapped[r+n]
		}
		for r := s.rows - n; r < s.rows; r++ {
			s.grid[r] = makeLine(s.cols)
			s.wrapped[r] = false
		}
	case 'S':
		s.scrollUp(arg(0, 1))
	case 'T':
		s.scrollDown(arg(0, 1))
	case 'J':
		mode := arg0(0, 0)
		switch mode {
		case 0:
			for c := s.curCol; c < s.cols; c++ {
				s.grid[s.curRow][c] = " "
			}
			for r := s.curRow + 1; r < s.rows; r++ {
				s.grid[r] = makeLine(s.cols)
				s.wrapped[r] = false
			}
		case 1:
			for r := 0; r < s.curRow; r++ {
				s.grid[r] = makeLine(s.cols)
				s.wrapped[r] = false
			}
			for c := 0; c <= s.curCol && c < s.cols; c++ {
				s.grid[s.curRow][c] = " "
			}
		case 2:
			s.clearAll()
		case 3:
			s.clearAll()
			s.scrollback = nil
		}
	case 'h':
		if private && (strings.Contains(cleanParams, "1049") || strings.Contains(cleanParams, "47")) {
			s.altScreen = true
			s.clearAll()
		}
	case 'l':
		if private && (strings.Contains(cleanParams, "1049") || strings.Contains(cleanParams, "47")) {
			s.altScreen = false
		}
	case 's':
		s.savedRow, s.savedCol = s.curRow, s.curCol
	case 'u':
		s.curRow, s.curCol = clamp(s.savedRow, 0, s.rows-1), clamp(s.savedCol, 0, s.cols-1)
	}
}

// lines returns scrollback plus non-empty logical lines (joining soft-wrapped rows).
func (s *vtScreen) lines() []string {
	raw := s.linesWithBlanks()
	out := make([]string, 0, len(raw))
	for _, line := range raw {
		if line != "" {
			out = append(out, line)
		}
	}
	return out
}

// linesWithBlanks returns scrollback plus logical rows while preserving a single
// empty string between non-empty paragraph blocks so speaker turns stay separated.
func (s *vtScreen) linesWithBlanks() []string {
	out := make([]string, 0, len(s.scrollback)+s.rows)
	if !s.altScreen {
		out = append(out, s.scrollback...)
	}
	lastBlank := len(out) == 0
	for r := 0; r < s.rows; r++ {
		nextWrapped := r+1 < s.rows && s.wrapped[r+1]
		var line string
		if nextWrapped {
			line = rowStringRaw(s.grid[r])
		} else {
			line = rowString(s.grid[r])
		}
		if s.wrapped[r] && len(out) > 0 && out[len(out)-1] != "" {
			out[len(out)-1] += line
			lastBlank = false
			continue
		}
		if line == "" {
			if !lastBlank {
				out = append(out, "")
				lastBlank = true
			}
			continue
		}
		out = append(out, line)
		lastBlank = false
	}
	for len(out) > 0 && out[len(out)-1] == "" {
		out = out[:len(out)-1]
	}
	return out
}

func clamp(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
