package parsers

import (
	"encoding/xml"
	"fmt"
	"math"
	"strconv"
	"strings"
)

type junitTestSuites struct {
	XMLName xml.Name         `xml:"testsuites"`
	Suites  []junitTestSuite `xml:"testsuite"`
}

type junitTestSuite struct {
	XMLName  xml.Name        `xml:"testsuite"`
	Name     string          `xml:"name,attr"`
	Tests    int             `xml:"tests,attr"`
	Errors   int             `xml:"errors,attr"`
	Failures int             `xml:"failures,attr"`
	Skipped  int             `xml:"skipped,attr"`
	Time     string          `xml:"time,attr"`
	Cases    []junitTestCase `xml:"testcase"`
}

type junitTestCase struct {
	Name      string          `xml:"name,attr"`
	ClassName string          `xml:"classname,attr"`
	Time      string          `xml:"time,attr"`
	Failure   []junitMessage  `xml:"failure"`
	Error     []junitMessage  `xml:"error"`
	Skipped   *junitSkipped   `xml:"skipped"`
}

type junitMessage struct {
	Message string `xml:"message,attr"`
	Type    string `xml:"type,attr"`
	Body    string `xml:",chardata"`
}

type junitSkipped struct {
	Message string `xml:"message,attr"`
}

// ParseJUnitXML parses Maven Surefire / JUnit XML output supporting either a
// single <testsuite> root element or a wrapped <testsuites> document.
func ParseJUnitXML(raw []byte) (*TestResult, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return nil, fmt.Errorf("empty junit xml output")
	}

	payload := extractXMLRoot(trimmed)
	var suites []junitTestSuite

	if strings.HasPrefix(payload, "<testsuites") {
		var wrapper junitTestSuites
		if err := xml.Unmarshal([]byte(payload), &wrapper); err != nil {
			return nil, fmt.Errorf("parse junit testsuites xml: %w", err)
		}
		suites = wrapper.Suites
	} else {
		var single junitTestSuite
		if err := xml.Unmarshal([]byte(payload), &single); err != nil {
			return nil, fmt.Errorf("parse junit testsuite xml: %w", err)
		}
		suites = []junitTestSuite{single}
	}

	res := &TestResult{
		Suites: make([]TestSuite, 0, len(suites)),
	}

	var totalDurMS int64
	for _, s := range suites {
		suiteName := shortClassName(s.Name)
		if suiteName == "" {
			suiteName = "TestSuite"
		}
		suiteDur := parseSecondsToMS(s.Time)
		suiteFailed := 0

		ts := TestSuite{
			Name:       suiteName,
			DurationMS: suiteDur,
			Tests:      make([]TestCase, 0, len(s.Cases)),
		}

		for _, tc := range s.Cases {
			name := strings.TrimSpace(tc.Name)
			if name == "" {
				name = "unnamed"
			}
			fullName := name
			if cls := shortClassName(tc.ClassName); cls != "" && !strings.Contains(name, cls) {
				fullName = cls + "." + name
			}

			status := "passed"
			var failures []string
			if len(tc.Failure) > 0 || len(tc.Error) > 0 {
				status = "failed"
				suiteFailed++
				for _, f := range tc.Failure {
					if msg := formatJUnitFailure(f); msg != "" {
						failures = append(failures, msg)
					}
				}
				for _, e := range tc.Error {
					if msg := formatJUnitFailure(e); msg != "" {
						failures = append(failures, msg)
					}
				}
			} else if tc.Skipped != nil {
				status = "skipped"
			}

			ts.Tests = append(ts.Tests, TestCase{
				FullName:        fullName,
				Status:          status,
				DurationMS:      parseSecondsToMS(tc.Time),
				FailureMessages: failures,
			})
			res.Total++
			switch status {
			case "passed":
				res.Passed++
			case "failed":
				res.Failed++
			default:
				res.Skipped++
			}
		}

		if len(ts.Tests) == 0 && (s.Failures > 0 || s.Errors > 0) {
			suiteFailed = s.Failures + s.Errors
			res.Failed += suiteFailed
			res.Total += suiteFailed
			ts.Tests = append(ts.Tests, TestCase{
				FullName:        suiteName + " (suite error)",
				Status:          "failed",
				FailureMessages: []string{"Test suite reported failures or errors without testcase entries."},
			})
		}

		if suiteFailed > 0 || s.Failures > 0 || s.Errors > 0 {
			ts.Status = "failed"
			res.FailedSuites++
		} else if len(ts.Tests) > 0 {
			allSkipped := true
			for _, tc := range ts.Tests {
				if tc.Status != "skipped" {
					allSkipped = false
					break
				}
			}
			if allSkipped {
				ts.Status = "skipped"
			} else {
				ts.Status = "passed"
			}
		} else {
			ts.Status = "passed"
		}

		totalDurMS += suiteDur
		res.Suites = append(res.Suites, ts)
	}

	res.DurationMS = totalDurMS
	if res.Total == 0 {
		return nil, fmt.Errorf("no test cases found in junit xml output")
	}
	res.Success = res.Total > 0 && res.Failed == 0 && res.FailedSuites == 0
	return res, nil
}

func extractXMLRoot(s string) string {
	// Strip optional XML declarations/noise before the first <testsuites or <testsuite tag.
	idxSuites := strings.Index(s, "<testsuites")
	idxSuite := strings.Index(s, "<testsuite")
	start := -1
	if idxSuites >= 0 && (idxSuite < 0 || idxSuites <= idxSuite) {
		start = idxSuites
	} else if idxSuite >= 0 {
		start = idxSuite
	}
	if start >= 0 {
		return s[start:]
	}
	return s
}

func parseSecondsToMS(raw string) int64 {
	raw = strings.TrimSpace(strings.ReplaceAll(raw, ",", ""))
	if raw == "" {
		return 0
	}
	sec, err := strconv.ParseFloat(raw, 64)
	if err != nil || sec <= 0 {
		return 0
	}
	return int64(math.Round(sec * 1000))
}

func shortClassName(name string) string {
	name = strings.TrimSpace(name)
	if idx := strings.LastIndexByte(name, '.'); idx >= 0 && idx+1 < len(name) {
		return name[idx+1:]
	}
	return name
}

func formatJUnitFailure(m junitMessage) string {
	msg := strings.TrimSpace(m.Message)
	body := strings.TrimSpace(m.Body)
	typ := strings.TrimSpace(m.Type)

	if msg != "" && body != "" {
		if strings.Contains(body, msg) {
			return body
		}
		return msg + "\n" + body
	}
	if body != "" {
		return body
	}
	if typ != "" && msg != "" {
		return typ + ": " + msg
	}
	return msg
}
