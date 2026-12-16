#!/bin/bash
set -euo pipefail
base=/staging
src=$base/src
guest=/guest
name=${ORBIT_DISK_NAME:-demo}
[[ "$name" =~ ^[a-zA-Z][a-zA-Z0-9-]*$ ]]
out=$base/$name
test ! -e "$out" && test ! -e "$name.raw" || exit 1
mkdir -p "$out"
cd "$base"
test -f guest.tar
tar -C "$guest" -xf guest.tar
cd "$guest"
rm -f usr/sbin/policy-rc.d
install -d -m0755 usr/local/{bin,sbin,share/applications} opt/orbit etc/lightdm/lightdm.conf.d etc/xdg/autostart etc/systemd/network
touch etc/cloud/cloud-init.disabled
printf '%s\n' orbit >etc/hostname
printf '127.0.0.1 localhost\n127.0.1.1 orbit\n::1 localhost ip6-localhost ip6-loopback\n' >etc/hosts
touch etc/orbitos-demo
printf '[Seat:*]\nuser-session=xfce\nautologin-user=orbit\nautologin-user-timeout=0\nautologin-session=xfce\ngreeter-session=lightdm-gtk-greeter\ngreeter-hide-users=true\nallow-guest=false\n' >etc/lightdm/lightdm.conf.d/90-orbit.conf
printf 'APT::Periodic::Enable "0";\n' >etc/apt/apt.conf.d/99offline-demo
etc=etc/systemd/system
for unit in ssh.service ssh.socket sshd.service getty@tty1.service serial-getty@ttyS0.service systemd-networkd-wait-online.service \
    qemu-guest-agent.service systemd-timesyncd.service \
    networking.service NetworkManager.service NetworkManager-wait-online.service \
    apt-daily.timer apt-daily-upgrade.timer apt-daily.service apt-daily-upgrade.service unattended-upgrades.service; do
    ln -sf /dev/null "$etc/$unit"
done
# The default loader supplies no adapter. A user-supplied relay can add one.
install -d -m0755 etc/systemd/resolved.conf.d "$etc/multi-user.target.wants"
for unit in systemd-networkd.service systemd-resolved.service; do
    test -f "usr/lib/systemd/system/$unit"
    ln -sf "/usr/lib/systemd/system/$unit" "$etc/multi-user.target.wants/$unit"
done
cat >etc/systemd/network/10-orbit.network <<'NETWORK'
[Match]
Name=en* eth*
Type=ether

[Link]
RequiredForOnline=no

[Network]
DHCP=ipv4
LinkLocalAddressing=no
IPv6AcceptRA=no
LLMNR=no
MulticastDNS=no

