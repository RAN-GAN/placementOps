//go:build windows

package tray

import (
	"fmt"
	"runtime"
	"sync"
	"sync/atomic"
	"syscall"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	wmNull           = 0x0000
	wmDestroy        = 0x0002
	wmClose          = 0x0010
	wmApp            = 0x8000
	wmTrayCallback   = wmApp + 1
	wmLButtonUp      = 0x0202
	wmRButtonUp      = 0x0205
	wmContextMenu    = 0x007B
	swShowNormal     = 1
	nimAdd           = 0x00000000
	nimDelete        = 0x00000002
	nifMessage       = 0x00000001
	nifIcon          = 0x00000002
	nifTip           = 0x00000004
	mfString         = 0x00000000
	mfGrayed         = 0x00000001
	mfSeparator      = 0x00000800
	tpmReturnCmd     = 0x0100
	tpmNoNotify      = 0x0080
	tpmRightButton   = 0x0002
	menuIDOpenWeb    = 1001
	menuIDQuit       = 1002
	trayIconID       = 1
	trayClassPrefix  = "PlacementOpsTrayWindowClass"
)

var (
	kernel32Mod = windows.NewLazySystemDLL("kernel32.dll")
	user32Mod   = windows.NewLazySystemDLL("user32.dll")
	gdi32Mod    = windows.NewLazySystemDLL("gdi32.dll")
	shell32Mod  = windows.NewLazySystemDLL("shell32.dll")

	procGetModuleHandleW      = kernel32Mod.NewProc("GetModuleHandleW")
	procRegisterClassExW      = user32Mod.NewProc("RegisterClassExW")
	procUnregisterClassW      = user32Mod.NewProc("UnregisterClassW")
	procCreateWindowExW       = user32Mod.NewProc("CreateWindowExW")
	procDestroyWindow         = user32Mod.NewProc("DestroyWindow")
	procDefWindowProcW        = user32Mod.NewProc("DefWindowProcW")
	procGetMessageW           = user32Mod.NewProc("GetMessageW")
	procTranslateMessage      = user32Mod.NewProc("TranslateMessage")
	procDispatchMessageW      = user32Mod.NewProc("DispatchMessageW")
	procPostMessageW          = user32Mod.NewProc("PostMessageW")
	procPostQuitMessage       = user32Mod.NewProc("PostQuitMessage")
	procRegisterWindowMessage = user32Mod.NewProc("RegisterWindowMessageW")
	procCreatePopupMenu       = user32Mod.NewProc("CreatePopupMenu")
	procAppendMenuW           = user32Mod.NewProc("AppendMenuW")
	procTrackPopupMenu        = user32Mod.NewProc("TrackPopupMenu")
	procDestroyMenu           = user32Mod.NewProc("DestroyMenu")
	procGetCursorPos          = user32Mod.NewProc("GetCursorPos")
	procSetForegroundWindow   = user32Mod.NewProc("SetForegroundWindow")
	procCreateIconIndirect    = user32Mod.NewProc("CreateIconIndirect")
	procDestroyIcon           = user32Mod.NewProc("DestroyIcon")

	procCreateBitmap = gdi32Mod.NewProc("CreateBitmap")
	procDeleteObject = gdi32Mod.NewProc("DeleteObject")

	procShellNotifyIconW = shell32Mod.NewProc("Shell_NotifyIconW")
	procShellExecuteW    = shell32Mod.NewProc("ShellExecuteW")
)

type wndClassExW struct {
	CbSize        uint32
	Style         uint32
	LpfnWndProc   uintptr
	CbClsExtra    int32
	CbWndExtra    int32
	HInstance     windows.Handle
	HIcon         windows.Handle
	HCursor       windows.Handle
	HbrBackground windows.Handle
	LpszMenuName  *uint16
	LpszClassName *uint16
	HIconSm       windows.Handle
}

type pointStruct struct {
	X int32
	Y int32
}

type msgStruct struct {
	HWnd    windows.Handle
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Pt      pointStruct
}

type iconInfo struct {
	FIcon    int32
	XHotspot uint32
	YHotspot uint32
	HbmMask  windows.Handle
	HbmColor windows.Handle
}

type notifyIconDataW struct {
	CbSize           uint32
	HWnd             windows.Handle
	UID              uint32
	UFlags           uint32
	UCallbackMessage uint32
	HIcon            windows.Handle
	SzTip            [128]uint16
	DwState          uint32
	DwStateMask      uint32
	SzInfo           [256]uint16
	UTimeoutOrVer    uint32
	SzInfoTitle      [64]uint16
	DwInfoFlags      uint32
	GuidItem         windows.GUID
	HBalloonIcon     windows.Handle
}

type windowsTray struct {
	opts             Options
	hwnd             windows.Handle
	hIcon            windows.Handle
	nid              notifyIconDataW
	taskbarCreatedID uint32
	menuOpen         atomic.Bool
}

