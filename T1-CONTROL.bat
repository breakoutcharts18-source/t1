@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
set "LAB=local-companion\market-lab"
if not defined T1_PARENT for /f "delims=" %%D in ('git rev-parse --path-format^=absolute --git-common-dir 2^>nul') do for %%P in ("%%D\..") do set "T1_PARENT=%%~fP"
if not defined T1_PARENT set "T1_PARENT=%CD%"
set "PY=python"
if exist "%T1_PARENT%\%LAB%\.venv\Scripts\python.exe" set "PY=%T1_PARENT%\%LAB%\.venv\Scripts\python.exe"
if exist "%LAB%\.venv\Scripts\python.exe" set "PY=%LAB%\.venv\Scripts\python.exe"
if not "%~1"=="" goto once
:menu
echo.
echo  T1 Phase 01   ^|   Private research   ^|   No orders or alerts
echo  1  Start local Market Lab (cached, read only)
echo  2  Inspect historical datasets
echo  3  Validate historical data
echo  4  Audit existing backtests
echo  5  Test strategy parity
echo  6  Run baseline backtests
echo  7  Resume interrupted research
echo  8  Export compact evidence
echo  9  Stop owned service
echo  E  First run - inspect, validate, audit, test and export
echo  L  Market hours - 10 polls, 60 seconds apart
echo  R  Review - get four missing public reference CSVs at most, then run E
echo  Q  Quit
choice /c 123456789ELRQ /n /m " Select: "
if errorlevel 13 exit /b
set "action=%errorlevel%"
if "%action%"=="10" set "action=evidence"
if "%action%"=="11" set "action=live"
if "%action%"=="12" set "action=review"
"%PY%" -u research\phase01\control.py "%action%"
if errorlevel 1 echo  Incomplete. Review the error above.
goto menu
:once
"%PY%" -u research\phase01\control.py %*
exit /b %errorlevel%
