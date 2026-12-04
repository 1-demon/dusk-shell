// Win32 calls Dusk needs: list/activate windows, reserve screen edges (AppBars), hide the Windows taskbar.
const koffi = require('koffi');
const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const dwm = koffi.load('dwmapi.dll');
const shell32 = koffi.load('shell32.dll');

const EnumProc = koffi.proto('bool __stdcall EnumProc(intptr hwnd, intptr lp)');
const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumProc *cb, intptr lp)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr h)');
const IsIconic = user32.func('bool __stdcall IsIconic(intptr h)');
const GetWindow = user32.func('intptr __stdcall GetWindow(intptr h, uint32 cmd)');
const GetWindowLongPtrW = user32.func('intptr __stdcall GetWindowLongPtrW(intptr h, int idx)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(intptr h, _Out_ uint8_t *buf, int n)');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr h, _Out_ uint32_t *pid)');
const GetForegroundWindow = user32.func('intptr __stdcall GetForegroundWindow()');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr h)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(intptr h, int cmd)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr h, intptr after, int x, int y, int cx, int cy, uint32 flags)');
const FindWindowW = user32.func('intptr __stdcall FindWindowW(str16 cls, str16 name)');
const PostMessageW = user32.func('bool __stdcall PostMessageW(intptr h, uint32 msg, uintptr w, intptr l)');
const keybd_event = user32.func('void __stdcall keybd_event(uint8 vk, uint8 scan, uint32 flags, uintptr extra)');
const OpenProcess = kernel32.func('intptr __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr h, uint32 flags, _Out_ uint8_t *buf, _Inout_ uint32_t *size)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr h)');
const DwmGetWindowAttribute = dwm.func('int __stdcall DwmGetWindowAttribute(intptr h, uint32 attr, _Out_ int32_t *val, uint32 size)');

const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
const APPBARDATA = koffi.struct('APPBARDATA', {
  cbSize: 'uint32', hWnd: 'intptr', uCallbackMessage: 'uint32', uEdge: 'uint32', rc: RECT, lParam: 'intptr',
});
const SHAppBarMessage = shell32.func('uintptr __stdcall SHAppBarMessage(uint32 msg, _Inout_ APPBARDATA *data)');

const pathCache = new Map();
function exePath(pid) {
  if (pathCache.has(pid)) return pathCache.get(pid);
  let p = '';
  const h = OpenProcess(0x1000 /* QUERY_LIMITED_INFORMATION */, false, pid);
  if (h) {
    const buf = Buffer.alloc(1040); const size = [520];
    if (QueryFullProcessImageNameW(h, 0, buf, size)) p = buf.toString('utf16le', 0, size[0] * 2);
    CloseHandle(h);
  }
  pathCache.set(pid, p);
  return p;
}

function title(h) {
  const buf = Buffer.alloc(1024);
  const n = GetWindowTextW(h, buf, 512);
  return buf.toString('utf16le', 0, n * 2);
}

// Top-level app windows a user would expect to see in a dock (what the Windows taskbar shows).
function listWindows(skipPids) {
  const out = [];
  EnumWindows((h) => {
    if (!IsWindowVisible(h) || GetWindow(h, 4 /* GW_OWNER */)) return true;
    const ex = Number(GetWindowLongPtrW(h, -20));
    if (ex & 0x80 /* TOOLWINDOW */ || ex & 0x08000000 /* NOACTIVATE */) return true;
    const cloaked = [0]; DwmGetWindowAttribute(h, 14 /* CLOAKED */, cloaked, 4);
    if (cloaked[0]) return true;
    const t = title(h);
    if (!t || t === 'Program Manager') return true;
    const pid = [0]; GetWindowThreadProcessId(h, pid);
    if (skipPids.has(pid[0])) return true;
    out.push({ hwnd: Number(h), title: t, pid: pid[0], exe: exePath(pid[0]), minimized: IsIconic(h) });
    return true;
  }, 0);
  return out;
}

