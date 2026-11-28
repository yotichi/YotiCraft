#!/usr/bin/env bash
# YotiCraft (Linux). Abrir con:  bash iniciar.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" || exit 1
cd "$HERE" || exit 1
. "$HERE/app/linux_comun.sh"
printf '\033]0;YotiCraft\007'

if [ ! -x "$PYV" ]; then
  echo "  Primero ejecuta el instalador:  bash instalar.sh"
  pausa; exit 1
fi
revisar_escritura || { pausa; exit 1; }
if faltan_modulos; then
  echo "  Instalando lo que falta..."
  if ! instalar_dependencias; then
    echo
    echo "  No se pudo instalar. Copia el texto de arriba y mandaselo a Claude."
    pausa; exit 1
  fi
fi
# «Reiniciar la app» (menú Complementos): el programa termina con el código 3 y se vuelve a abrir aquí
export CRAFT_RELAUNCH=1
while :; do
  "$PYV" app/server.py "$@"
  rc=$?
  [ "$rc" -eq 3 ] || break
  echo "  Reiniciando..."
done
if [ "$rc" -ne 0 ] && [ "$rc" -ne 130 ]; then pausa; fi  # 130: se cerró con Ctrl+C
exit "$rc"
