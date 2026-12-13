package tray

import "testing"

func TestIconGeneration(t *testing.T) {
	rgba := renderIconRGBA()
	wantLen := iconSize * iconSize * 4
	if len(rgba) != wantLen {
		t.Fatalf("rgba len = %d, want %d", len(rgba), wantLen)
	}

	nonZeroAlpha := 0
	for i := 3; i < len(rgba); i += 4 {
		if rgba[i] > 0 {
			nonZeroAlpha++
		}
	}
	if nonZeroAlpha == 0 {
		t.Fatal("expected non-zero alpha pixels in generated icon")
	}

	argb := iconARGB()
	if len(argb) != wantLen {
		t.Fatalf("argb len = %d, want %d", len(argb), wantLen)
	}
	bgra := iconBGRA()
	if len(bgra) != wantLen {
		t.Fatalf("bgra len = %d, want %d", len(bgra), wantLen)
	}

	// Verify channel swizzle at center pixel.
	mid := ((iconSize/2)*iconSize + (iconSize / 2)) * 4
	if argb[mid+0] != rgba[mid+3] || argb[mid+1] != rgba[mid+0] || argb[mid+2] != rgba[mid+1] || argb[mid+3] != rgba[mid+2] {
		t.Fatalf("ARGB channel mismatch at center pixel")
	}
	if bgra[mid+0] != rgba[mid+2] || bgra[mid+1] != rgba[mid+1] || bgra[mid+2] != rgba[mid+0] || bgra[mid+3] != rgba[mid+3] {
		t.Fatalf("BGRA channel mismatch at center pixel")
	}
}

func TestOptionsNormalized(t *testing.T) {
	norm := (Options{WebURL: "http://placement.localhost:8080"}).normalized()
	if norm.Title != "PlacementOps" {
		t.Fatalf("Title = %q, want PlacementOps", norm.Title)
	}
	if norm.Tooltip != "PlacementOps — http://placement.localhost:8080" {
		t.Fatalf("Tooltip = %q", norm.Tooltip)
	}
	if norm.OnOpenWeb == nil {
		t.Fatal("expected default OnOpenWeb callback")
	}
}
