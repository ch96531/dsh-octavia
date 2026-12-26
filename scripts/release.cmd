@echo off
rem One-click release packaging for Windows: double-click scripts\release.cmd, or run it from a terminal.
rem Runs from the package root, so publish\*.tgz lands next to package.json.
rem   scripts\release.cmd            bump patch version, build, verify -> publish\*.tgz
rem   scripts\release.cmd --keep     rebuild the current version
rem   scripts\release.cmd --minor    bump minor version
rem   scripts\release.cmd --dry-run  check only, change nothing
cd /d "%~dp0.."
node "%~dp0pack.mjs" %*
set EXITCODE=%ERRORLEVEL%
if not "%EXITCODE%"=="0" echo [release] failed with exit code %EXITCODE%
echo.
pause
exit /b %EXITCODE%
