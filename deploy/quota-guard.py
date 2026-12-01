#!/usr/bin/env python3
"""Linux nftables enforcement. Never flushes unrelated firewall rules.

One named kernel quota counts both directions across the public interfaces.
Only TURN ports are dropped at the quota threshold. Checkpoints reserve 64MB
on disk to conservatively cover abrupt termination between five-second polls.
"""
import datetime as dt
import hmac
import json
import os
import re
import signal
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

STATUS = {"enabled": False, "at": 0}
STOP = threading.Event()
ROOT = Path(__file__).resolve().parent


def cycle(now, day):
    year, month = now.year, now.month
    if now.day < day:
        month -= 1
        if month == 0:
            month, year = 12, year - 1
    return f"{year:04d}-{month:02d}-{day:02d}"


def save(path, state):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp')
    with open(temp, 'w', encoding='utf-8') as file:
        json.dump(state, file)
        file.flush()
        os.fsync(file.fileno())
    os.replace(temp, path)
    descriptor = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def nft(*args, input=None):
    return subprocess.run(['nft', *args], input=input, text=True, check=True, capture_output=True).stdout


def firewall(interfaces, remaining):
    exists = subprocess.run(['nft', 'list', 'table', 'inet', 'miku_quota'], capture_output=True).returncode == 0
    names = ', '.join('"' + name + '"' for name in interfaces)
    # Incoming and outgoing packets share the same quota object.
    quota = f'quota budget {{ over {max(1, remaining)} bytes; }}'
    check = 'quota name "budget" ' if remaining > 0 else ''
    ports = '{ 3478, 5349, 49160-49260 }'
    rules = f'''
table inet miku_quota {{
  {quota}
  chain stop_in {{
    meta l4proto {{ tcp, udp }} th dport {ports} drop
  }}
  chain stop_out {{
    meta l4proto {{ tcp, udp }} th sport {ports} drop
  }}
  chain incoming {{
    type filter hook prerouting priority -150; policy accept;
    iifname {{ {names} }} {check}jump stop_in
  }}
  chain outgoing {{
    type filter hook postrouting priority 150; policy accept;
    oifname {{ {names} }} {check}jump stop_out
  }}
}}
'''
    nft('-f', '-', input=('delete table inet miku_quota\n' if exists else '') + rules)


def consumed():
    output = json.loads(nft('-j', 'list', 'quota', 'inet', 'miku_quota', 'budget'))
    for entry in output['nftables']:
        if 'quota' in entry:
            return int(entry['quota'].get('used', 0))
    raise RuntimeError('Kernel quota counter missing')


def compose(action):
    subprocess.run(['docker', 'compose', '--env-file', str(ROOT / '.env'), '-f', str(ROOT / 'compose.yml'), '--profile', 'relay', *action, 'coturn'], check=True)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        supplied = self.headers.get('Authorization', '')
        if self.path != '/status' or not hmac.compare_digest(supplied, 'Bearer ' + os.environ['RELAY_STATUS_SECRET']):
            self.send_response(403); self.end_headers(); return
        body = json.dumps(STATUS).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def log_message(self, *args):
        pass


def main():
    interfaces = os.environ['QUOTA_INTERFACES'].split(',')
    if not all(re.fullmatch(r'[A-Za-z0-9_.:-]+', item) for item in interfaces):
        raise ValueError('Invalid interface')
    day = int(os.environ.get('QUOTA_RESET_DAY', '1'))
    if not 1 <= day <= 28:
        raise ValueError('Reset day must be 1..28')
    zone = ZoneInfo(os.environ.get('QUOTA_TIMEZONE', 'Asia/Shanghai'))
    warn = int(os.environ.get('QUOTA_WARN_BYTES', '1500000000000'))
    limit = int(os.environ.get('QUOTA_STOP_BYTES', '1800000000000'))
    reserve = int(os.environ.get('QUOTA_RECOVERY_RESERVE_BYTES', '64000000'))
    if not 0 <= warn < limit or reserve < 0:
        raise ValueError('Invalid thresholds')
    path = Path(os.environ.get('QUOTA_STATE_FILE', '/var/lib/miku-quota/state.json'))
    current = cycle(dt.datetime.now(zone), day)
    state = json.loads(path.read_text()) if path.exists() else {'cycle': current, 'used': int(os.environ['QUOTA_INITIAL_BYTES'])}
    if state['cycle'] != current:
        state = {'cycle': current, 'used': 0}
    base = state['used']
    firewall(interfaces, 0)  # fail closed before starting the relay
    server = HTTPServer(('127.0.0.1', 8790), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    active = False
    counted = base
    try:
        save(path, {'cycle': current, 'used': base + reserve})
        firewall(interfaces, limit - base)
        if base < limit:
            compose(['up', '-d']); active = True
        warned = False
        while not STOP.is_set():
            next_cycle = cycle(dt.datetime.now(zone), day)
            if next_cycle != current:
                current = next_cycle; base = 0; warned = False
                save(path, {'cycle': current, 'used': reserve})
                firewall(interfaces, limit)
                if not active:
                    compose(['up', '-d']); active = True
            counted = base + consumed()
            save(path, {'cycle': current, 'used': counted + reserve})
            if counted >= warn and not warned:
                print(json.dumps({'alert': 'quota_warning', 'used': counted, 'limit': limit}), flush=True)
                warned = True
            if counted >= limit and active:
                compose(['stop']); active = False
            STATUS.update(enabled=active and counted < limit, at=int(time.time() * 1000), used=counted, limit=limit, warning=counted >= warn)
            STOP.wait(5)
    finally:
        STATUS.update(enabled=False, at=int(time.time() * 1000))
        # Persist before replacing counters; keep firewall deny rules on exit.
        try:
            counted = base + consumed()
            save(path, {'cycle': current, 'used': counted + reserve})
        finally:
            firewall(interfaces, 0)
            compose(['stop'])
            server.shutdown()


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, lambda *_: STOP.set())
    signal.signal(signal.SIGINT, lambda *_: STOP.set())
    main()
