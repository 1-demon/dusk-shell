# Dusk Shell

A custom desktop shell for **Windows 10** that makes Windows not look like Windows: a dusk-themed top bar, a dock, an app launcher, an Alt+Tab switcher, themed notifications and a desktop, on every monitor. Built with Electron.

## Features

- **Top bar:** clock, background-apps tray (with app icons), notification history, network, volume and control menus. It hides automatically when an app covers the top of the screen; rest the mouse at the top edge to bring it back.
- **Dock:** pinned and running apps in a stable order, with right-click options to keep an app in the dock or close it. It slides away when an app covers it.
- **Launcher (Win key):** a searchable grid of all your apps. Right-click an app to pin it to the dock.
- **Launcher extras:** type a sum such as `12*7` or `2^10` to see the answer (Enter copies it). If no app matches, Enter searches the web.
- **Hot corner:** rest the mouse in the top-left corner of the main screen to open the launcher. You can turn this off in the control menu.
- **Control menu toggles:** Do Not Disturb keeps notifications in the bell's history without pop-ups. Keep Awake stops the screen and PC from sleeping until you switch it off.
- **Volume keys** show Dusk's own volume pop-up instead of Windows' old one.
- **Self-repair:** if part of Dusk crashes, it restarts itself without showing the Windows taskbar in between.
- **Window switcher (Alt+Tab or Win+Tab):** opens Dusk's own switcher instead of Windows'.
- **Notifications:** Windows notifications are shown as Dusk-styled cards. Windows' own banners are turned off while Dusk runs and switched back on when it quits.
- **Windows' own shell UI is replaced:** Win+S, Win+Q, Win+X and Ctrl+Esc open the Dusk launcher. Everyday tools such as Win+E, Win+I, Win+V and Win+Shift+S keep working.
- **Multi-monitor:** each monitor gets its own desktop and top bar.
- **Lightweight:** under 100 MB of RAM while idle. Dusk hands memory it isn't using back to Windows.
- **Restores Windows on quit:** the taskbar and notification banners come back when Dusk quits.

## Requirements

- Windows 10 (64-bit)
- [Node.js](https://nodejs.org) 20 or later
- [AutoHotkey v2](https://www.autohotkey.com), which routes the Win key and Alt+Tab to Dusk. Without it Dusk still runs, but those keys behave as in normal Windows.

## Install and run

```powershell
git clone https://github.com/1-demon/dusk-shell.git
cd dusk-shell
npm install
npm start
```

To start Dusk when you log in, create a Task Scheduler task with an "At log on" trigger. The task should run `node_modules\electron\dist\electron.exe` with the project folder as its argument.

To quit Dusk, click the logo on the top bar and choose **Quit Dusk**. Windows goes back to normal.

## The helper

`helper/dusk-helper.exe` is a small C# program. It handles volume, now-playing media, network status, the Start-menu app list, app icons and the tray-icon list. It talks to Dusk with one line of JSON per request over stdin and stdout.

A prebuilt copy is included. To build it yourself from `helper/helper.cs`, you need the Windows 10 SDK, which provides `Windows.winmd`. Then run:

```powershell
helper\build.cmd
```

It uses the C# compiler that comes with Windows (.NET Framework 4), so you don't need Visual Studio.

## Project layout

| Path | What it is |
|---|---|
| `main.js` | The shell itself: windows, auto-hide, hotkeys, menus, notifications |
| `native.js` | Win32 calls through [koffi](https://koffi.dev) (window positions, focus, taskbar) |
| `helper.js`, `helper/` | The C# helper and the code that talks to it |
| `ui/` | The pages: bar, dock, desktop, overlay (launcher, switcher, panels), notifications |
| `keys/dusk-keys.ahk` | AutoHotkey v2 script that routes Windows keys to Dusk |

Your settings (pinned apps, wallpaper and so on) are kept in `%APPDATA%\dusk-shell\config.json`, not in the repo.

## Notes

- Dusk sets the Windows taskbar to auto-hide while it runs, and turns that off again when it quits.
- Notification cards work by reading Windows' notification database (`wpndatabase.db`) read-only.
- This is a personal project shared as-is. Issues and pull requests are welcome.

## License

[MIT](LICENSE)
