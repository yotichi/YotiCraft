#!/usr/bin/env bash
# Instalador de YotiCraft para Linux. Abrir con:  bash instalar.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" || exit 1
cd "$HERE" || exit 1
. "$HERE/app/linux_comun.sh"
printf '\033]0;Instalador - YotiCraft\007'

preguntar() {  # preguntar "texto" -> 0 si responde S
  local r
  read -r -p "      $1 [S/N] " r || return 1
  case "$r" in [SsYy]*) return 0 ;; *) return 1 ;; esac
}
cancelar() { echo; echo "  Instalación cancelada."; pausa; exit 1; }
falta() { echo; echo "  Falta lo de arriba: resuélvelo y vuelve a abrir el instalador."; pausa; exit 1; }

echo
echo "  YotiCraft: instalador para Linux"
echo "  ======================================================"
echo
echo "  Revisando lo necesario antes de empezar..."
echo

# ---------- 1. no como administrador ----------
if [ "$(id -u)" = 0 ]; then
  echo "  [X] No lo ejecutes con sudo ni como root: se instala para tu usuario."
  echo "      Ábrelo así:  bash instalar.sh"
  falta
fi

# ---------- 2. procesador ----------
case "$(uname -m)" in
  x86_64|amd64) echo "  [ok] Procesador de 64 bits (x86_64)" ;;
  aarch64|arm64)
    echo "  [!] Procesador ARM: debería funcionar, pero el programa está probado en PC x86_64."
    preguntar "¿Seguir de todos modos?" || cancelar ;;
  *) echo "  [X] Procesador $(uname -m): no hay librerías de IA para este tipo de procesador."; falta ;;
esac

# ---------- 3. carpeta del programa ----------
revisar_escritura || falta
echo "  [ok] Se puede escribir en la carpeta del programa"

# ---------- 4. espacio libre (~3 GB para las librerías, en tu carpeta personal) ----------
mkdir -p "$APPDATA_DIR" 2>/dev/null
free_gb=$(df -Pk "$APPDATA_DIR" 2>/dev/null | awk 'NR==2 {print int($4/1048576)}')
if [ -n "$free_gb" ]; then
  if [ "$free_gb" -ge 3 ]; then
    echo "  [ok] Espacio libre: $free_gb GB"
  else
    echo "  [!] Quedan $free_gb GB libres en tu carpeta personal y hacen falta unos 3 GB."
    preguntar "¿Seguir de todos modos?" || cancelar
  fi
fi

# ---------- 5. internet ----------
net=""
if command -v curl >/dev/null 2>&1; then
  curl -sS -m 20 -o /dev/null -I https://pypi.org/simple/pip/ 2>/dev/null && net=ok || net=no
elif command -v wget >/dev/null 2>&1; then
  wget -q -T 20 --spider https://pypi.org/simple/pip/ 2>/dev/null && net=ok || net=no
fi
if [ "$net" = no ]; then
  echo "  [X] No hay conexión a internet (no se pudo llegar a pypi.org)."
  echo "      La instalación descarga las librerías: conéctate y vuelve a abrir el instalador."
  falta
fi
[ "$net" = ok ] && echo "  [ok] Conexion a internet"

# ---------- 6. Python 3.10 o superior, con venv ----------
buscar_python() {
  PY=""; PYWHY=""; PYVER=""
  local c out
  for c in python3.12 python3.13 python3.11 python3.10 python3.14 python3; do
    command -v "$c" >/dev/null 2>&1 || continue
    out=$("$c" -c 'import sys, struct
v = "%d.%d" % sys.version_info[:2]
if sys.version_info < (3, 10): print("old", v); raise SystemExit
if struct.calcsize("P") != 8: print("32", v); raise SystemExit
try:
    import venv, ensurepip
except ImportError:
    print("novenv", v); raise SystemExit
print("ok", v)' 2>/dev/null) || continue
    set -- $out
    if [ "$1" = ok ]; then PY="$c"; PYVER="$2"; return 0; fi
    [ -z "$PYWHY" ] && { PYWHY="$1"; PYVER="$2"; }
  done
  return 1
}

comando_python() {  # comando del gestor de paquetes para instalar Python con venv
  if command -v apt-get >/dev/null 2>&1; then
    local extra=""
    [ -n "$PYVER" ] && extra=" python$PYVER-venv"
    echo "sudo apt-get update && sudo apt-get install -y python3 python3-venv python3-pip$extra"
  elif command -v dnf >/dev/null 2>&1; then echo "sudo dnf install -y python3 python3-pip"
  elif command -v pacman >/dev/null 2>&1; then echo "sudo pacman -S --needed --noconfirm python python-pip"
  elif command -v zypper >/dev/null 2>&1; then echo "sudo zypper install -y python3 python3-pip"
  fi
}

if ! buscar_python; then
  echo
  case "$PYWHY" in
    old)    echo "  [X] Hay Python $PYVER, pero es antiguo. Hace falta 3.10 o superior." ;;
    32)     echo "  [X] Hay Python $PYVER, pero es de 32 bits. Hace falta el de 64 bits." ;;
    novenv) echo "  [X] Hay Python $PYVER, pero le falta el módulo venv (para crear el entorno del programa)." ;;
    *)      echo "  [X] No se encontró Python 3." ;;
  esac
  cmd="$(comando_python)"
  if [ "$PYWHY" = old ]; then
    echo "      Tu distribución trae un Python antiguo: actualízala, o instala Python 3.12 aparte"
    echo "      (por ejemplo con el gestor de paquetes de tu distro o con pyenv)."
    falta
  elif [ -n "$cmd" ]; then
    echo "      Se instala con el gestor de paquetes de tu distribución (pide tu contraseña):"
    echo "        $cmd"
    preguntar "¿Instalarlo ahora?" || falta
    bash -c "$cmd" || { echo "  [X] No se pudo instalar Python."; falta; }
    buscar_python || { echo "  [X] Sigue sin encontrarse un Python que sirva."; falta; }
  else
    echo "      Instala Python 3 (3.10 o superior, con venv) con el gestor de paquetes de tu distribución"
    echo "      y vuelve a abrir el instalador."
    falta
  fi
