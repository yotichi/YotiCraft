#!/usr/bin/env bash
# YotiCraft (Linux), también para el móvil o la tablet. Abrir con:  bash iniciar_movil.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" || exit 1
cd "$HERE" || exit 1
. "$HERE/app/linux_comun.sh"
printf '\033]0;YotiCraft (movil)\007'

# el programa usa el primer puerto libre desde el 7870
if grep -qs '^ENABLED=yes' /etc/ufw/ufw.conf; then
  echo "  [!] El cortafuegos (ufw) está activo. Si el móvil no conecta, ábrelo una vez con:"
  echo "        sudo ufw allow 7870:7919/tcp"
  echo
elif command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet firewalld 2>/dev/null; then
  echo "  [!] El cortafuegos (firewalld) está activo. Si el móvil no conecta, ábrelo una vez con:"
  echo "        sudo firewall-cmd --permanent --add-port=7870-7919/tcp && sudo firewall-cmd --reload"
  echo
fi
exec bash "$HERE/iniciar.sh" --lan "$@"
