#!/bin/bash
set -euo pipefail
work=/staging
r=/guest
cd "$work"
test ! -e "$r/etc"
test -e debian-root.img
echo "Extracting the pinned Debian image into a private tmpfs"
debugfs -R "rdump / $r" debian-root.img >extract.log 2>&1
head -15 extract.log
du -sh "$r"; ls -la "$r/dev"; cat "$r/etc/shadow" | cut -d: -f1
test -x "$r/bin/bash"
mkdir -p "$r"/{dev,sys,proc,run,tmp}
rm -f "$r/etc/resolv.conf"
cp /etc/resolv.conf "$r/etc/resolv.conf"
[ -c "$r/dev/null" ] || install -m666 /dev/null "$r/dev/null"
printf '#!/bin/sh\nexit 101\n' > "$r/usr/sbin/policy-rc.d"
chmod 755 "$r/usr/sbin/policy-rc.d"
cat >"$r/etc/apt/sources.list.d/debian.sources" <<'SOURCES'
Types: deb deb-src
URIs: https://deb.debian.org/debian
Suites: trixie trixie-updates
Components: main
Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg

Types: deb deb-src
URIs: https://deb.debian.org/debian-security
Suites: trixie-security
Components: main
Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg
SOURCES
export DEBIAN_FRONTEND=noninteractive LC_ALL=C.UTF-8
chroot "$r" /usr/bin/apt-get -o Acquire::Retries=3 update --error-on=any
chroot "$r" /usr/bin/apt-get -o Acquire::Retries=3 -o Dpkg::Use-Pty=0 install --no-install-recommends -y \
    xserver-xorg xauth x11-xserver-utils xfce4 xfce4-terminal dbus-x11 libpam-systemd libgl1-mesa-dri \
    firefox-esr geany fonts-dejavu-core adwaita-icon-theme xdg-utils xdg-user-dirs \
    nodejs npm python3 curl ca-certificates git gpg sudo lightdm lightdm-gtk-greeter \
    >install.log 2>&1 || { tail -60 install.log; exit 1; }
tail -10 install.log
chroot "$r" /usr/bin/apt-get clean
du -sh "$r"
chroot "$r" /usr/bin/dpkg --audit
chroot "$r" /usr/bin/node -v
chroot "$r" /usr/bin/npm -v
tar -C "$r" -cf /staging/guest.tar .
ls -lh guest.tar
df -h /staging
