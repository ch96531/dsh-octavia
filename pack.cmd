@echo off
rem One-click packaging for Windows: double-click, or run from a terminal.
rem   pack.cmd            bump patch version, build, verify -> publish\*.tgz
rem   pack.cmd --keep     rebuild the current version
rem   pack.cmd --minor    bump minor version
cd /d "%~dp0"
node scripts\pack.mjs %*
set EXITCODE=%ERRORLEVEL%
if not "%EXITCODE%"=="0" echo [pack] failed with exit code %EXITCODE%
echo.
pause
exit /b %EXITCODE%