fi
echo "  [ok] Python $PYVER ($PY)"
case "$PYVER" in 3.14|3.15|3.16) echo "  [!] Python $PYVER es muy nuevo: si alguna librería falla al instalarse, instala Python 3.12." ;; esac

echo
echo "  Todo listo. Empieza la instalación."
echo
echo "[1/4] Creando el entorno de Python en $VENV ..."
echo "      (fuera de la carpeta del programa: así no choca con el de Windows)"
if [ -d "$VENV" ] && ! "$PYV" -c "import sys" 2>/dev/null; then
  echo "      El entorno anterior está roto (cambió la versión de Python?): se crea de nuevo."
  rm -rf "$VENV"
fi
if [ ! -x "$PYV" ]; then
  "$PY" -m venv "$VENV" || { echo; echo "  [X] No se pudo crear el entorno de Python."; falta; }
fi
echo "[2/4] Actualizando pip ..."
"$PYV" -m pip install --upgrade pip || { echo; echo "  [X] No se pudo actualizar pip. Copia el texto de arriba y mándaselo a Claude."; pausa; exit 1; }
echo "[3/4] Instalando PyTorch para procesador (lo usa el OCR de japonés) ..."
instalar_torch || { echo; echo "  [X] No se pudo instalar PyTorch. Copia el texto de arriba y mándaselo a Claude."; pausa; exit 1; }
echo "[4/4] Instalando el traductor de manga (OCR local incluido, puede tardar) ..."
"$PYV" -m pip install -r "$HERE/requirements.txt" || { echo; echo "  [X] No se pudo instalar. Copia el texto de arriba y mándaselo a Claude."; pausa; exit 1; }

# ---------- revisar que todo cargue ----------
echo
if faltan_modulos; then
  echo "  [X] La instalación terminó, pero falta algo. Copia el texto de arriba y mándaselo a Claude."
  pausa; exit 1
fi
if ! QT_QPA_PLATFORM=offscreen "$PYV" -c "from PySide6.QtGui import QImage; from PySide6.QtSvg import QSvgRenderer" 2>/dev/null; then
  echo "  [!] Qt no arranca: se puede usar todo, menos importar pinceles con puntas SVG."
  echo "      Suele faltar una librería del sistema; en Ubuntu/Debian:"
  echo "        sudo apt-get install -y libgl1 libegl1 libxkbcommon0 libfontconfig1"
  echo
fi

# ---------- acceso en el menú de aplicaciones ----------
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
echo "  Puedo agregar el traductor al menú de aplicaciones (para abrirlo sin la terminal)."
if preguntar "¿Agregarlo?"; then
  mkdir -p "$APPS"
  for v in normal movil; do
    if [ "$v" = normal ]; then n="YotiCraft"; s="iniciar.sh"; f="traductor-craft-solo"
    else n="YotiCraft (móvil)"; s="iniciar_movil.sh"; f="traductor-craft-solo-movil"; fi
    cat > "$APPS/$f.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=$n
Comment=Traductor y editor de manga
Path=$HERE
Exec=bash $s
Terminal=true
Icon=accessories-dictionary
Categories=Graphics;Office;
EOF
  done
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" >/dev/null 2>&1
  echo "  [ok] Agregado: busca \"YotiCraft\" en el menú."
fi

echo
echo "=================================================="
echo " Instalación terminada."
echo "  - bash iniciar.sh       : traductor de manga (en el navegador)"
echo "  - bash iniciar_movil.sh : lo mismo, para usarlo también desde el móvil o la tablet"
echo
echo " Para leer idiomas distintos del japonés en modo Local, el programa te avisa"
echo " si falta el modelo de ese idioma y lo descarga (Ayuda - Idiomas y OCR)."
echo "=================================================="
pausa
exit 0