function activate(hwnd) {
  if (IsIconic(hwnd)) ShowWindow(hwnd, 9 /* SW_RESTORE */);
  // a synthetic Alt tap lifts Windows' foreground lock so the switch is allowed
  keybd_event(0x12, 0, 0, 0); keybd_event(0x12, 0, 2, 0);
  SetForegroundWindow(hwnd);
}
const minimize = (hwnd) => ShowWindow(hwnd, 6 /* SW_MINIMIZE */);
const closeWindow = (hwnd) => PostMessageW(hwnd, 0x10 /* WM_CLOSE */, 0, 0);
const foreground = () => Number(GetForegroundWindow());
// bottom of the stack, but still above Windows' own desktop (Progman), which goes under us
function toBottom(hwnd) {
  SetWindowPos(hwnd, 1 /* HWND_BOTTOM */, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
  const pm = FindWindowW('Progman', null);
  if (pm) SetWindowPos(pm, 1, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
}

const FindWindowExW = user32.func('intptr __stdcall FindWindowExW(intptr parent, intptr after, str16 cls, str16 name)');
const SetWindowLongPtrW = user32.func('intptr __stdcall SetWindowLongPtrW(intptr h, int idx, intptr v)');
const SetLayeredWindowAttributes = user32.func('bool __stdcall SetLayeredWindowAttributes(intptr h, uint32 key, uint8 alpha, uint32 flags)');
// every Windows taskbar: the main one and one per extra monitor
function taskbars() {
  const out = [FindWindowW('Shell_TrayWnd', null)];
  for (let h = 0; (h = FindWindowExW(0, h, 'Shell_SecondaryTrayWnd', null)); ) out.push(h);
  return out.filter(Boolean);
}
// Hidden, and also fully see-through: Windows re-shows its taskbar for a moment when focus changes
// (opening Task Manager, for one), and see-through means even that moment shows nothing.
const clear = new Set();
function setTaskbarVisible(show) {
  for (const h of taskbars()) {
    if (!show && !clear.has(h)) {
      SetWindowLongPtrW(h, -20, Number(GetWindowLongPtrW(h, -20)) | 0x80000 /* LAYERED */);
      SetLayeredWindowAttributes(h, 0, 0, 2 /* ALPHA */); clear.add(h);
    } else if (show) {
      SetLayeredWindowAttributes(h, 0, 255, 2); clear.delete(h);
    }
    if (IsWindowVisible(h) !== show) ShowWindow(h, show ? 5 : 0);
  }
}

// Reserve a strip of the screen so maximised windows stop at our bar/dock.
const EDGES = { top: 1, bottom: 3 };
function appbar(hwnd, edge, rect) {
  const d = { cbSize: koffi.sizeof(APPBARDATA), hWnd: hwnd, uCallbackMessage: 0x401, uEdge: EDGES[edge], rc: rect, lParam: 0 };
  SHAppBarMessage(0 /* NEW */, d);
  SHAppBarMessage(2 /* QUERYPOS */, d);
  if (edge === 'top') d.rc.bottom = d.rc.top + (rect.bottom - rect.top);
  else d.rc.top = d.rc.bottom - (rect.bottom - rect.top);
  SHAppBarMessage(3 /* SETPOS */, d);
}
// auto-hide frees the taskbar's strip at the bottom while Dusk runs; Dusk turns it back off when it quits
function setTaskbarAutoHide(on) {
  const h = FindWindowW('Shell_TrayWnd', null);
  SHAppBarMessage(10 /* SETSTATE */, { cbSize: koffi.sizeof(APPBARDATA), hWnd: h, uCallbackMessage: 0, uEdge: 0, rc: { left: 0, top: 0, right: 0, bottom: 0 }, lParam: on ? 1 : 2 });
}
function appbarRemove(hwnd) {
  SHAppBarMessage(1 /* REMOVE */, { cbSize: koffi.sizeof(APPBARDATA), hWnd: hwnd, uCallbackMessage: 0, uEdge: 0, rc: { left: 0, top: 0, right: 0, bottom: 0 }, lParam: 0 });
}

// media keys work for any player
const KEYS = { playpause: 0xB3, next: 0xB0, prev: 0xB1 };
function mediaKey(k) { keybd_event(KEYS[k], 0, 0, 0); keybd_event(KEYS[k], 0, 2, 0); }

// exact placement in physical pixels (Windows clamps new windows to the work area otherwise)
const place = (hwnd, x, y, w, h) => SetWindowPos(hwnd, 0, x, y, w, h, 0x0004 | 0x0010);

const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr h, _Out_ RECT *r)');
const rectOf = (hwnd) => { const r = {}; return GetWindowRect(hwnd, r) && !IsIconic(hwnd) ? r : null; };

const GetAsyncKeyState = user32.func('short __stdcall GetAsyncKeyState(int vk)');
// true while the left or right mouse button is held (e.g. dragging a window)
const mouseDown = () => (GetAsyncKeyState(0x01) & 0x8000) !== 0 || (GetAsyncKeyState(0x02) & 0x8000) !== 0;

// hands a process's idle memory back to Windows (it pages back in as needed)
const K32EmptyWorkingSet = kernel32.func('bool __stdcall K32EmptyWorkingSet(intptr h)');
const trim = (pid) => { const h = OpenProcess(0x0100 | 0x0400 /* SET_QUOTA | QUERY_INFORMATION */, false, pid); if (!h) return; K32EmptyWorkingSet(h); CloseHandle(h); };

module.exports = { trim, mouseDown, setTaskbarAutoHide, rectOf, place, listWindows, activate, minimize, closeWindow, foreground, toBottom, setTaskbarVisible, appbar, appbarRemove, mediaKey };


