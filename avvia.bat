@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    python run.py %*
    goto :done
)

where py >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    py -3 run.py %*
    goto :done
)

echo.
echo [ERRORE] Python non trovato nel PATH di sistema.
echo Installa Python 3.11+ da https://www.python.org/downloads/
echo e seleziona "Add python.exe to PATH" durante l'installazione.
echo.

:done
pause
endlocal
