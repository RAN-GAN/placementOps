//go:build linux

package tray

import (
	"testing"
	"time"

	"github.com/godbus/dbus/v5"
)

func TestLinuxMenuLayoutAndEvents(t *testing.T) {
	opened := make(chan string, 2)
	quit := make(chan struct{}, 1)

	lt := &linuxTray{
		opts: (Options{
			WebURL: "http://placement.localhost:8080",
			OnOpenWeb: func(u string) {
				opened <- u
			},
			OnQuit: func() {
				quit <- struct{}{}
			},
		}).normalized(),
	}
	menu := &linuxMenu{lt: lt}

	rev, layout, dbusErr := menu.GetLayout(0, -1, nil)
	if dbusErr != nil {
		t.Fatalf("GetLayout failed: %v", dbusErr)
	}
	if rev == 0 || len(layout.Children) != 4 {
		t.Fatalf("expected rev>0 and 4 menu items, got rev=%d children=%d", rev, len(layout.Children))
	}

	props, dbusErr := menu.GetGroupProperties([]int32{menuOpenWebID, menuQuitID}, nil)
	if dbusErr != nil || len(props) != 2 {
		t.Fatalf("GetGroupProperties failed: len=%d err=%v", len(props), dbusErr)
	}
	if props[0].Properties["label"].Value() != "Open Web" {
		t.Fatalf("unexpected Open Web label: %v", props[0].Properties["label"].Value())
	}
	if props[1].Properties["label"].Value() != "Quit PlacementOps" {
		t.Fatalf("unexpected Quit label: %v", props[1].Properties["label"].Value())
	}

	if err := menu.Event(menuOpenWebID, "clicked", dbus.MakeVariant(0), 0); err != nil {
		t.Fatalf("Event Open Web failed: %v", err)
	}
	select {
	case got := <-opened:
		if got != "http://placement.localhost:8080" {
			t.Fatalf("opened URL = %q", got)
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for OnOpenWeb")
	}

	if err := lt.Activate(0, 0); err != nil {
		t.Fatalf("Activate failed: %v", err)
	}
	select {
	case <-opened:
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for Activate OnOpenWeb")
	}

	if err := menu.Event(menuQuitID, "clicked", dbus.MakeVariant(0), 0); err != nil {
		t.Fatalf("Event Quit failed: %v", err)
	}
	select {
	case <-quit:
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for OnQuit")
	}
}

func TestLinuxStartAndStopWithoutSessionBusDoesNotPanic(t *testing.T) {
	t.Setenv("DBUS_SESSION_BUS_ADDRESS", "unix:path=/nonexistent/placementops-test-bus")
	stop := Start(Options{WebURL: "http://placement.localhost:8080"})
	stop()
	stop() // idempotent
}
