#!/usr/bin/env python3
"""Offline QEMU smoke test. The disk is read through a disposable overlay.

Inspect console.png, welcome.png, shell.png and geany.png for successful sign-in,
the paired UI, the non-sudo user, local file capture and native app launch.
"""
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time


def check_image(image, captures):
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
                    for sec, name in [(50, 'console'), (95, 'session'), (115, 'desktop'), (140, 'welcome')]:
                        time.sleep(max(0, start + sec - time.monotonic()))
                        capture(name)
                    key('esc')
                    time.sleep(4)
                    capture('workspace')
                    key('ctrl-alt-t')
                    time.sleep(7)
                    type_line('id')
                    type_line('ip -br a')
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
    check_image(Path(sys.argv[1]).resolve(strict=True), Path(sys.argv[2]).resolve())
