' Runs a PowerShell script with no console window.
' Usage: wscript.exe run-hidden.vbs "C:\path\to\script.ps1" ["argument"]
' The optional argument is passed on to the script (used for steamtrenddesk: links from notifications).
If WScript.Arguments.Count = 0 Then WScript.Quit 1
Set shell = CreateObject("WScript.Shell")
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & WScript.Arguments(0) & """"
If WScript.Arguments.Count > 1 Then cmd = cmd & " """ & Replace(WScript.Arguments(1), """", "") & """"
shell.Run cmd, 0, False
