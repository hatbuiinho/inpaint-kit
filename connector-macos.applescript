on launcherCommand()
  set appPath to POSIX path of (path to me)
  set parentPath to do shell script "/usr/bin/dirname " & quoted form of (text 1 thru -2 of appPath)
  set launcher to parentPath & "/connector-launch.mjs"
  return "export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH; node " & quoted form of launcher
end launcherCommand

on run
  set launchCommand to my launcherCommand()
  try
    set answer to do shell script "/bin/zsh -lc " & quoted form of (launchCommand & " --open")
    if answer does not contain "CONNECTOR_RUNNING" then return -- just started: stay out of sight
    set folderPath to last paragraph of answer
    activate
    display dialog "Connector đang chạy ở nền." & return & return & "Trong Photoshop, chọn thư mục này nếu đây là lần đầu:" & return & folderPath with title "TTPQ Connector" buttons {"Dừng", "Mở thư mục", "OK"} default button "OK"
    set choice to button returned of result
    if choice is "Mở thư mục" then
      do shell script "/usr/bin/open " & quoted form of folderPath
    else if choice is "Dừng" then
      do shell script "/bin/zsh -lc " & quoted form of (launchCommand & " --stop")
    end if
  on error messageText number errorNumber
    if errorNumber is not -128 then
      activate
      display alert "Không mở được TTPQ Connector" message messageText
    end if
  end try
end run

on open droppedFiles
  try
    set launchCommand to my launcherCommand() & " --import"
    repeat with droppedFile in droppedFiles
      set launchCommand to launchCommand & " " & quoted form of (POSIX path of droppedFile)
    end repeat
    do shell script "/bin/zsh -lc " & quoted form of launchCommand
  on error messageText
    display alert "Không thêm được ảnh tham chiếu" message messageText
  end try
end open
