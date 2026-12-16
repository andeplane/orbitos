FROM debian:trixie-slim
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    xfce4-session xfce4-panel xfce4-settings xfdesktop4 xfwm4 dbus-x11 xfce4-terminal thunar \
    firefox-esr geany fonts-dejavu-core adwaita-icon-theme xdg-utils xauth x11-utils \
    tigervnc-standalone-server tigervnc-tools novnc websockify python3 \
    nodejs npm curl ca-certificates git procps >/dev/null \
    && rm -rf /var/lib/apt/lists/* && useradd -m -u 1000 -s /bin/bash orbit
COPY package.json /opt/orbit/
COPY web/ /opt/orbit/web/
COPY tools/ /opt/orbit/tools/
COPY --chmod=0755 deploy/apps/orbit deploy/apps/orbit-install deploy/apps/orbit-assist deploy/apps/orbit-screenshot deploy/apps/orbit-shortcuts deploy/desktop/start deploy/desktop/orbit-password deploy/desktop/orbit-desktop /usr/local/bin/
COPY --chmod=0755 deploy/desktop/xdg-open /usr/local/bin/
COPY deploy/full/orbit.desktop deploy/apps/orbit-assist.desktop /usr/share/applications/
ENV HOME=/home/orbit USER=orbit DISPLAY=:1 XDG_RUNTIME_DIR=/tmp/orbit-runtime \
    BROWSER=/usr/bin/firefox-esr PATH="/home/orbit/.local/bin:$PATH" \
    NPM_CONFIG_PREFIX=/home/orbit/.local
USER orbit
WORKDIR /home/orbit
EXPOSE 6080
HEALTHCHECK --start-period=30s --interval=15s CMD orbit desktop.platform && curl -fsS -o /dev/null http://127.0.0.1:6080/vnc.html
CMD ["dbus-run-session", "--", "/usr/local/bin/start"]
