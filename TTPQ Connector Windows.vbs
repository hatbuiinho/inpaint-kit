Option Explicit

Dim shell, files, command, logPath, code, log, detail, folder, stopping, quiet, nodePath, index
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
folder = files.GetParentFolderName(WScript.ScriptFullName)
logPath = files.BuildPath(shell.ExpandEnvironmentStrings("%TEMP%"), files.GetTempName())
nodePath = files.BuildPath(folder, "runtime\node.exe")
If files.FileExists(nodePath) Then
  command = Quote(nodePath)
Else
  command = "node"
End If
command = command & " " & Quote(files.BuildPath(folder, "connector-launch.mjs"))
stopping = False
quiet = False
For index = 0 To WScript.Arguments.Count - 1
  If LCase(WScript.Arguments(index)) = "/stop" Then stopping = True
  If LCase(WScript.Arguments(index)) = "/quiet" Then quiet = True
Next
If stopping Then command = command & " --stop"
code = shell.Run(Quote(shell.ExpandEnvironmentStrings("%ComSpec%")) & _
  " /d /s /c " & Quote(command & " > " & Quote(logPath) & " 2>&1"), 0, True)

detail = ""
If files.FileExists(logPath) Then
  If code = 0 Then
    detail = ReadUtf8(logPath)
  Else
    Set log = files.OpenTextFile(logPath, 1)
    If Not log.AtEndOfStream Then detail = Trim(log.ReadAll)
    log.Close
  End If
  files.DeleteFile logPath
End If

If code = 0 Then
  If stopping Then
    If Not quiet Then MsgBox "Connector has stopped.", vbInformation, "TTPQ Connector"
    WScript.Quit
  End If
  If quiet Then WScript.Quit
  MsgBox "Connector is running in the background." & vbCrLf & vbCrLf & _
    "In Photoshop, choose this folder only on first setup:" & vbCrLf & detail, _
    vbInformation, "TTPQ Connector"
Else
  MsgBox "Connector did not start. Make sure Node.js 22+ and npm are installed." & _
    vbCrLf & detail, vbExclamation, "TTPQ Connector"
End If

Function Quote(value)
  Quote = Chr(34) & value & Chr(34)
End Function

Function ReadUtf8(path)
  Dim stream
  Set stream = CreateObject("ADODB.Stream")
  stream.Type = 2
  stream.Charset = "utf-8"
  stream.Open
  stream.LoadFromFile path
  ReadUtf8 = Trim(stream.ReadText)
  stream.Close
End Function
