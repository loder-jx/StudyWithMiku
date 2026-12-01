import datetime as dt
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('quota_guard', Path(__file__).with_name('quota-guard.py'))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class QuotaTests(unittest.TestCase):
    def test_billing_cycle(self):
        self.assertEqual(guard.cycle(dt.datetime(2026, 1, 4), 5), '2025-12-05')
        self.assertEqual(guard.cycle(dt.datetime(2026, 1, 5), 5), '2026-01-05')

    def test_firewall_drops_only_turn_ports_and_counts_both_directions(self):
        scripts = []
        original = guard.nft
        original_run = guard.subprocess.run
        try:
            guard.nft = lambda *args, **kwargs: scripts.append(kwargs['input'])
            guard.subprocess.run = lambda *args, **kwargs: type('Result', (), {'returncode': 0})()
            guard.firewall(['eth0'], 1024)
            self.assertIn('over 1024 bytes', scripts[0])
            self.assertEqual(scripts[0].count('quota name "budget"'), 2)
            self.assertIn('th dport { 3478, 5349, 49160-49260 } drop', scripts[0])
            self.assertNotIn('flush ruleset', scripts[0])
            guard.firewall(['eth0'], 0)
            self.assertNotIn('quota name "budget"', scripts[1])
        finally:
            guard.nft = original
            guard.subprocess.run = original_run


if __name__ == '__main__':
    unittest.main()
