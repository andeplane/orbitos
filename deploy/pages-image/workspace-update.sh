#!/bin/sh
# Runs before LightDM on a saved Pages disk. The launcher retries the same
# package after interruption. Replace whole files, never the user's overlay.
set -eu
trap 'echo ORBIT_UPDATE_FAILED >/dev/ttyS0' EXIT
cd /run/orbit-update
test -f /etc/orbitos-demo
for file in opt/orbit/tools/* opt/orbit/web/* usr/local/bin/* etc/modules-load.d/* etc/systemd/system/*; do
    test -f "$file"
    dest="/$file"
    cp -pT "$file" "$dest.orbit-new"
    mv -fT "$dest.orbit-new" "$dest"
done
mkdir -p /mnt/host
if ! test -e /home/orbit/Shared && ! test -L /home/orbit/Shared; then
    ln -sT /mnt/host /home/orbit/Shared
fi
for unit in orbit-hostfs.service workspace-ready.service; do
    ln -sfT "../$unit" "/etc/systemd/system/multi-user.target.wants/$unit"
done
sync -f /opt/orbit
systemctl daemon-reload
# Older installations may lack both services. The ready service is ordered
# after LightDM so queue it without waiting for the display manager here.
systemctl --no-block restart orbit-hostfs.service workspace-ready.service
trap - EXIT
echo ORBIT_UPDATE_OK >/dev/ttyS0
