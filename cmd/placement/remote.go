package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"placement-tracker/internal/models"
)

type remoteClient struct {
	baseURL string
	http    *http.Client
}

func remoteAPIURL() string {
	return strings.TrimRight(strings.TrimSpace(os.Getenv("PLACEMENT_API_URL")), "/")
}

func newRemoteClient(baseURL string) *remoteClient {
	return &remoteClient{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		http:    &http.Client{Timeout: 15 * time.Second},
	}
}

func (c *remoteClient) doJSON(method, path string, body any, out any) (int, error) {
	var bodyReader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return 0, err
		}
		bodyReader = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, c.baseURL+path, bodyReader)
	if err != nil {
		return 0, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, fmt.Errorf("request to %s failed: %w", c.baseURL+path, err)
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return resp.StatusCode, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg := strings.TrimSpace(string(respBytes))
		if msg == "" {
			msg = resp.Status
		}
		return resp.StatusCode, fmt.Errorf("API %s %s returned %d: %s", method, path, resp.StatusCode, msg)
	}
	if out != nil && len(respBytes) > 0 {
		if err := json.Unmarshal(respBytes, out); err != nil {
			return resp.StatusCode, fmt.Errorf("failed to decode API response: %w", err)
		}
	}
	return resp.StatusCode, nil
}

func (c *remoteClient) Health() error {
	_, err := c.doJSON(http.MethodGet, "/api/health", nil, nil)
	return err
}

func (c *remoteClient) Record(p *models.Placement, source string) (*models.Placement, bool, error) {
	q := url.Values{}
	if source != "" {
		q.Set("source", source)
	}
	path := "/api/placements/record"
	if encoded := q.Encode(); encoded != "" {
		path += "?" + encoded
	}
	var resp struct {
		Placement *models.Placement `json:"placement"`
		Updated   bool              `json:"updated"`
	}
	if _, err := c.doJSON(http.MethodPost, path, p, &resp); err != nil {
		return nil, false, err
	}
	if resp.Placement == nil {
		return nil, resp.Updated, fmt.Errorf("empty placement in API response")
	}
	return resp.Placement, resp.Updated, nil
}

func (c *remoteClient) List(statusFilter, searchFilter string) ([]models.Placement, error) {
	q := url.Values{}
	if statusFilter != "" && statusFilter != "All" {
		q.Set("status", statusFilter)
	}
	if searchFilter != "" {
		q.Set("search", searchFilter)
	}
	path := "/api/placements"
	if encoded := q.Encode(); encoded != "" {
		path += "?" + encoded
	}
	var list []models.Placement
	if _, err := c.doJSON(http.MethodGet, path, nil, &list); err != nil {
		return nil, err
	}
	return list, nil
}

func (c *remoteClient) Get(id int64) (*models.Placement, error) {
	var p models.Placement
	if _, err := c.doJSON(http.MethodGet, fmt.Sprintf("/api/placements/%d", id), nil, &p); err != nil {
		return nil, err
	}
	return &p, nil
}

func (c *remoteClient) UpdateStatus(id int64, newStatus models.PlacementStatus, note string) error {
	_, err := c.doJSON(http.MethodPost, fmt.Sprintf("/api/placements/%d/status", id), map[string]string{
		"status": string(newStatus),
		"note":   note,
	}, nil)
	return err
}

func (c *remoteClient) UpdateNotes(id int64, notes string) error {
	_, err := c.doJSON(http.MethodPost, fmt.Sprintf("/api/placements/%d/notes", id), map[string]string{
		"notes": notes,
	}, nil)
	return err
}

func (c *remoteClient) Sync(check bool) error {
	path := "/api/sync"
	if check {
		path += "?check=1"
	}
	_, err := c.doJSON(http.MethodPost, path, nil, nil)
	return err
}
