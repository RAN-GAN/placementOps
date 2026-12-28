package prep

import (
	"context"
	"os/exec"
	"testing"

	"placement-tracker/internal/models"
)

func TestDetectRuntimes(t *testing.T) {
	rts := DetectRuntimes(context.Background())
	if len(rts) < 4 {
		t.Fatalf("expected at least 4 runtime specs, got %d", len(rts))
	}
	for _, rt := range rts {
		if rt.InstallCommand == "" {
			t.Fatalf("runtime %s missing install command", rt.Language)
		}
	}
}

func TestRunTestCasesPython(t *testing.T) {
	if _, err := exec.LookPath("python3"); err != nil {
		t.Skip("python3 not installed in environment")
	}

	code := `import sys
data = sys.stdin.read().strip().split()
a, b = int(data[0]), int(data[1])
print(a + b)
`
	cases := []models.CodingTestCase{
		{ID: 1, Name: "Case 1", Input: "2 3", Output: "5"},
		{ID: 2, Name: "Case 2", Input: "10 20", Output: "99"},
	}

	res, err := RunTestCases(context.Background(), "python", code, cases)
	if err != nil {
		t.Fatalf("RunTestCases error: %v", err)
	}
	if !res.Compiled || res.TotalCount != 2 || res.PassedCount != 1 || res.AllPassed {
		t.Fatalf("unexpected run result: %+v", res)
	}
	if !res.Results[0].Passed || res.Results[1].Passed {
		t.Fatalf("expected case 1 pass and case 2 fail: %+v", res.Results)
	}
}
