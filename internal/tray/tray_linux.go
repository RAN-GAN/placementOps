//go:build linux

package tray

import (
	"fmt"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/godbus/dbus/v5"
	"github.com/godbus/dbus/v5/introspect"
	"github.com/godbus/dbus/v5/prop"
)

const (
	sniObjectPath  = "/StatusNotifierItem"
	menuObjectPath = "/MenuBar"

	sniInterface     = "org.kde.StatusNotifierItem"
	sniWatcherName   = "org.kde.StatusNotifierWatcher"
	sniWatcherPath   = "/StatusNotifierWatcher"
	dbusMenuIface    = "com.canonical.dbusmenu"
	menuHeaderID     = int32(1)
	menuSepID        = int32(2)
	menuOpenWebID    = int32(3)
	menuQuitID       = int32(4)
)

var sniSeq atomic.Uint64

type sniPixmap struct {
	Width  int32
	Height int32
	Pixels []byte
}

type sniTooltip struct {
	IconName    string
	IconPixmap  []sniPixmap
	Title       string
	Description string
}

type dbusMenuLayout struct {
	ID         int32
	Properties map[string]dbus.Variant
	Children   []dbus.Variant
}

type dbusMenuPropItem struct {
	ID         int32
	Properties map[string]dbus.Variant
}

type dbusMenuEvent struct {
	ID        int32
	EventID   string
	Data      dbus.Variant
	Timestamp uint32
}

type linuxTray struct {
	conn    *dbus.Conn
	busName string
	opts    Options
}

func startPlatformTray(opts Options) func() {
	conn, err := dbus.ConnectSessionBus()
	if err != nil {
		return func() {}
	}

	busName := fmt.Sprintf("org.kde.StatusNotifierItem-%d-%d", os.Getpid(), sniSeq.Add(1))
	reply, err := conn.RequestName(busName, dbus.NameFlagDoNotQueue)
	if err != nil || reply != dbus.RequestNameReplyPrimaryOwner {
		_ = conn.Close()
		return func() {}
	}

	lt := &linuxTray{
		conn:    conn,
		busName: busName,
		opts:    opts,
	}

	if err := lt.exportSNI(); err != nil {
		_ = conn.Close()
		return func() {}
	}
	if err := lt.exportMenu(); err != nil {
		_ = conn.Close()
		return func() {}
	}

	lt.registerWithWatcher()

	stopCh := make(chan struct{})
	sigCh := make(chan *dbus.Signal, 8)
	_ = conn.AddMatchSignal(
		dbus.WithMatchInterface("org.freedesktop.DBus"),
		dbus.WithMatchMember("NameOwnerChanged"),
		dbus.WithMatchArg(0, sniWatcherName),
	)
	conn.Signal(sigCh)

	go func() {
		for {
			select {
			case <-stopCh:
				return
			case sig, ok := <-sigCh:
				if !ok {
					return
				}
				if sig != nil && len(sig.Body) >= 3 {
					if newOwner, ok := sig.Body[2].(string); ok && newOwner != "" {
						lt.registerWithWatcher()
					}
				}
			}
		}
	}()

	var stopOnce sync.Once
	return func() {
		stopOnce.Do(func() {
			close(stopCh)
			conn.RemoveSignal(sigCh)
			_ = conn.Close()
		})
	}
}

func (lt *linuxTray) registerWithWatcher() {
	obj := lt.conn.Object(sniWatcherName, dbus.ObjectPath(sniWatcherPath))
	_ = obj.Call(sniWatcherName+".RegisterStatusNotifierItem", 0, lt.busName).Err
}

func (lt *linuxTray) exportSNI() error {
	if err := lt.conn.Export(lt, dbus.ObjectPath(sniObjectPath), sniInterface); err != nil {
		return err
	}

	pixmaps := []sniPixmap{{
		Width:  iconSize,
		Height: iconSize,
		Pixels: iconARGB(),
	}}

	propsSpec := prop.Map{
		sniInterface: {
			"Category":   {Value: "ApplicationStatus", Writable: false, Emit: prop.EmitTrue},
			"Id":         {Value: "placementops", Writable: false, Emit: prop.EmitTrue},
			"Title":      {Value: lt.opts.Title, Writable: false, Emit: prop.EmitTrue},
			"Status":     {Value: "Active", Writable: false, Emit: prop.EmitTrue},
			"IconName":   {Value: "", Writable: false, Emit: prop.EmitTrue},
			"IconPixmap": {Value: pixmaps, Writable: false, Emit: prop.EmitTrue},
			"ToolTip": {
				Value: sniTooltip{
					Title:       lt.opts.Title,
					Description: lt.opts.Tooltip,
				},
				Writable: false,
				Emit:     prop.EmitTrue,
			},
			"ItemIsMenu": {Value: false, Writable: false, Emit: prop.EmitTrue},
			"Menu":       {Value: dbus.ObjectPath(menuObjectPath), Writable: false, Emit: prop.EmitTrue},
		},
	}
	props, err := prop.Export(lt.conn, dbus.ObjectPath(sniObjectPath), propsSpec)
	if err != nil {
		return err
	}

	node := &introspect.Node{
		Name: sniObjectPath,
		Interfaces: []introspect.Interface{
			introspect.IntrospectData,
			prop.IntrospectData,
			{
				Name: sniInterface,
				Methods: []introspect.Method{
					{Name: "Activate", Args: []introspect.Arg{{Name: "x", Type: "i", Direction: "in"}, {Name: "y", Type: "i", Direction: "in"}}},
					{Name: "SecondaryActivate", Args: []introspect.Arg{{Name: "x", Type: "i", Direction: "in"}, {Name: "y", Type: "i", Direction: "in"}}},
					{Name: "ContextMenu", Args: []introspect.Arg{{Name: "x", Type: "i", Direction: "in"}, {Name: "y", Type: "i", Direction: "in"}}},
					{Name: "Scroll", Args: []introspect.Arg{{Name: "delta", Type: "i", Direction: "in"}, {Name: "orientation", Type: "s", Direction: "in"}}},
				},
				Properties: props.Introspection(sniInterface),
			},
		},
	}
	return lt.conn.Export(introspect.NewIntrospectable(node), dbus.ObjectPath(sniObjectPath), "org.freedesktop.DBus.Introspectable")
}

