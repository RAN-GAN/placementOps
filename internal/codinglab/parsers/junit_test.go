package parsers

import (
	"strings"
	"testing"
)

func TestParseJUnitXMLMultiSuiteWithFailuresAndSkipped(t *testing.T) {
	raw := `
noise before xml
<testsuites>
  <?xml version="1.0" encoding="UTF-8"?>
  <testsuite name="com.placementops.orders.OrderServiceTest" tests="3" errors="0" skipped="1" failures="1" time="0.245">
    <testcase name="calculatesPercentageDiscount()" classname="com.placementops.orders.OrderServiceTest" time="0.120">
      <failure message="expected: &lt;90.00&gt; but was: &lt;90.0&gt;" type="org.opentest4j.AssertionFailedError">org.opentest4j.AssertionFailedError: expected: &lt;90.00&gt; but was: &lt;90.0&gt;</failure>
    </testcase>
    <testcase name="rejectsNegativeQuantity()" classname="com.placementops.orders.OrderServiceTest" time="0.050"/>
    <testcase name="futureFeature()" classname="com.placementops.orders.OrderServiceTest" time="0.001">
      <skipped message="pending"/>
    </testcase>
  </testsuite>
  <testsuite name="com.placementops.orders.OrderControllerIntegrationTest" tests="1" errors="0" skipped="0" failures="0" time="1.500">
    <testcase name="returnsCreatedOnPost()" classname="com.placementops.orders.OrderControllerIntegrationTest" time="0.800"/>
  </testsuite>
</testsuites>`

	res, err := ParseJUnitXML([]byte(raw))
	if err != nil {
		t.Fatalf("ParseJUnitXML failed: %v", err)
	}
	if res.Success {
		t.Fatalf("expected Success=false when a test failed")
	}
	if res.Total != 4 || res.Passed != 2 || res.Failed != 1 || res.Skipped != 1 || res.FailedSuites != 1 {
		t.Fatalf("unexpected counts: %+v", res)
	}
	if res.DurationMS != 1745 {
		t.Fatalf("expected DurationMS=1745, got %d", res.DurationMS)
	}
	if len(res.Suites) != 2 {
		t.Fatalf("expected 2 suites, got %d", len(res.Suites))
	}
	if res.Suites[0].Name != "OrderServiceTest" || res.Suites[0].Status != "failed" {
		t.Fatalf("unexpected suite 0: %+v", res.Suites[0])
	}
	tc0 := res.Suites[0].Tests[0]
	if tc0.FullName != "OrderServiceTest.calculatesPercentageDiscount()" || tc0.Status != "failed" || tc0.DurationMS != 120 {
		t.Fatalf("unexpected testcase 0: %+v", tc0)
	}
	if len(tc0.FailureMessages) != 1 || !strings.Contains(tc0.FailureMessages[0], "AssertionFailedError") {
		t.Fatalf("unexpected failure messages: %+v", tc0.FailureMessages)
	}
}

func TestParseJUnitXMLSingleSuiteAllPass(t *testing.T) {
	raw := `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.example.SmokeTest" tests="2" errors="0" skipped="0" failures="0" time="0.312">
  <testcase name="testA" classname="com.example.SmokeTest" time="0.100"/>
  <testcase name="testB" classname="com.example.SmokeTest" time="0.212"/>
</testsuite>`

	res, err := ParseJUnitXML([]byte(raw))
	if err != nil {
		t.Fatalf("ParseJUnitXML failed: %v", err)
	}
	if !res.Success || res.Passed != 2 || res.Failed != 0 || res.Total != 2 || res.FailedSuites != 0 {
		t.Fatalf("unexpected result: %+v", res)
	}
}

func TestParseJUnitXMLErrorElementAndEmpty(t *testing.T) {
	if _, err := ParseJUnitXML([]byte("   ")); err == nil {
		t.Fatalf("expected error for empty input")
	}
	if _, err := ParseJUnitXML([]byte("<testsuites>\n</testsuites>")); err == nil {
		t.Fatalf("expected error for empty testsuites wrapper")
	}

	raw := `<testsuite name="com.example.ErrTest" tests="1" errors="1" skipped="0" failures="0" time="0.05">
  <testcase name="boom" classname="com.example.ErrTest" time="0.05">
    <error message="NullPointerException" type="java.lang.NullPointerException">stack trace here</error>
  </testcase>
</testsuite>`
	res, err := ParseJUnitXML([]byte(raw))
	if err != nil {
		t.Fatalf("ParseJUnitXML failed: %v", err)
	}
	if res.Success || res.Failed != 1 || res.FailedSuites != 1 {
		t.Fatalf("unexpected result: %+v", res)
	}
	if !strings.Contains(res.Suites[0].Tests[0].FailureMessages[0], "stack trace here") {
		t.Fatalf("missing error body: %+v", res.Suites[0].Tests[0].FailureMessages)
	}
}
