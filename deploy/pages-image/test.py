#!/usr/bin/env python3
"""Offline QEMU smoke test. The disk is read through a disposable overlay.

Inspect welcome.png, shell.png and geany.png for successful sign-in,
the paired UI, the non-sudo user, local file capture and native app launch.
"""
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time


def check_image(image, captures, isolated_dhcp=False):
    captures.mkdir(exist_ok=False)
    start = time.monotonic()
    with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
        monitor = Path(tmp) / 'control'
        cmd = ['qemu-system-x86_64', '-machine', 'q35,accel=tcg', '-cpu', 'max',
               '-vga', 'virtio', '-nic', 'none', '-m', '4096', '-smp', '4',
               '-display', 'none', '-no-reboot',
               '-qmp', f'unix:{monitor},server=on,wait=off',
               '-serial', f'file:{captures}/serial.log',
               '-drive', f'if=virtio,format=qcow2,snapshot=on,file={image}']
        if isolated_dhcp:
            # QEMU-only private DHCP adapter. No relay and no external egress.
            cmd[cmd.index('-nic')+1] = 'user,model=virtio-net-pci,restrict=on'
        proc = subprocess.Popen(cmd)
        try:
            while not monitor.exists() and proc.poll() is None and time.monotonic()-start < 30:
                time.sleep(.2)
            with socket.socket(socket.AF_UNIX) as sock:
                sock.settimeout(30)
                sock.connect(str(monitor))
                with sock.makefile('rwb', buffering=0) as m:
                    json.loads(m.readline())

                    def qmp(command, **kwargs):
                        data = json.dumps({"execute": command, "arguments": kwargs})
                        m.write((data + "\n").encode())
                        while True:
                            result = json.loads(m.readline())
                            if 'return' in result:
                                return result['return']
                            if 'error' in result:
                                raise RuntimeError(result)

                    def capture(name):
                        path = str(captures / (name + '.png'))
                        qmp('screendump', filename=path, format='png')
                        print(round(time.monotonic()-start), name, flush=True)

                    def key(code):
                        qmp('human-monitor-command', **{'command-line': f'sendkey {code} 55'})
                        time.sleep(.15)

                    def type_line(line):
                        for char in line:
                            key({' ': 'spc', '.': 'dot', '-': 'minus'}.get(char, char))
                        key('ret')
                        time.sleep(3)

                    qmp('qmp_capabilities')
                    # Wait for the white dialog area to render in Firefox. Never save
                    # loading frames that can still show a single-use pairing URL.
                    path = Path(tmp) / 'waiting.ppm'
                    time.sleep(50)
                    while time.monotonic()-start < 450:
                        qmp('screendump', filename=str(path))
                        with path.open('rb') as f:
                            assert f.readline().strip() == b'P6'
                            width, height = map(int, f.readline().split())
                            assert f.readline().strip() == b'255'
                            pixels = f.read()
                        white = sum(1 for y in range(height//3, 2*height//3, 6)
                                    for x in range(width//3, 2*width//3, 6)
                                    if min(pixels[3*(y*width+x):3*(y*width+x)+3])>238)
                        if width >= 1024 and width*height/2400 < white < width*height/325:
                            break
                        time.sleep(10)
                    else:
                        raise RuntimeError("Timed out waiting for the desktop")
                    time.sleep(15)
                    capture('welcome')
                    key('esc')
                    time.sleep(4)
                    capture('workspace')
                    key('ctrl-alt-t')
                    time.sleep(7)
                    type_line('id')
                    type_line('ip -br a')
                    if isolated_dhcp:
                        type_line('resolvectl dns')
                        capture('dhcp')
                    type_line('orbit desktop.platform')
                    type_line('orbit-shortcuts')
                    type_line('orbit-screenshot test')
                    capture('shell')
                    type_line('geany')
                    time.sleep(10)
                    capture('geany')
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


if __name__ == '__main__':
    check_image(Path(sys.argv[1]).resolve(strict=True), Path(sys.argv[2]).resolve(), '--isolated-dhcp' in sys.argv[3:])