func (lt *linuxTray) exportMenu() error {
	menu := &linuxMenu{lt: lt}
	if err := lt.conn.Export(menu, dbus.ObjectPath(menuObjectPath), dbusMenuIface); err != nil {
		return err
	}

	propsSpec := prop.Map{
		dbusMenuIface: {
			"Version":       {Value: uint32(3), Writable: false, Emit: prop.EmitTrue},
			"TextDirection": {Value: "ltr", Writable: false, Emit: prop.EmitTrue},
			"Status":        {Value: "normal", Writable: false, Emit: prop.EmitTrue},
			"IconThemePath": {Value: []string{}, Writable: false, Emit: prop.EmitTrue},
		},
	}
	props, err := prop.Export(lt.conn, dbus.ObjectPath(menuObjectPath), propsSpec)
	if err != nil {
		return err
	}

	node := &introspect.Node{
		Name: menuObjectPath,
		Interfaces: []introspect.Interface{
			introspect.IntrospectData,
			prop.IntrospectData,
			{
				Name: dbusMenuIface,
				Methods: []introspect.Method{
					{
						Name: "GetLayout",
						Args: []introspect.Arg{
							{Name: "parentId", Type: "i", Direction: "in"},
							{Name: "recursionDepth", Type: "i", Direction: "in"},
							{Name: "propertyNames", Type: "as", Direction: "in"},
							{Name: "revision", Type: "u", Direction: "out"},
							{Name: "layout", Type: "(ia{sv}av)", Direction: "out"},
						},
					},
					{
						Name: "GetGroupProperties",
						Args: []introspect.Arg{
							{Name: "ids", Type: "ai", Direction: "in"},
							{Name: "propertyNames", Type: "as", Direction: "in"},
							{Name: "properties", Type: "a(ia{sv})", Direction: "out"},
						},
					},
					{
						Name: "GetProperty",
						Args: []introspect.Arg{
							{Name: "id", Type: "i", Direction: "in"},
							{Name: "name", Type: "s", Direction: "in"},
							{Name: "value", Type: "v", Direction: "out"},
						},
					},
					{
						Name: "Event",
						Args: []introspect.Arg{
							{Name: "id", Type: "i", Direction: "in"},
							{Name: "eventId", Type: "s", Direction: "in"},
							{Name: "data", Type: "v", Direction: "in"},
							{Name: "timestamp", Type: "u", Direction: "in"},
						},
					},
					{
						Name: "EventGroup",
						Args: []introspect.Arg{
							{Name: "events", Type: "a(isvu)", Direction: "in"},
							{Name: "idErrors", Type: "ai", Direction: "out"},
						},
					},
					{
						Name: "AboutToShow",
						Args: []introspect.Arg{
							{Name: "id", Type: "i", Direction: "in"},
							{Name: "needUpdate", Type: "b", Direction: "out"},
						},
					},
					{
						Name: "AboutToShowGroup",
						Args: []introspect.Arg{
							{Name: "ids", Type: "ai", Direction: "in"},
							{Name: "updatesNeeded", Type: "ai", Direction: "out"},
							{Name: "idErrors", Type: "ai", Direction: "out"},
						},
					},
				},
				Properties: props.Introspection(dbusMenuIface),
			},
		},
	}
	return lt.conn.Export(introspect.NewIntrospectable(node), dbus.ObjectPath(menuObjectPath), "org.freedesktop.DBus.Introspectable")
}

func (lt *linuxTray) Activate(x, y int32) *dbus.Error {
	_ = x
	_ = y
	if lt.opts.OnOpenWeb != nil {
		go lt.opts.OnOpenWeb(lt.opts.WebURL)
	}
	return nil
}

