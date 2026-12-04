#Requires AutoHotkey v2.0
#SingleInstance Force
; Routes Windows' own keys to Dusk Shell, which listens for Ctrl+Alt+Shift+F13..F18.
;   Win tap      -> Dusk launcher (instead of Start)
;   Alt+Tab      -> Dusk window switcher (release Alt to pick)
; Every other Win+<key> shortcut keeps working.

; A tap of Win alone opens the launcher. InputHook watches for any other key while Win is held,
; so the masking key we send ourselves can't confuse it (A_PriorKey sometimes could).
winIH := InputHook("L0 V")
winIH.KeyOpt("{All}", "N")
winIH.KeyOpt("{LWin}{vkE8}", "-N")   ; Win's own key-repeat and our mask key don't count
winUsed := false
winSwitch := false
winAction := ""
winIH.OnKeyDown := (*) => (winUsed := true)
*~LWin:: {   ; * = also when Shift/Ctrl/Alt are already held (Win+Shift+S pressed Shift first)
    global winUsed
    if winIH.InProgress
        return
    winUsed := false
    Send "{Blind}{vkE8}"          ; stops Windows treating the tap as "open Start"
    winIH.Start()
}
*~LWin Up:: {
    global winUsed, winSwitch, winAction
    winIH.Stop()
    if winAction != "" {           ; a Win+key Dusk handles (Win+S, Win+D...): do it now that Win is up
        act := winAction, winAction := ""
        Send act
        return
    }
    if winSwitch {                   ; Win+Tab switcher: letting go of Win picks the window
        winSwitch := false
        Send "^!+{F16}"
        return
    }
    ; only a clean tap of Win by itself: no other key, no modifier held, no mouse click in between
    if winUsed || A_PriorKey != "LWin" || GetKeyState("Shift") || GetKeyState("Ctrl") || GetKeyState("Alt")
        return
    Send "^!+{F13}"
}
; ---- Windows' own shell UI is replaced by Dusk: nothing old pops up ----
; Win is let go first (Win+Ctrl+Alt+Shift would be the Office/Copilot key)
#s::
#q::
#x:: {                                             ; search / power menu -> Dusk launcher (it searches apps)
    global winAction := "^!+{F13}"              ; sent once Win is let go, so Windows can't mix it with Win
}
^Esc::Send "{Blind}{Ctrl up}^!+{F13}"              ; Ctrl+Esc (old Start) -> Dusk launcher
Volume_Up::Send "^!+{F20}"                         ; volume keys -> Dusk's volume pop-up (not Windows' old one)
Volume_Down::Send "^!+{F21}"
Volume_Mute::Send "^!+{F22}"
#a::return                                         ; Action Centre
#b::return                                         ; focus hidden taskbar tray
#t::return                                         ; cycle hidden taskbar buttons
; Win+Tab -> Dusk window switcher; Tab again moves along, letting go of Win picks
#Tab:: {
    global winSwitch
    if winSwitch {
        Send "{Blind}{LWin up}^!+{F14}"
        return
    }
    winSwitch := true
    Send "{Blind}{LWin up}^!+{F14}"
}
; a mouse click while Win is held (Win+click) isn't a tap either
#HotIf GetKeyState("LWin", "P")
~*LButton::
~*RButton:: {
    global winUsed
    winUsed := true
}
#HotIf
; Win is let go first: Win+Ctrl+Alt+Shift is Windows' Office/Copilot key
#d:: {
    global winAction := "^!+{F19}"
}   ; Dusk's own show-desktop (Windows' one hides our desktop)

switching := false
!Tab:: {
    global switching
    switching := true
    Send "{Blind}^+{F14}"            ; Alt is already held, so this arrives as Ctrl+Alt+Shift+F14
}
!+Tab:: {
    global switching
    switching := true
    Send "{Blind}^{F15}"
}
~LAlt Up:: {
    global switching
    if switching {
        switching := false
        Send "^!+{F16}"
    }
}
#HotIf switching
Esc:: {
    global switching
    switching := false
    Send "^!+{F17}"
}
#HotIf

