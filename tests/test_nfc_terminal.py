import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("terminal", Path(__file__).parents[1] / "hardware/nfc/nfc_terminal.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class NFCSoftwareTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.config = dict(api_origin=module.API_ORIGIN, store_id=1,
                           terminal_id="12345678-1234-1234-1234-123456789abc", token="a" * 64)
        self.journal = module.Journal(Path(self.tmp.name) / "nfc-pending.private.json", self.config)

    def test_lost_reply_restart_retries_original_payment_only(self):
        messages, requests = [], []
        config = self.config
        class Client:
            def __init__(self): self.config = config
            def post(self, action, body=None):
                requests.append((action, body))
                if len(requests) == 1: raise module.ApiError(0)
                return dict(status="APPROVED", test=True, number=1)
        first = module.Terminal(Client(), self.journal, messages.append)
        first.state = dict(job=dict(payment_id="b" * 32), enrollment=None)
        first.tag("01020304")
        self.assertFalse(any(s.startswith("APPROVED") for s in messages))
        first.tag("09090909")
        resumed = module.Terminal(Client(), self.journal, messages.append)
        resumed.retry()
        self.assertEqual(requests[0][1], requests[1][1])
        self.assertEqual(requests[1][1]["payment_id"], "b" * 32)
        self.assertEqual(sum(s.startswith("APPROVED") for s in messages), 1)
        self.assertIsNone(self.journal.load())

    def test_held_tag_requires_release_including_startup(self):
        edge = module.TagEdge()
        self.assertIsNone(edge.update("01020304"))
        for _ in range(3): edge.update(None)
        self.assertEqual(edge.update("01020304"), "01020304")
        for _ in range(20): self.assertIsNone(edge.update("01020304"))
        edge.update(None)
        self.assertIsNone(edge.update("01020304"))
        for _ in range(3): edge.update(None)
        self.assertEqual(edge.update("01020304"), "01020304")

    def test_journal_cannot_follow_new_store(self):
        self.journal.save(dict(payment_id="b" * 32, uid="01020304"))
        other = module.Journal(self.journal.path, {**self.config, "store_id": 2})
        with self.assertRaises(module.TerminalError): other.load()

    def test_no_fake_approval_for_decline_auth_or_unknown_response(self):
        for result in [dict(status="DECLINED"), dict(status="APPROVED", number=1), module.ApiError(403)]:
            messages = []
            class Client:
                def post(self, *_):
                    if isinstance(result, Exception): raise result
                    return result
            terminal = module.Terminal(Client(), self.journal, messages.append)
            terminal.pending = dict(uid="01020304", payment_id="b" * 32)
            try: terminal.retry()
            except module.TerminalError: pass
            self.assertFalse(any(s.startswith("APPROVED") for s in messages))
            self.journal.clear()

    def test_config_rejects_external_or_insecure_endpoint(self):
        path = Path(self.tmp.name) / "device.private.json"
        for origin in ["http://example.com", "https://example.com", "http://127.0.0.1:1@evil.example", "http://127.0.0.1:9/path"]:
            path.write_text(json.dumps({**self.config, "api_origin": origin}))
            with self.assertRaises(module.TerminalError): module.read_config(path, True)
        path.write_text(json.dumps({**self.config, "api_origin": "http://127.0.0.1:9000"}))
        self.assertEqual(module.read_config(path, True)["store_id"], 1)


if __name__ == "__main__":
    unittest.main()