var (
	trayMu          sync.RWMutex
	activeTrays     = map[windows.Handle]*windowsTray{}
	wndProcOnce     sync.Once
	wndProcCallback uintptr
	classSeq        atomic.Uint64
)

func getWndProcCallback() uintptr {
	wndProcOnce.Do(func() {
		wndProcCallback = syscall.NewCallback(trayWndProc)
	})
	return wndProcCallback
}

func startPlatformTray(opts Options) func() {
	ready := make(chan bool, 1)
	done := make(chan struct{})

	var wtMu sync.Mutex
	var wt *windowsTray

	go func() {
		defer close(done)
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()

		hInstRaw, _, _ := procGetModuleHandleW.Call(0)
		hInst := windows.Handle(hInstRaw)

		className := fmt.Sprintf("%s_%d", trayClassPrefix, classSeq.Add(1))
		classPtr, err := windows.UTF16PtrFromString(className)
		if err != nil {
			ready <- false
			return
		}
		winTitlePtr, _ := windows.UTF16PtrFromString(opts.Title)

		wc := wndClassExW{
			CbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
			LpfnWndProc:   getWndProcCallback(),
			HInstance:     hInst,
			LpszClassName: classPtr,
		}
		atom, _, _ := procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))
		if atom == 0 {
			ready <- false
			return
		}
		defer procUnregisterClassW.Call(uintptr(unsafe.Pointer(classPtr)), uintptr(hInst))

		hwndRaw, _, _ := procCreateWindowExW.Call(
			0,
			uintptr(unsafe.Pointer(classPtr)),
			uintptr(unsafe.Pointer(winTitlePtr)),
			0,
			0, 0, 0, 0,
			0,
			0,
			uintptr(hInst),
			0,
		)
		hwnd := windows.Handle(hwndRaw)
		if hwnd == 0 {
			ready <- false
			return
		}

		hIcon := createTrayHICON()
		taskbarMsgPtr, _ := windows.UTF16PtrFromString("TaskbarCreated")
		taskbarCreated, _, _ := procRegisterWindowMessage.Call(uintptr(unsafe.Pointer(taskbarMsgPtr)))

		t := &windowsTray{
			opts:             opts,
			hwnd:             hwnd,
			hIcon:            hIcon,
			taskbarCreatedID: uint32(taskbarCreated),
		}
		t.nid = notifyIconDataW{
			CbSize:           uint32(unsafe.Sizeof(notifyIconDataW{})),
			HWnd:             hwnd,
			UID:              trayIconID,
			UFlags:           nifMessage | nifIcon | nifTip,
			UCallbackMessage: wmTrayCallback,
			HIcon:            hIcon,
		}
		copyUTF16Fixed(t.nid.SzTip[:], opts.Tooltip)

		trayMu.Lock()
		activeTrays[hwnd] = t
		trayMu.Unlock()

		ok, _, _ := procShellNotifyIconW.Call(nimAdd, uintptr(unsafe.Pointer(&t.nid)))
		if ok == 0 {
			trayMu.Lock()
			delete(activeTrays, hwnd)
			trayMu.Unlock()
			_, _, _ = procDestroyWindow.Call(uintptr(hwnd))
			if hIcon != 0 {
				_, _, _ = procDestroyIcon.Call(uintptr(hIcon))
			}
			ready <- false
			return
		}

		wtMu.Lock()
		wt = t
		wtMu.Unlock()
		ready <- true

		var msg msgStruct
		for {
			ret, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
			if int32(ret) <= 0 {
				break
			}
			_, _, _ = procTranslateMessage.Call(uintptr(unsafe.Pointer(&msg)))
			_, _, _ = procDispatchMessageW.Call(uintptr(unsafe.Pointer(&msg)))
		}

		_, _, _ = procShellNotifyIconW.Call(nimDelete, uintptr(unsafe.Pointer(&t.nid)))
		trayMu.Lock()
		delete(activeTrays, hwnd)
		trayMu.Unlock()
		if hIcon != 0 {
			_, _, _ = procDestroyIcon.Call(uintptr(hIcon))
		}
	}()

	if !<-ready {
		return func() {}
	}

	var stopOnce sync.Once
	return func() {
		stopOnce.Do(func() {
			wtMu.Lock()
			t := wt
			wtMu.Unlock()
			if t != nil && t.hwnd != 0 {
				_, _, _ = procPostMessageW.Call(uintptr(t.hwnd), wmClose, 0, 0)
				<-done
			}
		})
	}
}

