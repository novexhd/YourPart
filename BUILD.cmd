@echo off
setlocal
cd /d "%~dp0"
title YourPart bauen

set "BUN="
where bun >nul 2>nul && set "BUN=bun"
if not defined BUN if exist "%LOCALAPPDATA%\Programs\@codebufffreebuff-desktop\resources\bun\bun.exe" set "BUN=%LOCALAPPDATA%\Programs\@codebufffreebuff-desktop\resources\bun\bun.exe"
if not defined BUN if exist "%USERPROFILE%\.bun\bin\bun.exe" set "BUN=%USERPROFILE%\.bun\bin\bun.exe"
if not defined BUN if exist "%USERPROFILE%\.bun\bin\bun" set "BUN=%USERPROFILE%\.bun\bin\bun"
if not defined BUN if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\bun.exe" set "BUN=%LOCALAPPDATA%\Microsoft\WinGet\Links\bun.exe"

if not defined BUN (
  echo.
  echo Bun wurde nicht gefunden.
  echo Bitte Bun einmalig installieren: https://bun.sh
  echo.
  pause
  exit /b 1
)

echo Bun: %BUN%
echo.

echo [1/4] Abhaengigkeiten installieren
"%BUN%" install || goto :fail

echo.
echo [2/4] Engines sammeln (Audiveris + MuseScore aus Program Files)
"%BUN%" run scripts/prepare-engines.mjs || goto :fail

echo.
echo [3/4] KI-Engine vorbereiten (Python + homr + Modelle, ca. 1 GB)
"%BUN%" run scripts/prepare-homr.mjs || goto :fail

echo.
echo [4/4] Portablen Ordner bauen
"%BUN%" run scripts/build-portable.mjs || goto :fail

if not exist "YourPart\YourPart.exe" (
  echo.
  echo FEHLER: YourPart\YourPart.exe wurde nicht erzeugt.
  goto :fail
)

echo.
echo Fertig. Starte YourPart\YourPart.exe
pause
exit /b 0

:fail
echo.
echo Schritt fehlgeschlagen. Siehe Meldung oben.
pause
exit /b 1