[DHCPv4]
UseDNS=yes
UseNTP=no
UseHostname=no
SendHostname=no
NETWORK
printf '[Resolve]\nFallbackDNS=\nLLMNR=no\nMulticastDNS=no\n' >etc/systemd/resolved.conf.d/90-orbit.conf
ln -sf /run/systemd/resolve/stub-resolv.conf etc/resolv.conf
ln -sf /usr/lib/systemd/system/graphical.target "$etc/default.target"
ln -sf /usr/lib/systemd/system/lightdm.service "$etc/display-manager.service"
test -e usr/lib/systemd/system/lightdm.service
chroot "$guest" /usr/sbin/useradd -m -s /bin/bash orbit
chroot "$guest" /usr/bin/passwd -l root
chroot "$guest" /usr/bin/passwd -l orbit
chroot "$guest" /usr/bin/passwd -S orbit
chroot "$guest" /usr/bin/id orbit
test "$(chroot "$guest" /usr/bin/id -Gn orbit)" = orbit
test "$(stat -c %u home/orbit)" = "$(chroot "$guest" /usr/bin/id -u orbit)"
mkdir -p etc/skel/.config/xfce4 home/orbit/.config/xfce4
printf 'WebBrowser=firefox\nTerminalEmulator=xfce4-terminal\n' > home/orbit/.config/xfce4/helpers.rc
chown -R --reference=home/orbit home/orbit/.config
install -d -m0755 usr/lib/firefox-esr/distribution
printf '{"policies":{"OverrideFirstRunPage":"","OverridePostUpdatePage":"","DisableTelemetry":true,"DisableAppUpdate":true,"DisableSystemAddonUpdate":true,"DontCheckDefaultBrowser":true}}\n' >usr/lib/firefox-esr/distribution/policies.json
cp -r "$src"/assets/{tools,web} opt/orbit/
chown -R 0:0 opt/orbit
find opt/orbit -type f -exec chmod 0644 {} +
find opt/orbit -type d -exec chmod 0755 {} +
install -m0755 "$src"/assets/bin/* usr/local/bin/
install -m0644 "$src/assets/orbit-assist.desktop" usr/local/share/applications/orbit-assist.desktop
grep -q 'orbit-shortcuts --login' usr/local/bin/orbit-desktop
for dir in usr/local/share/applications etc/xdg/autostart; do install -m0644 "$src/assets/orbit.desktop" "$dir/orbit.desktop"; done
(cd "$src/assets" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) > "$out/orbit.sha256"
sed "s/amd64[.]qcow2$/amd64-20261209-2687.qcow2/" /staging/deb.sha512 > "$out/debian.sha512"
chroot "$guest" dpkg-query -W -f='${db:Status-Abbrev}\t${Package}\t${Architecture}\t${Version}\t${source:Package}\t${source:Version}\t${Built-Using}\t${Static-Built-Using}\n' | sed -n 's/^ii *\t//p' > "$out/packages.tsv"
wc -l "$out/packages.tsv"
grep -E '^(firefox-esr|geany|nodejs|linux-image|npm|xfce4-session)' "$out/packages.tsv" | head -15
test "$(wc -l <"$out/packages.tsv")" -gt 500
(cd /guest; tar -cf - usr/share/doc/*/copyright usr/share/common-licenses) | pigz -p 4 -n >"$out/licenses.tar.gz"
# Never include build-time DNS addresses, machine IDs, SSH host keys, logs or package caches.
mkdir -p /staging/indices
cp var/lib/apt/lists/*_Sources /staging/indices
rm -rf var/log/* var/lib/apt/lists/* var/cache/apt/* var/lib/cloud/* root/.npm root/.cache root/.bash_history var/cache/debconf/*-old
rm -f run/adduser etc/ssh/ssh_host_* var/lib/dbus/machine-id var/lib/systemd/random-seed etc/machine-id etc/shadow- etc/gshadow- dev/null
: >etc/machine-id
install -d -m0755 var/lib/dbus
ln -sf /etc/machine-id var/lib/dbus/machine-id
test ! -e root/.ssh/authorized_keys
test ! -e home/orbit/.ssh/authorized_keys
awk -F: '$2 !~ /^(!|\*)/ {print "Unexpected login credential for " $1; bad=1} END{exit bad}' etc/shadow
test ! -e opt/orbit/web/linux/vendor
test -z "$(find tmp run var/tmp -type f -print | head)"
du -sh .
cd "$base"
# Keep Debian's original GPT disk GUID, firmware partitions, BIOS boot code and root PARTUUID.
disk="$name.raw"
truncate -s 0 "$disk"
truncate -s 40G "$disk"
dd if=debian.raw of="$disk" bs=1M count=128 conv=sparse,notrunc status=none
sgdisk -e -d 1 -n 1:262144:83884031 -t 1:8304 -u 1:c9963848-8044-4f0a-88e5-d04c17cc56db "$disk"
sgdisk -v "$disk"
test "$(sfdisk --part-uuid "$disk" 1 | tr 'A-F' 'a-f')" = c9963848-8044-4f0a-88e5-d04c17cc56db
dd if=debian.raw of="$disk" bs=1 count=440 conv=notrunc status=none
sectors=$(sfdisk -J "$disk" | python3 -c 'import json,sys;print(next(p["size"] for p in json.load(sys.stdin)["partitiontable"]["partitions"] if p["start"]==262144))')
test "$sectors" = 83621888
sfdisk -d "$disk"
mke2fs -q -t ext4 -U c39db4e3-3517-446f-b292-f7237a0d9a3b -b 4096 -m 1 -L debian-root -d "$guest" -F \
    -E offset=134217728,nodiscard,lazy_itable_init=1,lazy_journal_init=1 "$disk" $((sectors/8))
qemu-img convert -O qcow2 -o compat=1.1 -S 4k "$disk" $name.qcow2
qemu-img check $name.qcow2
qemu-img info $name.qcow2
sha256sum $name.qcow2 >"$out/desktop.sha256"
echo "Compressing release disk"
pigz -n -p 8 -7 -c $name.qcow2 >$name.qcow2.gz
stat -c %s $name.qcow2.gz
sha256sum $name.qcow2.gz >"$out/desktop-gzip.sha256"
split --numeric-suffixes=0 -a 3 -b 32MiB $name.qcow2.gz "$out/disk-"
(cd "$out" && sha256sum disk-* >chunks.sha256)
du -sh "$out"; cat "$out/desktop.sha256" "$out/desktop-gzip.sha256"
du -sh /staging
