package codinglab

import (
	"fmt"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
)

// PreviewResolver looks up the target loopback port for a (service, shortSession) pair.
type PreviewResolver func(service, shortSession string) (targetPort int, ok bool)

// PreviewProxy forwards http://<service>-<shortSession>.localhost(:<port>)? requests
// to the corresponding session container's assigned 127.0.0.1:<port>.
type PreviewProxy struct {
	resolve PreviewResolver
}

// NewPreviewProxy creates a reverse proxy backed by resolve.
func NewPreviewProxy(resolve PreviewResolver) *PreviewProxy {
	return &PreviewProxy{resolve: resolve}
}

// ParsePreviewHost extracts (service, shortSession) from "<service>-<shortSession>.localhost(:<port>)?".
func ParsePreviewHost(host string) (service, shortSession string, ok bool) {
	h := strings.ToLower(strings.TrimSpace(host))
	if h == "" {
		return "", "", false
	}
	// Strip optional :port (handles IPv4/hostname).
	if strings.HasPrefix(h, "[") {
		return "", "", false
	}
	if idx := strings.LastIndex(h, ":"); idx >= 0 {
		h = h[:idx]
	}
	if !strings.HasSuffix(h, ".localhost") {
		return "", "", false
	}
	sub := strings.TrimSuffix(h, ".localhost")
	// Reject nested subdomains or reserved dashboard host.
	if sub == "" || strings.Contains(sub, ".") || sub == "placement" {
		return "", "", false
	}
	dash := strings.LastIndex(sub, "-")
	if dash <= 0 || dash >= len(sub)-1 {
		return "", "", false
	}
	service = sub[:dash]
	shortSession = sub[dash+1:]
	if !isSafeHostLabel(service) || !isSafeHostLabel(shortSession) {
		return "", "", false
	}
	return service, shortSession, true
}

func isSafeHostLabel(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' {
			continue
		}
		return false
	}
	return true
}

// ServeIfPreview handles the request and returns true when Host targets a preview subdomain.
func (p *PreviewProxy) ServeIfPreview(w http.ResponseWriter, r *http.Request) bool {
	service, shortSession, ok := ParsePreviewHost(r.Host)
	if !ok {
		return false
	}
	port, found := p.resolve(service, shortSession)
	if !found || port <= 0 {
		http.Error(w, "Coding Lab preview session or service not found", http.StatusNotFound)
		return true
	}
	target, err := url.Parse(fmt.Sprintf("http://127.0.0.1:%d", port))
	if err != nil {
		http.Error(w, "invalid preview target", http.StatusInternalServerError)
		return true
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	origDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		origHost := req.Host
		origDirector(req)
		req.Host = target.Host
		req.Header.Set("X-Forwarded-Host", origHost)
		req.Header.Set("X-Forwarded-Proto", "http")
	}
	proxy.ModifyResponse = func(resp *http.Response) error {
		// Allow local IDE Preview iframe (placement.localhost) to embed *.localhost preview services.
		resp.Header.Del("X-Frame-Options")
		if csp := resp.Header.Get("Content-Security-Policy"); csp != "" {
			resp.Header.Set("Content-Security-Policy", stripFrameAncestors(csp))
		}
		return nil
	}
	proxy.ErrorHandler = func(rw http.ResponseWriter, req *http.Request, proxyErr error) {
		if strings.Contains(strings.ToLower(req.Header.Get("Accept")), "text/html") {
			rw.Header().Set("Content-Type", "text/html; charset=utf-8")
			rw.WriteHeader(http.StatusBadGateway)
			_, _ = fmt.Fprintf(rw, `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Preview Starting</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111116;color:#d4d4dc;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px}.card{max-width:360px;padding:20px 24px;border:1px solid #2b2b36;border-radius:10px;background:#18181f}h1{font-size:15px;margin:0 0 8px;color:#f4f4f6}p{font-size:12.5px;margin:0;line-height:1.5;color:#9494a3}</style></head><body><div class="card"><h1>Preview service is restarting…</h1><p>Waiting for the container app to accept connections. This page refreshes automatically.</p></div></body></html>`)
			return
		}
		http.Error(rw, "preview service unavailable: "+proxyErr.Error(), http.StatusBadGateway)
	}
	proxy.ServeHTTP(w, r)
	return true
}

func stripFrameAncestors(csp string) string {
	parts := strings.Split(csp, ";")
	kept := make([]string, 0, len(parts))
	for _, p := range parts {
		t := strings.TrimSpace(p)
		if t == "" {
			continue
		}
		if strings.HasPrefix(strings.ToLower(t), "frame-ancestors") {
			continue
		}
		kept = append(kept, t)
	}
	return strings.Join(kept, "; ")
}
