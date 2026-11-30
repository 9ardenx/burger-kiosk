"""Scripted SPI/RF responses. These tests do not claim physical RC522 coverage."""
import contextlib
import importlib.util
import io
import sys
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import Mock, patch

HARDWARE = Path(__file__).parents[1] / "hardware/nfc"
sys.path.insert(0, str(HARDWARE))
import rc522
import nfc_terminal as terminal


class FakeClock:
    def __init__(self): self.now = 0
    def __call__(self): return self.now
    def sleep(self, seconds): self.now += seconds


class ScriptedSPI:
    """Model register/FIFO boundaries, including no-response vs broken hardware."""
    def __init__(self, frames=(), version=0x92):
        self.frames = list(frames)
        self.regs = {0x37: version}
        self.sent, self.fifo, self.tx = [], [], []
        self.irq, self.error, self.last_bits = 0, 0, 0
        self.closed = False

    def read(self, reg):
        if reg == 0x04: return self.irq
        if reg == 0x06: return self.error
        if reg == 0x0A: return len(self.fifo)
        if reg == 0x09: return self.fifo.pop(0)
        if reg == 0x0C: return self.last_bits
        return self.regs.get(reg, 0)

    def write(self, reg, value):
        self.regs[reg] = value
        if reg == 0x01 and value == 0x0F: self.regs[reg] = 0
        if reg == 0x04: self.irq = 0
        if reg == 0x0A and value & 0x80: self.tx = []
        if reg == 0x09: self.tx.append(value)
        if reg == 0x0D and value & 0x80:
            if not self.frames: raise AssertionError("Unexpected RF command")
            frame = self.frames.pop(0)
            if self.tx != frame['tx']: raise AssertionError((self.tx, frame['tx']))
            if value & 7 != frame.get('bits', 0): raise AssertionError("Wrong transmitted bit count")
            self.sent.append(list(self.tx))
            self.fifo = list(frame.get('rx') or [])
            self.irq = frame.get('irq', 0x30 if frame.get('rx') else 1)
            self.error = frame.get('error', 0)
            self.last_bits = frame.get('last_bits', 0)

    def close(self): self.closed = True


def absent():
    return {'tx': [0x52], 'bits': 7, 'rx': None}


def tag_frames(uid):
    """An ISO14443A transaction for a known test UID, including SELECT and HALT."""
    data = list(bytes.fromhex(uid))
    assert len(data) in (4, 7, 10)
    frames = [{'tx': [0x52], 'bits': 7, 'rx': [4, 0]}]
    for select in (0x93, 0x95, 0x97):
        more = len(data) > 4
        block, data = ([0x88] + data[:3], data[3:]) if more else (data, [])
        bcc = block[0] ^ block[1] ^ block[2] ^ block[3]
        block = block + [bcc]
        frames.append({'tx': [select, 0x20], 'rx': block})
        command = [select, 0x70] + block
        sak = [4 if more else 0]
        frames.append({'tx': command + rc522.crc_a(command), 'rx': sak + rc522.crc_a(sak)})
        if not more: break
    frames.append({'tx': [0x50, 0, 0x57, 0xCD], 'rx': None})
    return frames


