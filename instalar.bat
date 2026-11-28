@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Instalador - YotiCraft
echo.
echo  YotiCraft: instalador
echo  ============================================
echo.
echo  Revisando lo necesario antes de empezar...
echo.

rem ---------- 1. Windows de 64 bits ----------
set "ARCH=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "ARCH=%PROCESSOR_ARCHITEW6432%"
if /i "%ARCH%"=="AMD64" goto arch_ok
if /i "%ARCH%"=="ARM64" goto arch_arm
echo  [X] Hace falta Windows de 64 bits. Este Windows es de 32 bits [%ARCH%].
goto fail_req
:arch_arm
echo  [!] Este PC tiene procesador ARM. El programa esta hecho para PC x64:
echo      puede andar con la emulacion de Windows 11, pero no esta probado.
choice /c SN /n /m "      Seguir de todos modos? [S/N] "
if errorlevel 2 goto cancel
goto arch_done
:arch_ok
echo  [ok] Windows de 64 bits
:arch_done

rem ---------- 2. carpeta ----------
set "HERE=%~dp0"
if /i "%HERE:Program Files=%"=="%HERE%" goto dir_ok
echo  [!] La carpeta esta dentro de "Archivos de programa": Windows no deja escribir ahi
echo      sin permisos de administrador. Mejor muevela a Documentos u otro disco.
choice /c SN /n /m "      Seguir aqui de todos modos? [S/N] "
if errorlevel 2 goto cancel
:dir_ok

rem ---------- 3. PowerShell (viene con Windows; se usa para revisar y descargar) ----------
set "HAVEPS="
powershell -NoProfile -Command "exit 0" >nul 2>nul
if not errorlevel 1 set "HAVEPS=1"

rem ---------- 4. espacio libre (hace falta ~4 GB: librerias y modelos) ----------
if not defined HAVEPS goto disk_done
set "DRV=%~d0"
if not "%DRV:~1,1%"==":" goto disk_done
set "FREEGB="
for /f "usebackq delims=" %%f in (`powershell -NoProfile -Command "[int]((Get-PSDrive -Name '%DRV:~0,1%').Free/1GB)" 2^>nul`) do set "FREEGB=%%f"
if not defined FREEGB goto disk_done
set /a FREEGB=FREEGB+0 2>nul
if %FREEGB% GEQ 4 goto disk_ok
echo  [!] Quedan %FREEGB% GB libres en %DRV% y hacen falta unos 4 GB.
choice /c SN /n /m "      Seguir de todos modos? [S/N] "
if errorlevel 2 goto cancel
goto disk_done
:disk_ok
echo  [ok] Espacio libre: %FREEGB% GB en %DRV%
:disk_done

rem ---------- 5. internet ----------
if not defined HAVEPS goto net_done
powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -UseBasicParsing -Method Head -TimeoutSec 15 'https://pypi.org/simple/pip/' | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 goto net_ok
echo  [X] No hay conexion a internet (no se pudo llegar a pypi.org).
echo      La instalacion descarga las librerias: conectate y vuelve a abrir instalar.bat.
goto fail_req
:net_ok
echo  [ok] Conexion a internet
:net_done

rem ---------- 6. Python 3.10 o superior, de 64 bits ----------
set "PYTRIED="
:findpy
set "PY="
set "PYWHY="
set "PYV="
call :checkpy py -3
if not defined PY call :checkpy python
if not defined PY call :checkpy "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if defined PY goto py_ok
if defined PYTRIED goto py_after_fail
echo.
if "%PYWHY%"=="32" echo  [X] Hay Python %PYV%, pero es de 32 bits. Hace falta el de 64 bits.
if "%PYWHY%"=="old" echo  [X] Hay Python %PYV%, pero es antiguo. Hace falta 3.10 o superior.
if "%PYWHY%"=="" echo  [X] No se encontro Python.
echo      Puedo instalar Python 3.12 (el oficial, de python.org) solo para tu usuario,
echo      sin permisos de administrador.
choice /c SN /n /m "      Instalarlo ahora? [S/N] "
if errorlevel 2 goto nopy
set "PYTRIED=1"
call :installpy
goto findpy
:py_after_fail
echo  [X] No se pudo instalar Python automaticamente.
goto nopy
:py_ok
echo  [ok] Python %PYV% de 64 bits
if %PYMI% GEQ 14 echo  [!] Python %PYV% es muy nuevo: si alguna libreria falla al instalarse, instala Python 3.12.

rem ---------- 7. Visual C++ (lo necesitan PyTorch y el motor de IA) ----------
if exist "%SystemRoot%\System32\msvcp140.dll" if exist "%SystemRoot%\System32\vcruntime140_1.dll" goto vc_ok
echo.
echo  [!] Falta "Microsoft Visual C++ Redistributable" (x64). Sin eso el OCR y el borrado
echo      con IA no arrancan. Instalarlo pide permiso de administrador (Windows lo pregunta).
choice /c SN /n /m "      Instalarlo ahora? [S/N] "
if errorlevel 2 goto vc_skip
call :installvc
if exist "%SystemRoot%\System32\msvcp140.dll" if exist "%SystemRoot%\System32\vcruntime140_1.dll" goto vc_ok
echo  [!] No se pudo instalar. Descargalo de https://aka.ms/vs/17/release/vc_redist.x64.exe
:vc_skip
echo  [!] Se sigue sin Visual C++: si al usar el OCR aparece un error de DLL, instalalo.
goto vc_done
:vc_ok
echo  [ok] Visual C++
:vc_done

