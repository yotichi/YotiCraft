@echo off
cd /d "%~dp0"
set "PYEXE=.venv\Scripts\python.exe"
title YotiCraft (movil)
if not exist "%PYEXE%" (
  echo Primero ejecuta instalar.bat
  pause
  exit /b 1
)
"%PYEXE%" -c "import importlib.util as u, sys; sys.exit(0 if all(u.find_spec(m) for m in ('fastapi', 'cv2', 'onnxruntime', 'onnx', 'manga_ocr', 'PySide6')) else 1)" >nul 2>nul
if errorlevel 1 (
  echo Instalando lo que falta...
  "%PYEXE%" -m pip install -r requirements.txt
  if errorlevel 1 (
    echo.
    echo No se pudo instalar. Copia el texto de arriba y mandaselo a Claude.
    pause
    exit /b 1
  )
)
rem "Reiniciar la app" (menu Complementos): el programa termina con el codigo 3 y se vuelve a abrir aqui
set "CRAFT_RELAUNCH=1"
:inicio
"%PYEXE%" app\server.py --lan
if "%errorlevel%"=="3" goto inicio
if errorlevel 1 pause
