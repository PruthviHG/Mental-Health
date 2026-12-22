@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title Mindsence Mobile

set "MINDSENCE_NO_BROWSER=1"
set "MINDSENCE_HOST=0.0.0.0"

rem Instant-launch fast path: start Mindsence Mobile right away when environment is ready.
set "VENVPY=venv\Scripts\python.exe"
if /i "%~1"=="--repair" goto setup
if not exist "%VENVPY%" goto setup
"%VENVPY%" tools\mobile_launch.py
if "!errorlevel!"=="42" goto setup
goto finished

:setup
rem ---- 1. find the best Python: newest supported first (3.13 .. 3.9) ----
set "PY="
set "PYVER="
where py >nul 2>nul
if not errorlevel 1 (
    for %%V in (3.13 3.12 3.11 3.10 3.9) do (
        if not defined PY (
            py -%%V -c "import sys" >nul 2>nul && ( set "PY=py -%%V" & set "PYVER=%%V" )
        )
    )
)
if not defined PY (
    where python >nul 2>nul && (
        python -c "import sys; sys.exit(0 if (3,9)<=sys.version_info[:2]<=(3,13) else 1)" >nul 2>nul && ( set "PY=python" & set "PYVER=default" )
    )
)
if not defined PY (
    echo.
    echo  Mindsence needs Python 3.9 to 3.13, and none was found on this computer.
    echo  Install Python 3.12 from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
    pause
    exit /b 1
)
echo Using Python %PYVER%

rem ---- 2. private environment (rebuilt only if missing or damaged) ----
set "VENVPY=venv\Scripts\python.exe"
if exist "%VENVPY%" (
    "%VENVPY%" -c "import sys; sys.exit(0 if (3,9)<=sys.version_info[:2]<=(3,13) else 1)" >nul 2>nul
    if errorlevel 1 ( echo Existing environment uses an unsupported Python, rebuilding... & rmdir /s /q venv )
)
if not exist "%VENVPY%" (
    echo Preparing Mindsence ^(first time only^)...
    %PY% -m venv venv || ( echo Could not create the environment. & pause & exit /b 1 )
    if exist "venv\.installed" del /q "venv\.installed" >nul 2>nul
)

rem ---- 3. packages ----
set "REQSTAMP="
for /f "skip=1 tokens=* delims=" %%H in ('certutil -hashfile requirements.txt MD5 2^>nul') do ( if not defined REQSTAMP set "REQSTAMP=%%H" )
set "OLDSTAMP="
if exist "venv\.installed" set /p OLDSTAMP=<"venv\.installed"
if /i not "!REQSTAMP!"=="!OLDSTAMP!" (
    echo Installing required packages...
    "%VENVPY%" -m pip install --disable-pip-version-check --prefer-binary -q -r requirements.txt || ( echo Package install failed. Check your internet connection. & pause & exit /b 1 )
    >"venv\.installed" echo !REQSTAMP!
) else (
    "%VENVPY%" -c "import flask, flask_cors, flask_sock, reportlab, sherpa_onnx, onnxruntime, vaderSentiment" >nul 2>nul || (
        echo Repairing packages...
        "%VENVPY%" -m pip install --disable-pip-version-check --prefer-binary -q -r requirements.txt || ( echo Package install failed. Check your internet connection. & pause & exit /b 1 )
    )
)

rem ---- 4. Start Mindsence Mobile (headless on PC + universal HTTPS link for any device) ----
"%VENVPY%" tools\mobile_launch.py --prepared

:finished
set "RESULT=!errorlevel!"
if not "!RESULT!"=="0" (
    echo Mindsence Mobile stopped with code !RESULT!. Check the message above.
    pause
)
exit /b !RESULT!
