# Partes comunes de instalar.sh, iniciar.sh e iniciar_movil.sh (Linux). No se ejecuta solo.

# El entorno de Python de Linux va fuera de la carpeta del programa: así no choca con el .venv de Windows
# (arranque dual con la misma carpeta) y funciona aunque la carpeta esté en un disco NTFS.
APPDATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/traductor-craft-solo"
VENV="$APPDATA_DIR/venv"
PYV="$VENV/bin/python"
TORCH_CPU_INDEX="https://download.pytorch.org/whl/cpu"
MODS="fastapi cv2 onnxruntime onnx manga_ocr PySide6 rapidocr"

pausa() {  # deja leer el mensaje antes de que se cierre la ventana (si se abrió desde el menú)
  if [ -t 0 ]; then read -r -p "  Presiona Enter para cerrar..." _; fi
}

# ¿Se puede escribir en la carpeta del programa? (proyectos, configuración, modelos)
revisar_escritura() {
  mkdir -p "$HERE/data" 2>/dev/null
  local f="$HERE/data/.prueba_escritura"
  if : > "$f" 2>/dev/null; then
    rm -f "$f"
    return 0
  fi
  local fs
  fs="$(stat -f -c %T "$HERE" 2>/dev/null)"
  echo
  echo "  [X] No se puede escribir en la carpeta del programa:"
  echo "      $HERE"
  case "$fs" in
    fuseblk|ntfs|ntfs3)
      echo "      Está en un disco de Windows (NTFS) y Linux lo abrió en modo de solo lectura."
      echo "      Casi siempre pasa porque Windows quedó en suspensión (\"inicio rápido\" o hibernación)"
      echo "      en vez de apagarse del todo. Para arreglarlo:"
      echo "        1. Arranca Windows y apágalo manteniendo Mayús (Shift) apretada al hacer clic en"
      echo "           \"Apagar\". Para que no vuelva a pasar: Panel de control > Opciones de energía >"
      echo "           \"Elegir el comportamiento de los botones de inicio/apagado\" > desmarca"
      echo "           \"Activar inicio rápido\"."
      echo "        2. Vuelve a Linux y abre esto de nuevo."
      ;;
    *)
      echo "      Tu usuario no tiene permiso de escritura ahí. Copia la carpeta a tu carpeta personal"
      echo "      (por ejemplo a ~/Documentos) y ábrela desde allí."
      ;;
  esac
  return 1
}

faltan_modulos() {  # 0 si falta alguno
  ! "$PYV" -c "import importlib.util as u, sys; sys.exit(0 if all(u.find_spec(m) for m in '$MODS'.split()) else 1)" 2>/dev/null
}

instalar_torch() {
  # PyTorch (lo usa manga-ocr) en su versión para procesador: ~200 MB en vez de ~3 GB de la de NVIDIA
  "$PYV" -c "import torch" 2>/dev/null || "$PYV" -m pip install torch --index-url "$TORCH_CPU_INDEX"
}

instalar_dependencias() {
  instalar_torch && "$PYV" -m pip install -r "$HERE/requirements.txt"
}
