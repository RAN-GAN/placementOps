package parsers

import (
	"strings"
	"testing"
)

func TestParseJestJSON(t *testing.T) {
	fixture := `
some jest warning before json
{
  "numTotalTests": 4,
  "numPassedTests": 2,
  "numFailedTests": 1,
  "numPendingTests": 1,
  "numTodoTests": 0,
  "success": false,
  "testResults": [
    {
      "name": "/opt/tests/integration/user.test.js",
      "status": "failed",
      "startTime": 1000,
      "endTime": 1850,
      "assertionResults": [
        { "fullName": "POST /v1/users returns 201", "status": "passed", "duration": 120, "failureMessages": [] },
        { "fullName": "GET /v1/users returns page 2", "status": "failed", "duration": 85, "failureMessages": ["Expected 2 items, received 0"] },
        { "fullName": "PATCH /v1/users allows own email", "status": "passed", "duration": 64, "failureMessages": [] },
        { "fullName": "DELETE /v1/users skipped case", "status": "pending", "duration": 0, "failureMessages": [] }
      ]
    }
  ]
}`

	res, err := ParseJestJSON([]byte(fixture))
	if err != nil {
		t.Fatalf("ParseJestJSON failed: %v", err)
	}
	if res.Total != 4 || res.Passed != 2 || res.Failed != 1 || res.Skipped != 1 {
		t.Fatalf("unexpected counts: %+v", res)
	}
	if res.DurationMS != 850 {
		t.Fatalf("expected duration 850ms, got %d", res.DurationMS)
	}
	if res.Success {
		t.Fatalf("expected Success=false")
	}
	if len(res.Suites) != 1 || res.Suites[0].Name != "user.test.js" {
		t.Fatalf("unexpected suites: %+v", res.Suites)
	}
	failed := res.Suites[0].Tests[1]
	if failed.Status != "failed" || len(failed.FailureMessages) != 1 || !strings.Contains(failed.FailureMessages[0], "Expected 2") {
		t.Fatalf("unexpected failed test: %+v", failed)
	}
}

func TestParseJestJSONFailedSuiteOverridesPassedCounts(t *testing.T) {
	fixture := `{
  "numTotalTests": 10,
  "numPassedTests": 10,
  "numFailedTests": 0,
  "numFailedTestSuites": 1,
  "numPendingTests": 0,
  "numTodoTests": 0,
  "success": false,
  "testResults": [
    {
      "name": "/opt/tests/App.spec.tsx",
      "status": "failed",
      "message": "SyntaxError: Unexpected token",
      "assertionResults": []
    }
  ]
}`
	res, err := ParseJestJSON([]byte(fixture))
	if err != nil {
		t.Fatalf("ParseJestJSON failed: %v", err)
	}
	if res.Success {
		t.Fatalf("expected Success=false when a suite failed to compile")
	}
	if res.FailedSuites != 1 {
		t.Fatalf("expected FailedSuites=1, got %d", res.FailedSuites)
	}
}