func (lt *linuxTray) SecondaryActivate(x, y int32) *dbus.Error {
	_ = x
	_ = y
	return nil
}

func (lt *linuxTray) ContextMenu(x, y int32) *dbus.Error {
	_ = x
	_ = y
	return nil
}

func (lt *linuxTray) Scroll(delta int32, orientation string) *dbus.Error {
	_ = delta
	_ = orientation
	return nil
}

type linuxMenu struct {
	lt *linuxTray
}

func (m *linuxMenu) itemProps(id int32) map[string]dbus.Variant {
	switch id {
	case 0:
		return map[string]dbus.Variant{
			"children-display": dbus.MakeVariant("submenu"),
		}
	case menuHeaderID:
		return map[string]dbus.Variant{
			"label":   dbus.MakeVariant(m.lt.opts.Title),
			"enabled": dbus.MakeVariant(false),
		}
	case menuSepID:
		return map[string]dbus.Variant{
			"type": dbus.MakeVariant("separator"),
		}
	case menuOpenWebID:
		return map[string]dbus.Variant{
			"label":   dbus.MakeVariant("Open Web"),
			"enabled": dbus.MakeVariant(true),
		}
	case menuQuitID:
		return map[string]dbus.Variant{
			"label":   dbus.MakeVariant("Quit PlacementOps"),
			"enabled": dbus.MakeVariant(true),
		}
	default:
		return nil
	}
}

func (m *linuxMenu) GetLayout(parentID, recursionDepth int32, propertyNames []string) (uint32, dbusMenuLayout, *dbus.Error) {
	_ = propertyNames
	if parentID != 0 {
		props := m.itemProps(parentID)
		if props == nil {
			props = map[string]dbus.Variant{}
		}
		return 1, dbusMenuLayout{ID: parentID, Properties: props, Children: []dbus.Variant{}}, nil
	}

	var children []dbus.Variant
	if recursionDepth != 0 {
		for _, id := range []int32{menuHeaderID, menuSepID, menuOpenWebID, menuQuitID} {
			children = append(children, dbus.MakeVariant(dbusMenuLayout{
				ID:         id,
				Properties: m.itemProps(id),
				Children:   []dbus.Variant{},
			}))
		}
	}
	return 1, dbusMenuLayout{
		ID:         0,
		Properties: m.itemProps(0),
		Children:   children,
	}, nil
}

func (m *linuxMenu) GetGroupProperties(ids []int32, propertyNames []string) ([]dbusMenuPropItem, *dbus.Error) {
	_ = propertyNames
	if len(ids) == 0 {
		ids = []int32{menuHeaderID, menuSepID, menuOpenWebID, menuQuitID}
	}
	out := make([]dbusMenuPropItem, 0, len(ids))
	for _, id := range ids {
		if props := m.itemProps(id); props != nil {
			out = append(out, dbusMenuPropItem{ID: id, Properties: props})
		}
	}
	return out, nil
}

func (m *linuxMenu) GetProperty(id int32, name string) (dbus.Variant, *dbus.Error) {
	props := m.itemProps(id)
	if props == nil {
		return dbus.Variant{}, dbus.NewError("com.canonical.dbusmenu.InvalidID", nil)
	}
	val, ok := props[name]
	if !ok {
		return dbus.Variant{}, dbus.NewError("com.canonical.dbusmenu.InvalidProperty", nil)
	}
	return val, nil
}

func (m *linuxMenu) Event(id int32, eventID string, data dbus.Variant, timestamp uint32) *dbus.Error {
	_ = data
	_ = timestamp
	if eventID != "clicked" {
		return nil
	}
	switch id {
	case menuOpenWebID:
		if m.lt.opts.OnOpenWeb != nil {
			go m.lt.opts.OnOpenWeb(m.lt.opts.WebURL)
		}
	case menuQuitID:
		if m.lt.opts.OnQuit != nil {
			go m.lt.opts.OnQuit()
		}
	}
	return nil
}

func (m *linuxMenu) EventGroup(events []dbusMenuEvent) ([]int32, *dbus.Error) {
	for _, ev := range events {
		_ = m.Event(ev.ID, ev.EventID, ev.Data, ev.Timestamp)
	}
	return []int32{}, nil
}

func (m *linuxMenu) AboutToShow(id int32) (bool, *dbus.Error) {
	_ = id
	return false, nil
}

func (m *linuxMenu) AboutToShowGroup(ids []int32) ([]int32, []int32, *dbus.Error) {
	_ = ids
	return []int32{}, []int32{}, nil
}

func openBrowser(url string) {
	u := strings.TrimSpace(url)
	if u == "" {
		return
	}
	if bin, err := exec.LookPath("xdg-open"); err == nil {
		_ = exec.Command(bin, u).Start()
		return
	}
	if bin, err := exec.LookPath("gio"); err == nil {
		_ = exec.Command(bin, "open", u).Start()
	}
}