func trayWndProc(hwnd windows.Handle, msg uint32, wParam, lParam uintptr) uintptr {
	trayMu.RLock()
	t := activeTrays[hwnd]
	trayMu.RUnlock()

	if t != nil {
		if t.taskbarCreatedID != 0 && msg == t.taskbarCreatedID {
			_, _, _ = procShellNotifyIconW.Call(nimAdd, uintptr(unsafe.Pointer(&t.nid)))
			return 0
		}
		switch msg {
		case wmTrayCallback:
			event := uint32(lParam)
			switch event {
			case wmLButtonUp:
				if t.opts.OnOpenWeb != nil {
					go t.opts.OnOpenWeb(t.opts.WebURL)
				}
			case wmRButtonUp, wmContextMenu:
				t.showMenu()
			}
			return 0
		case wmClose:
			_, _, _ = procDestroyWindow.Call(uintptr(hwnd))
			return 0
		case wmDestroy:
			_, _, _ = procPostQuitMessage.Call(0)
			return 0
		}
	}

	ret, _, _ := procDefWindowProcW.Call(uintptr(hwnd), uintptr(msg), wParam, lParam)
	return ret
}

func (t *windowsTray) showMenu() {
	if !t.menuOpen.CompareAndSwap(false, true) {
		return
	}
	defer t.menuOpen.Store(false)

	hMenuRaw, _, _ := procCreatePopupMenu.Call()
	hMenu := windows.Handle(hMenuRaw)
	if hMenu == 0 {
		return
	}
	defer procDestroyMenu.Call(uintptr(hMenu))

	headerPtr, _ := windows.UTF16PtrFromString(t.opts.Title)
	openPtr, _ := windows.UTF16PtrFromString("Open Web")
	quitPtr, _ := windows.UTF16PtrFromString("Quit PlacementOps")

	_, _, _ = procAppendMenuW.Call(uintptr(hMenu), mfString|mfGrayed, 0, uintptr(unsafe.Pointer(headerPtr)))
	_, _, _ = procAppendMenuW.Call(uintptr(hMenu), mfSeparator, 0, 0)
	_, _, _ = procAppendMenuW.Call(uintptr(hMenu), mfString, menuIDOpenWeb, uintptr(unsafe.Pointer(openPtr)))
	_, _, _ = procAppendMenuW.Call(uintptr(hMenu), mfString, menuIDQuit, uintptr(unsafe.Pointer(quitPtr)))

	var pt pointStruct
	_, _, _ = procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	_, _, _ = procSetForegroundWindow.Call(uintptr(t.hwnd))

	cmd, _, _ := procTrackPopupMenu.Call(
		uintptr(hMenu),
		tpmReturnCmd|tpmNoNotify|tpmRightButton,
		uintptr(pt.X),
		uintptr(pt.Y),
		0,
		uintptr(t.hwnd),
		0,
	)
	_, _, _ = procPostMessageW.Call(uintptr(t.hwnd), wmNull, 0, 0)

	switch uint32(cmd) {
	case menuIDOpenWeb:
		if t.opts.OnOpenWeb != nil {
			go t.opts.OnOpenWeb(t.opts.WebURL)
		}
	case menuIDQuit:
		if t.opts.OnQuit != nil {
			go t.opts.OnQuit()
		}
	}
}

func createTrayHICON() windows.Handle {
	bgra := iconBGRA()
	mask := make([]byte, (iconSize/8)*iconSize)

	hbmColorRaw, _, _ := procCreateBitmap.Call(
		iconSize,
		iconSize,
		1,
		32,
		uintptr(unsafe.Pointer(&bgra[0])),
	)
	hbmColor := windows.Handle(hbmColorRaw)
	if hbmColor == 0 {
		return 0
	}
	defer procDeleteObject.Call(uintptr(hbmColor))

	hbmMaskRaw, _, _ := procCreateBitmap.Call(
		iconSize,
		iconSize,
		1,
		1,
		uintptr(unsafe.Pointer(&mask[0])),
	)
	hbmMask := windows.Handle(hbmMaskRaw)
	if hbmMask == 0 {
		return 0
	}
	defer procDeleteObject.Call(uintptr(hbmMask))

	ii := iconInfo{
		FIcon:    1,
		HbmMask:  hbmMask,
		HbmColor: hbmColor,
	}
	hIconRaw, _, _ := procCreateIconIndirect.Call(uintptr(unsafe.Pointer(&ii)))
	return windows.Handle(hIconRaw)
}

func copyUTF16Fixed(dst []uint16, s string) {
	if len(dst) == 0 {
		return
	}
	encoded := utf16.Encode([]rune(s))
	max := len(dst) - 1
	if len(encoded) > max {
		encoded = encoded[:max]
	}
	copy(dst, encoded)
	dst[len(encoded)] = 0
}

func openBrowser(url string) {
	if url == "" {
		return
	}
	verbPtr, err := windows.UTF16PtrFromString("open")
	if err != nil {
		return
	}
	urlPtr, err := windows.UTF16PtrFromString(url)
	if err != nil {
		return
	}
	_, _, _ = procShellExecuteW.Call(
		0,
		uintptr(unsafe.Pointer(verbPtr)),
		uintptr(unsafe.Pointer(urlPtr)),
		0,
		0,
		swShowNormal,
	)
}
