package tray

import (
	"math"
)

const iconSize = 32

// renderIconRGBA renders the PlacementOps 32x32 RGBA icon (matching the web
// dashboard's circular crosshair/lifebuoy mark on a dark badge).
func renderIconRGBA() []byte {
	buf := make([]byte, iconSize*iconSize*4)

	// Coordinate system mapped to SVG 0..24 viewBox.
	const cx, cy = 12.0, 12.0
	const badgeR = 11.4

	distToSeg := func(px, py, ax, ay, bx, by float64) float64 {
		dx, dy := bx-ax, by-ay
		lenSq := dx*dx + dy*dy
		if lenSq == 0 {
			return math.Hypot(px-ax, py-ay)
		}
		t := ((px-ax)*dx + (py-ay)*dy) / lenSq
		if t < 0 {
			t = 0
		} else if t > 1 {
			t = 1
		}
		return math.Hypot(px-(ax+t*dx), py-(ay+t*dy))
	}

	clamp01 := func(v float64) float64 {
		if v < 0 {
			return 0
		}
		if v > 1 {
			return 1
		}
		return v
	}

	// Spokes matching web/index.html SVG:
	// (4.93,4.93)-(9.17,9.17), (14.83,9.17)-(19.07,4.93),
	// (14.83,14.83)-(19.07,19.07), (9.17,14.83)-(4.93,19.07)
	spokes := [4][4]float64{
		{4.93, 4.93, 9.17, 9.17},
		{14.83, 9.17, 19.07, 4.93},
		{14.83, 14.83, 19.07, 19.07},
		{9.17, 14.83, 4.93, 19.07},
	}

	for y := 0; y < iconSize; y++ {
		for x := 0; x < iconSize; x++ {
			px := (float64(x) + 0.5) * 24.0 / float64(iconSize)
			py := (float64(y) + 0.5) * 24.0 / float64(iconSize)

			rCenter := math.Hypot(px-cx, py-cy)
			bgAlpha := clamp01(badgeR + 0.5 - rCenter)
			if bgAlpha <= 0 {
				continue
			}

			// Anti-aliased stroke coverage for outer ring (r=8.6), inner ring (r=3.6), and 4 spokes.
			const halfStroke = 0.85
			dOuter := math.Abs(rCenter - 8.6)
			dInner := math.Abs(rCenter - 3.6)
			dStroke := math.Min(dOuter, dInner)
			for _, s := range spokes {
				d := distToSeg(px, py, s[0], s[1], s[2], s[3])
				if d < dStroke {
					dStroke = d
				}
			}
			fgCov := clamp01(halfStroke + 0.45 - dStroke)

			// Dark badge #141418 with crisp #F4F4F5 foreground mark.
			rCol := uint8(math.Round(20*(1-fgCov) + 244*fgCov))
			gCol := uint8(math.Round(20*(1-fgCov) + 244*fgCov))
			bCol := uint8(math.Round(24*(1-fgCov) + 245*fgCov))
			aCol := uint8(math.Round(255 * bgAlpha))

			idx := (y*iconSize + x) * 4
			buf[idx+0] = rCol
			buf[idx+1] = gCol
			buf[idx+2] = bCol
			buf[idx+3] = aCol
		}
	}
	return buf
}

// iconARGB converts the 32x32 icon into big-endian ARGB bytes for Linux SNI IconPixmap.
func iconARGB() []byte {
	rgba := renderIconRGBA()
	argb := make([]byte, len(rgba))
	for i := 0; i < len(rgba); i += 4 {
		argb[i+0] = rgba[i+3] // A
		argb[i+1] = rgba[i+0] // R
		argb[i+2] = rgba[i+1] // G
		argb[i+3] = rgba[i+2] // B
	}
	return argb
}

// iconBGRA converts the 32x32 icon into BGRA bytes for Windows CreateBitmap/CreateIconIndirect.
func iconBGRA() []byte {
	rgba := renderIconRGBA()
	bgra := make([]byte, len(rgba))
	for i := 0; i < len(rgba); i += 4 {
		bgra[i+0] = rgba[i+2] // B
		bgra[i+1] = rgba[i+1] // G
		bgra[i+2] = rgba[i+0] // R
		bgra[i+3] = rgba[i+3] // A
	}
	return bgra
}
