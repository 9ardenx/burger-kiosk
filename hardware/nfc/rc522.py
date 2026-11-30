"""RC522 SPI0/CE0, RST BCM25. Read ISO14443A UIDs only.

Register/protocol references: NXP MFRC522 data sheet and AN10927.
No sector authentication, memory reads/writes, or payment-card APDUs.
"""
import time


class ReaderError(RuntimeError):
    """Hardware failure: stop rather than treating a broken reader as no card."""


class CardReadError(Exception):
    """Collision or incomplete RF frame: require removal before another tap."""


def crc_a(data):
    crc = 0x6363
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (0x8408 if crc & 1 else 0)
    return [crc & 0xFF, crc >> 8]


class PiSPI:
    """Own only SPI0 CE0 and BCM25; leave other GPIOs untouched."""
    def __init__(self):
        import fcntl
        import os
        import tempfile
        import spidev
        import RPi.GPIO as GPIO
        self.spi = None
        self.gpio = GPIO
        self.reset_ready = False
        self.lock = None
        try:
            lock_path = os.path.join(tempfile.gettempdir(), "burger-kiosk-rc522-spi0.lock")
            self.lock = os.fdopen(os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600), "w")
            try:
                fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ReaderError("RC522를 사용하는 프로그램이 이미 실행 중입니다. 먼저 Ctrl+C로 종료해 주세요.") from None
            GPIO.setmode(GPIO.BCM)
            GPIO.setup(25, GPIO.OUT, initial=GPIO.LOW)
            self.reset_ready = True
            time.sleep(0.01)
            GPIO.output(25, GPIO.HIGH)
            time.sleep(0.05)
            self.spi = spidev.SpiDev()
            self.spi.open(0, 0)
            self.spi.max_speed_hz = 1_000_000
            self.spi.mode = 0
        except BaseException:
            self.close()
            raise

    def read(self, register):
        return self.spi.xfer2([0x80 | ((register << 1) & 0x7E), 0])[1]

    def write(self, register, value):
        self.spi.xfer2([(register << 1) & 0x7E, value & 0xFF])

    def close(self):
        try:
            if self.spi is not None:
                self.spi.close()
                self.spi = None
        finally:
            try:
                if self.reset_ready:
                    self.gpio.cleanup(25)
                    self.reset_ready = False
            finally:
                if self.lock is not None:
                    self.lock.close()
                    self.lock = None