echo.
echo  Todo listo. Empieza la instalacion.
echo.
echo [1/3] Creando entorno de Python en .venv ...
if not exist .venv\Scripts\python.exe %PY% -m venv .venv
if errorlevel 1 goto fail
echo [2/3] Actualizando pip ...
.venv\Scripts\python.exe -m pip install --upgrade pip
echo [3/3] Instalando el traductor de manga (OCR local incluido, puede tardar) ...
.venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 goto fail
echo.
echo ==================================================
echo  Instalacion terminada.
echo   - iniciar.bat       : traductor de manga (en el navegador)
echo   - iniciar_movil.bat : lo mismo, para usarlo tambien desde el movil o la tablet
echo.
echo  Para leer idiomas distintos del japones en modo Local, el programa te avisa
echo  si falta algo en Windows y te ofrece instalarlo (Ayuda - Idiomas y OCR).
echo ==================================================
pause
exit /b 0

rem ---------- subrutinas ----------
:checkpy
rem prueba un Python: deja PY si sirve; si no, PYWHY = 32 / old
set "TMPV=%TEMP%\tm_pyinfo.txt"
if exist "%TMPV%" del "%TMPV%" >nul 2>nul
%* -c "import sys,struct;v=sys.version_info;print(str(v[0])+'.'+str(v[1]), struct.calcsize('P')*8)" > "%TMPV%" 2>nul
if not exist "%TMPV%" exit /b 1
set "V1="
set "V2="
for /f "usebackq tokens=1,2" %%a in ("%TMPV%") do (
  set "V1=%%a"
  set "V2=%%b"
)
del "%TMPV%" >nul 2>nul
if not defined V1 exit /b 1
set "MA="
set "MI="
for /f "tokens=1,2 delims=." %%a in ("%V1%") do (
  set "MA=%%a"
  set "MI=%%b"
)
if not defined MI exit /b 1
set "PYV=%V1%"
if not "%V2%"=="64" (
  set "PYWHY=32"
  exit /b 1
)
if not "%MA%"=="3" (
  set "PYWHY=old"
  exit /b 1
)
if %MI% LSS 10 (
  set "PYWHY=old"
  exit /b 1
)
set "PY=%*"
set "PYMI=%MI%"
exit /b 0

:installpy
winget --version >nul 2>nul
if errorlevel 1 goto installpy_dl
echo      Instalando Python 3.12 con winget...
winget install -e --id Python.Python.3.12 --scope user --silent --accept-package-agreements --accept-source-agreements
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" exit /b 0
echo      winget no pudo; descargando el instalador de python.org...
:installpy_dl
if not defined HAVEPS exit /b 1
set "PYSETUP=%TEMP%\python-3.12.10-amd64.exe"
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; $ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; try { Invoke-WebRequest -UseBasicParsing 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-amd64.exe' -OutFile $env:PYSETUP } catch { exit 1 }; $s = Get-AuthenticodeSignature $env:PYSETUP; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'Python Software Foundation') { Remove-Item $env:PYSETUP; exit 2 }; exit 0"
if errorlevel 2 (
  echo      [X] El instalador descargado no tiene la firma de Python: no se ejecuta.
  exit /b 1
)
if errorlevel 1 (
  echo      [X] No se pudo descargar el instalador.
  exit /b 1
)
echo      Instalando Python 3.12...
"%PYSETUP%" /passive InstallAllUsers=0 PrependPath=1 Include_launcher=1 Include_test=0
set "RC=%errorlevel%"
del "%PYSETUP%" >nul 2>nul
if not "%RC%"=="0" exit /b 1
exit /b 0

:installvc
winget --version >nul 2>nul
if errorlevel 1 goto installvc_dl
winget install -e --id Microsoft.VCRedist.2015+.x64 --silent --accept-package-agreements --accept-source-agreements
if exist "%SystemRoot%\System32\vcruntime140_1.dll" exit /b 0
:installvc_dl
if not defined HAVEPS exit /b 1
set "VCSETUP=%TEMP%\vc_redist.x64.exe"
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; $ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; try { Invoke-WebRequest -UseBasicParsing 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile $env:VCSETUP } catch { exit 1 }; $s = Get-AuthenticodeSignature $env:VCSETUP; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'Microsoft Corporation') { Remove-Item $env:VCSETUP; exit 2 }; exit 0"
if errorlevel 1 exit /b 1
"%VCSETUP%" /install /passive /norestart
del "%VCSETUP%" >nul 2>nul
exit /b 0

rem ---------- salidas con error ----------
:nopy
echo.
echo  Instala Python 3.12 de 64 bits a mano:
echo    - Desde https://www.python.org/downloads/ (marca la casilla "Add python.exe to PATH"), o
echo    - en una terminal:  winget install Python.Python.3.12
echo  Luego vuelve a abrir instalar.bat
pause
exit /b 1

:fail_req
echo.
echo  Falta algo de lo necesario (arriba dice que). Arreglalo y vuelve a abrir instalar.bat.
pause
exit /b 1

:cancel
echo.
echo  Instalacion cancelada.
pause
exit /b 1

:fail
echo.
echo Hubo un error durante la instalacion. Copia el texto de arriba y mandaselo a Claude.
pause
exit /b 1
