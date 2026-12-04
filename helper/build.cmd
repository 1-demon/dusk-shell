@echo off
rem Builds dusk-helper.exe with the C# compiler that ships with Windows (.NET Framework 4).
set FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319
set FAC=%FW%
rem WinRT types (Windows SDK's single Windows.winmd); only needed to build, not to run
for /d %%d in ("%ProgramFiles(x86)%\Windows Kits\10\UnionMetadata\10.*") do if exist "%%d\Windows.winmd" set WIN=%%d\Windows.winmd
for /d %%d in ("%ProgramFiles(x86)%\Reference Assemblies\Microsoft\Framework\.NETFramework\v4.*") do if exist "%%d\Facades\System.Runtime.dll" set FAC=%%d\Facades
"%FW%\csc.exe" /nologo /optimize /target:winexe /platform:x64 /out:"%~dp0dusk-helper.exe" ^
  /r:System.Web.Extensions.dll /r:System.Drawing.dll /r:Microsoft.CSharp.dll /r:System.Core.dll ^
  /r:"%FW%\System.Runtime.WindowsRuntime.dll" /r:"%FAC%\System.Runtime.dll" ^
  /r:"%WIN%" ^
  "%~dp0helper.cs"