class RC522:
    COMMAND, IRQ, ERROR = 0x01, 0x04, 0x06
    FIFO, FIFO_LEVEL, CONTROL, FRAMING = 0x09, 0x0A, 0x0C, 0x0D
    ANTENNA, VERSION = 0x14, 0x37

    def __init__(self, transport=None, clock=time.monotonic, sleep=time.sleep):
        self.io = transport if transport is not None else PiSPI()
        self.clock, self.sleep = clock, sleep
        self.closed = False
        try:
            self.version = self.check_connection()
            self.io.write(self.COMMAND, 0x0F)  # SoftReset
            deadline = self.clock() + 0.15
            self.sleep(0.05)
            while self.io.read(self.COMMAND) & 0x10:
                if self.clock() >= deadline:
                    raise ReaderError("RC522 초기화 시간 초과입니다. 전원과 RST 배선을 확인해 주세요.")
                self.sleep(0.001)
            # 106 kBd, manual CRC_A, 25 ms RF timeout (13.56 MHz / 339).
            for register, value in ((0x12, 0), (0x13, 0), (0x24, 0x26),
                                    (0x2A, 0x80), (0x2B, 0xA9),
                                    (0x2C, 0x03), (0x2D, 0xE8),
                                    (0x15, 0x40), (0x11, 0x3D)):
                self.io.write(register, value)
            self.io.write(self.ANTENNA, self.io.read(self.ANTENNA) | 3)
            self.check_connection()
        except BaseException:
            self.close()
            raise

    def check_connection(self):
        version = self.io.read(self.VERSION)
        if version in (0, 0xFF):
            raise ReaderError("RC522 응답이 없습니다. 3.3V·GND·SPI·RST 배선과 SPI 설정을 확인해 주세요.")
        # Clone revisions vary. Show the value in diagnostics, not a fake model claim.
        return version

    def _exchange(self, data, bits=0, allow_silence=False):
        self.io.write(self.COMMAND, 0)
        self.io.write(self.IRQ, 0x7F)
        self.io.write(self.FIFO_LEVEL, 0x80)
        for byte in data:
            self.io.write(self.FIFO, byte)
        self.io.write(self.FRAMING, bits)
        self.io.write(self.COMMAND, 0x0C)  # Transceive
        self.io.write(self.FRAMING, 0x80 | bits)
        deadline = self.clock() + 0.1
        try:
            while True:
                irq = self.io.read(self.IRQ)
                if irq & 0x33:  # Rx, Idle, Error, Timer
                    error = self.io.read(self.ERROR)
                    if error & 0xD0:  # temperature, write, or FIFO fault
                        raise ReaderError("RC522 하드웨어 오류입니다. 전원을 끄고 배선을 확인해 주세요.")
                    if error & 0x0F:
                        raise CardReadError("카드를 한 장만 가까이 대고 다시 시도해 주세요.")
                    if irq & 0x30:
                        count = self.io.read(self.FIFO_LEVEL)
                        last_bits = self.io.read(self.CONTROL) & 7
                        if not 1 <= count <= 64 or last_bits:
                            raise CardReadError("태그 응답이 불완전합니다. 카드를 뗐다가 다시 대 주세요.")
                        return [self.io.read(self.FIFO) for _ in range(count)]
                    if irq & 1:
                        self.check_connection()
                        if allow_silence:
                            return None
                        raise CardReadError("태그 응답이 끊겼습니다. 카드를 뗐다가 다시 대 주세요.")
                if self.clock() >= deadline:
                    raise ReaderError("RC522 통신 시간 초과입니다. SPI 설정과 연결선을 확인해 주세요.")
                self.sleep(0.001)
        finally:
            self.io.write(self.FRAMING, bits)
            self.io.write(self.COMMAND, 0)

    def read_uid(self):
        self.check_connection()
        try:
            # WUPA wakes a halted card. REQA alone makes a held card look absent.
            atqa = self._exchange([0x52], bits=7, allow_silence=True)
            if atqa is None:
                return None
            if len(atqa) != 2:
                raise CardReadError("태그 종류 응답을 읽지 못했습니다.")
            uid = []
            for level, select in enumerate((0x93, 0x95, 0x97)):
                block = self._exchange([select, 0x20])
                if len(block) != 5 or block[4] != block[0] ^ block[1] ^ block[2] ^ block[3]:
                    raise CardReadError("태그 식별값 검사에 실패했습니다.")
                command = [select, 0x70] + block
                sak = self._exchange(command + crc_a(command))
                if len(sak) != 3 or sak[1:] != crc_a(sak[:1]):
                    raise CardReadError("태그 선택 응답 검사에 실패했습니다.")
                cascade = bool(sak[0] & 4)
                if cascade:
                    if level == 2 or block[0] != 0x88:
                        raise CardReadError("지원하는 태그 식별값 형식이 아닙니다.")
                    uid.extend(block[1:4])
                else:
                    if block[0] == 0x88:
                        raise CardReadError("태그 식별값이 완성되지 않았습니다.")
                    uid.extend(block[:4])
                    # A selected card must enter HALT before the next WUPA poll.
                    halt = [0x50, 0]
                    if self._exchange(halt + crc_a(halt), allow_silence=True) is not None:
                        raise CardReadError("태그 종료 응답을 확인하지 못했습니다.")
                    return bytes(uid).hex()
            raise CardReadError("태그 식별값이 너무 깁니다.")
        except CardReadError:
            # Reset the RF state after partial selection; caller keeps the tap latched.
            self.io.write(self.ANTENNA, self.io.read(self.ANTENNA) & ~3)
            self.sleep(0.01)
            self.io.write(self.ANTENNA, self.io.read(self.ANTENNA) | 3)
            self.sleep(0.01)
            raise

    def close(self):
        if not self.closed:
            self.closed = True
            self.io.close()