class RC522ProtocolTests(unittest.TestCase):
    def make(self, frames=(), version=0x92):
        clock, spi = FakeClock(), ScriptedSPI(frames, version)
        driver = rc522.RC522(spi, clock, clock.sleep)
        self.addCleanup(driver.close)
        return driver, spi, clock

    def test_crc_known_halt_vector(self):
        self.assertEqual(rc522.crc_a([0x50, 0]), [0x57, 0xCD])

    def test_uid_cascades_preserve_leading_zero_and_remove_bcc(self):
        for uid in ('0080fe12', '04112233445566', '04112233445566778899'):
            with self.subTest(uid_bytes=len(uid)//2):
                d, spi, _ = self.make(tag_frames(uid))
                self.assertEqual(d.read_uid(), uid)
                self.assertFalse(spi.frames)
                self.assertNotIn(0x30, [f[0] for f in spi.sent])  # no memory reads
                self.assertNotIn(0x60, [f[0] for f in spi.sent])  # no key authentication

    def test_halted_card_is_woken_each_poll(self):
        d, spi, _ = self.make(tag_frames('01020304') * 4)
        for _ in range(4): self.assertEqual(d.read_uid(), '01020304')
        self.assertEqual(sum(f == [0x52] for f in spi.sent), 4)
        self.assertEqual(sum(f == [0x50, 0, 0x57, 0xCD] for f in spi.sent), 4)

    def test_only_rf_timer_silence_means_card_absent(self):
        d, _, _ = self.make([absent()])
        self.assertIsNone(d.read_uid())

    def test_invalid_bcc_crc_and_short_frames_never_return_uid(self):
        for field in ('bcc', 'sak_crc', 'short_atqa', 'partial_bits'):
            frames = tag_frames('01020304')
            if field == 'bcc': frames[1]['rx'][-1] ^= 1
            if field == 'sak_crc': frames[2]['rx'][-1] ^= 1
            if field == 'short_atqa': frames[0]['rx'] = [4]
            if field == 'partial_bits': frames[1]['last_bits'] = 3
            d, _, _ = self.make(frames)
            with self.subTest(field=field), self.assertRaises(rc522.CardReadError): d.read_uid()

    def test_collision_and_crc_parity_errors_are_not_absence(self):
        for error in (1, 2, 4, 8):
            d, _, _ = self.make([{**absent(), 'error': error, 'irq': 2}])
            with self.subTest(error=error), self.assertRaises(rc522.CardReadError): d.read_uid()

    def test_hardware_fault_and_missing_interrupt_stop_with_deadline(self):
        for frame in ({**absent(), 'irq': 2, 'error': 0x40}, {**absent(), 'irq': 0}):
            d, _, clock = self.make([frame])
            with self.assertRaises(rc522.ReaderError): d.read_uid()
            self.assertLess(clock.now, 0.3)

    def test_missing_reader_fails_initialization_and_releases_transport(self):
        for value in (0, 0xFF):
            spi = ScriptedSPI(version=value)
            with self.assertRaises(rc522.ReaderError): rc522.RC522(spi)
            self.assertTrue(spi.closed)

    def test_disconnected_reader_is_not_treated_as_card_removal(self):
        d, spi, _ = self.make()
        spi.regs[0x37] = 0
        with self.assertRaises(rc522.ReaderError): d.read_uid()

    def test_inconsistent_cascade_is_rejected(self):
        frames = tag_frames('01020304')
        frames[2]['rx'] = [4] + rc522.crc_a([4])
        d, _, _ = self.make(frames)
        with self.assertRaises(rc522.CardReadError): d.read_uid()

    def test_pispi_uses_documented_pins_mode_and_scoped_cleanup(self):
        gpio = types.ModuleType('RPi.GPIO')
        gpio.BCM, gpio.OUT, gpio.LOW, gpio.HIGH = 11, 0, 0, 1
        for name in ('setmode', 'setup', 'output', 'cleanup'): setattr(gpio, name, Mock())
        rpi = types.ModuleType('RPi'); rpi.GPIO = gpio
        spidev = types.ModuleType('spidev'); spi = Mock(); spi.xfer2.return_value = [0, 0x92]
        spidev.SpiDev = Mock(return_value=spi)
        fcntl = types.ModuleType('fcntl'); fcntl.LOCK_EX, fcntl.LOCK_NB = 1, 2; fcntl.flock = Mock()
        with tempfile.TemporaryDirectory() as tmp, patch('tempfile.gettempdir', return_value=tmp), \
                patch.dict(sys.modules, {'RPi': rpi, 'RPi.GPIO': gpio, 'spidev': spidev, 'fcntl': fcntl}), \
                patch.object(rc522.time, 'sleep'):
            device = rc522.PiSPI()
            spi.open.assert_called_once_with(0, 0)
            self.assertEqual(spi.max_speed_hz, 1_000_000)
            self.assertEqual(spi.mode, 0)
            gpio.setup.assert_called_once_with(25, gpio.OUT, initial=gpio.LOW)
            self.assertEqual(device.read(0x37), 0x92)
            spi.xfer2.assert_called_with([0xEE, 0])
            device.write(0x09, 0x52)
            spi.xfer2.assert_called_with([0x12, 0x52])
            device.close(); device.close()
            gpio.cleanup.assert_called_once_with(25)
            spi.close.assert_called_once()


class RC522TerminalTests(unittest.TestCase):
    def make_reader(self, values):
        driver = Mock(version=0x92)
        driver.read_uid.side_effect = values
        return terminal.RC522Reader(driver, sleep=lambda _: None, emit=lambda _: None), driver

    def test_held_tag_and_startup_require_three_absent_samples(self):
        reader, _ = self.make_reader(['01020304'] * 4 + [None] * 3 + ['01020304'] * 8 + [None] * 3 + ['01020304'])
        events = [reader.read() for _ in range(19)]
        self.assertEqual([v for v in events if v], ['01020304', '01020304'])

    def test_rf_fault_never_rearms_a_held_card(self):
        reader, _ = self.make_reader([None] * 3 + ['01020304'] + [rc522.CardReadError()] * 3 + ['01020304'] * 3 + [None] * 3 + ['01020304'])
        events = [reader.read() for _ in range(14)]
        self.assertEqual([v for v in events if v], ['01020304', '01020304'])

    def test_hardware_fault_propagates_and_cannot_submit_uid(self):
        reader, _ = self.make_reader([rc522.ReaderError('reader disconnected')])
        with self.assertRaises(terminal.TerminalError): reader.read()

    def test_diagnostic_skips_config_api_and_closes_reader(self):
        reader, driver = self.make_reader([None] * 3 + ['01020304'])
        output = io.StringIO()
        with patch.object(terminal, 'make_reader', return_value=reader), \
                patch.object(terminal, 'read_config') as config, patch.object(terminal, 'Client') as client, \
                contextlib.redirect_stdout(output):
            terminal.main(['--reader', 'rc522-spi', '--check-reader'])
        config.assert_not_called(); client.assert_not_called(); driver.close.assert_called_once()
        self.assertIn('TAG DETECTED', output.getvalue())
        self.assertNotIn('01020304', output.getvalue())

    def test_diagnostic_timeout_and_keyboard_interrupt_close_reader(self):
        for exception in (terminal.TerminalError('timeout'), KeyboardInterrupt()):
            reader = Mock()
            with patch.object(terminal, 'make_reader', return_value=reader), \
                    patch.object(terminal, 'check_reader', side_effect=exception):
                with self.assertRaises(type(exception)): terminal.main(['--reader', 'rc522-spi', '--check-reader'])
            reader.close.assert_called_once()

    def test_diagnostic_deadline_never_approves(self):
        clock = FakeClock()
        reader = Mock()
        def empty(): clock.sleep(.2); return None
        reader.read.side_effect = empty
        messages = []
        with self.assertRaises(terminal.TerminalError): terminal.check_reader(reader, 1, clock, messages.append)
        self.assertFalse(any('APPROVED' in str(s) for s in messages))

    def test_reader_selection_and_legacy_default(self):
        with patch.object(terminal, 'RC522Reader') as rc, patch.object(terminal, 'PN532Reader') as pn, \
                patch.object(terminal, 'KeyboardReader') as keyboard:
            terminal.make_reader('rc522-spi');rc.assert_called_once()
            terminal.make_reader('pn532-spi');pn.assert_called_once()
            terminal.make_reader('keyboard');keyboard.assert_called_once()
        with patch.object(terminal, 'make_reader') as factory, patch.object(terminal, 'check_reader'):
            terminal.main(['--check-reader'])
            factory.assert_called_once_with('pn532-spi')

    def test_normal_run_requires_config_before_opening_hardware(self):
        with patch.object(terminal, 'make_reader') as factory, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit): terminal.main(['--reader', 'rc522-spi'])
            factory.assert_not_called()


if __name__ == '__main__':
    unittest.main()
