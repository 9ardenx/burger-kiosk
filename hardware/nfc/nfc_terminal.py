"""Practice NFC tags only; no EMV/card-number reading or payment-network calls."""
import argparse
import json
import os
from pathlib import Path
import queue
import re
import sys
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

API_ORIGIN = "https://burger-kiosk-9ardenx-api.epicowl12.chatgpt.site"


class TerminalError(Exception):
    pass


class ApiError(Exception):
    def __init__(self, status):
        self.status = status


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def read_config(path, allow_local=False):
    config = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    origin = config.get("api_origin", "").rstrip("/")
    parts = urlsplit(origin)
    local = (allow_local and parts.scheme == "http" and
             parts.hostname in ("127.0.0.1", "localhost") and not parts.username and
             not parts.password and parts.path == "" and not parts.query and not parts.fragment)
    if origin != API_ORIGIN and not local:
        raise TerminalError("연결 파일의 서버 주소를 확인해 주세요.")
    if (type(config.get("store_id")) is not int or config["store_id"] < 1 or
            not re.fullmatch(r"[a-f0-9]{64}", config.get("token", "")) or
            not re.fullmatch(r"[a-f0-9-]{36}", config.get("terminal_id", ""))):
        raise TerminalError("관리자에서 받은 연결 파일을 사용해 주세요.")
    return {**config, "api_origin": origin}


class Client:
    def __init__(self, config):
        self.config = config
        self.http = build_opener(NoRedirect)

    def post(self, action, body=None):
        payload = {**(body or {}), "token": self.config["token"]}
        request = Request(self.config["api_origin"] + "/api/nfc/" + action,
                          data=json.dumps(payload).encode(),
                          headers={"Content-Type": "application/json",
                                   "X-Kiosk-Store": str(self.config["store_id"])})
        try:
            with self.http.open(request, timeout=5) as response:
                return json.load(response)
        except HTTPError as error:
            # Do not print request bodies or server error dumps containing device keys.
            raise ApiError(error.code) from None
        except (URLError, TimeoutError, OSError, ValueError):
            raise ApiError(0) from None


class Journal:
    """Retry the exact old payment after a lost response/restart, never the next one."""
    def __init__(self, path, config):
        self.path = Path(path)
        self.identity = {k: config[k] for k in ("api_origin", "store_id", "terminal_id")}

    def load(self):
        if not self.path.exists():
            return None
        record = json.loads(self.path.read_text(encoding="utf-8"))
        if record.get("device") != self.identity:
            raise TerminalError("이전 결제 확인 파일의 매장이 다릅니다. 원래 연결 파일로 결과를 확인해 주세요.")
        return record["body"]

    def save(self, body):
        temporary = self.path.with_name(self.path.name + ".tmp")
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump({"device": self.identity, "body": body}, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, self.path)
        if os.name != "nt":
            self.path.chmod(0o600)

    def clear(self):
        self.path.unlink(missing_ok=True)


class TagEdge:
    """A tag held on the reader cannot pay another order. Require a stable release."""
    def __init__(self):
        self.held = True  # Require release even when restarted with a card on the reader.
        self.absent = 0

    def update(self, uid):
        if uid is None:
            self.absent += 1
            if self.absent >= 3:
                self.held = False
            return None
        self.absent = 0
        if self.held:
            return None
        self.held = True
        return uid


class KeyboardReader:
    def __init__(self):
        self.events = queue.Queue()
        def read_lines():
            for line in sys.stdin:
                self.events.put((time.monotonic(), line.strip()))
        threading.Thread(target=read_lines, daemon=True).start()
        print("키보드 시뮬레이터: 테스트 식별값 01020304 등을 입력하고 Enter. 종료 Ctrl+C.", flush=True)

    def read(self):
        try:
            stamped, uid = self.events.get(timeout=0.2)
            # Input queued during a network outage must not act on a later order.
            return uid if time.monotonic() - stamped < 1 else None
        except queue.Empty:
            return None

    def close(self):
        pass


class PN532Reader:
    def __init__(self):
        import board
        import busio
        from digitalio import DigitalInOut
        from adafruit_pn532.spi import PN532_SPI
        self.cs = DigitalInOut(board.D5)
        self.spi = busio.SPI(board.SCK, board.MOSI, board.MISO)
        self.reader = PN532_SPI(self.spi, self.cs, debug=False)
        self.reader.SAM_configuration()
        self.edge = TagEdge()

    def read(self):
        uid = self.reader.read_passive_target(timeout=0.2)
        return self.edge.update(bytes(uid).hex() if uid is not None else None)

    def close(self):
        self.cs.deinit()
        self.spi.deinit()


class RC522Reader:
    def __init__(self, driver=None, sleep=time.sleep, emit=print):
        from rc522 import RC522, CardReadError, ReaderError
        try:
            self.driver = driver if driver is not None else RC522()
        except ReaderError as error:
            raise TerminalError(str(error)) from None
        self.card_error = CardReadError
        self.reader_error = ReaderError
        self.sleep, self.emit = sleep, emit
        self.edge = TagEdge()
        self.warned = False
        self.description = f"RC522 SPI0 CE0 · RST BCM25 · VersionReg 0x{self.driver.version:02X}"

    def read(self):
        self.sleep(0.2)
        try:
            uid = self.driver.read_uid()
        except self.reader_error as error:
            raise TerminalError(str(error)) from None
        except self.card_error:
            # RF errors/collisions are NOT evidence that a held card was removed.
            self.edge = TagEdge()
            if not self.warned:
                self.emit("태그를 읽지 못했습니다. 카드를 모두 떼고 한 장만 다시 대 주세요.")
                self.warned = True
            return None
        if uid is None and self.edge.absent >= 2:
            self.warned = False
        return self.edge.update(uid)

    def close(self):
        self.driver.close()


def make_reader(name):
    if name == "rc522-spi":
        return RC522Reader()
    if name == "pn532-spi":
        return PN532Reader()
    return KeyboardReader()


def check_reader(reader, timeout, clock=time.monotonic, emit=print):
    """Local hardware check only: no config, Client, enrollment or payment calls."""
    emit(getattr(reader, "description", "리더 연결 완료"))
    emit("배선·태그 검사 · 서버 연결 없음. 카드를 1초 이상 떼었다가 한 장만 대 주세요.")
    deadline = clock() + timeout
    while clock() < deadline:
        uid = reader.read()
        if uid:
            emit(f"TAG DETECTED · UID {len(uid) // 2}바이트 · 태그 인식 성공 · 결제 요청 없음")
            return
    raise TerminalError("태그를 찾지 못했습니다. 동봉 카드를 뗐다가 가까이 대고 다시 검사해 주세요.")


class Terminal:
    def __init__(self, client, journal, emit=print):
        self.client, self.journal, self.emit = client, journal, emit
        self.pending = journal.load()
        self.state = None
        self.last_prompt = None

    def retry(self):
        if not self.pending:
            return
        try:
            result = self.client.post("tag", self.pending)
        except ApiError as error:
            if error.status in (401, 403):
                raise TerminalError("단말기 권한이 해제되었습니다. 관리자에서 연결을 확인해 주세요.") from None
            if error.status in (400, 404, 409):
                self.emit("NOT APPROVED · 요청 종료 또는 재확인 필요. 고객 화면의 주문 결과를 확인해 주세요.")
                self.journal.clear()
                self.pending = None
                self.state = None
                return
            self.emit("결과 확인 중 · 승인 완료로 처리하지 않습니다. 연결 복구 후 같은 거래를 다시 확인합니다.")
            return
        status = result.get("status")
        if status == "APPROVED" and result.get("test") is True and isinstance(result.get("number"), int):
            self.emit(f"APPROVED · 테스트 승인 · 주문번호 {result['number']:03d} · 실제 출금 없음")
        elif status == "ENROLLED":
            self.emit("ENROLLED · 테스트 카드 등록 완료")
        elif status in ("DECLINED", "CANCELLED"):
            self.emit(status + " · 승인 거절 또는 취소된 요청")
        else:
            raise TerminalError("예상하지 못한 응답입니다. 고객 화면에서 결과를 확인해 주세요.")
        self.journal.clear()
        self.pending = None
        self.state = None

    def poll(self):
        self.retry()
        if self.pending:
            self.state = None
            return
        try:
            state = self.client.post("poll")
        except ApiError as error:
            self.state = None
            if error.status in (401, 403):
                raise TerminalError("단말기 연결 권한이 없습니다. 관리자에서 다시 연결해 주세요.") from None
            self.emit("연결 확인 중 · 카드를 처리하지 않습니다.")
            return
        if state.get("terminal", {}).get("id") != self.client.config["terminal_id"]:
            raise TerminalError("연결 파일의 단말기가 일치하지 않습니다.")
        self.state = state
        enrolling, job = state.get("enrollment"), state.get("job")
        prompt = ("ENROLL", enrolling["expires"]) if enrolling else ("WAIT", job["payment_id"]) if job else ("IDLE",)
        if prompt != self.last_prompt:
            self.emit("카드 등록 대기 · 시연용 카드를 태그하세요." if enrolling else
                      f"태그 대기 · {job['amount']:,}원 · 실제 출금 없음" if job else "연결됨 · 고객 결제를 기다립니다.")
            self.last_prompt = prompt

    def tag(self, uid):
        if not uid or self.pending or not self.state:
            return
        if not re.fullmatch(r"(?:[a-fA-F0-9]{8}|[a-fA-F0-9]{14}|[a-fA-F0-9]{20})", uid):
            self.emit("시연용 NFC 카드 식별값을 확인해 주세요.")
            return
        enrollment, job = self.state.get("enrollment"), self.state.get("job")
        if not enrollment and not job:
            self.emit("진행 중인 결제가 없습니다. 결제 화면에서 요청한 뒤 다시 태그해 주세요.")
            return
        self.pending = {"uid": uid, **({"enroll": True} if enrollment else {"payment_id": job["payment_id"]})}
        self.journal.save(self.pending)
        self.retry()


def main(argv=None):
    parser = argparse.ArgumentParser(description="실습용 NFC 카드 모의결제 단말기")
    parser.add_argument("--config")
    parser.add_argument("--reader", choices=("pn532-spi", "rc522-spi", "keyboard"), default="pn532-spi")
    parser.add_argument("--check-reader", action="store_true", help="연결 파일 없이 배선·태그만 검사 (서버 요청 없음)")
    parser.add_argument("--check-timeout", type=int, default=20, help="리더 검사 대기 초 (1~120, 기본 20)")
    parser.add_argument("--allow-local", action="store_true", help="127.0.0.1 격리 검사 전용")
    args = parser.parse_args(argv)
    if not 1 <= args.check_timeout <= 120:
        parser.error("--check-timeout은 1~120초로 입력해 주세요.")
    if not args.check_reader and not args.config:
        parser.error("매장 연결에는 --config가 필요합니다. 배선만 검사하려면 --check-reader를 사용하세요.")
    terminal = None
    if not args.check_reader:
        config = read_config(args.config, args.allow_local)
        journal = Journal(Path(args.config).with_name("nfc-pending.private.json"), config)
        terminal = Terminal(Client(config), journal, lambda text: print(text, flush=True))
    reader = make_reader(args.reader)
    try:
        if args.check_reader:
            check_reader(reader, args.check_timeout)
            return
        print("NFC 모의결제 단말기 · 시연용 카드 전용 · 실제 출금 없음", flush=True)
        if hasattr(reader, "description"):
            print(reader.description, flush=True)
        print("카드를 1초 이상 떼고, 고객 결제 대기 후 다시 태그하세요.", flush=True)
        next_poll = 0
        while True:
            if time.monotonic() >= next_poll:
                terminal.poll()
                next_poll = time.monotonic() + 1
            terminal.tag(reader.read())
    finally:
        reader.close()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("단말기 종료")
    except (TerminalError, ImportError, OSError, ValueError, RuntimeError) as error:
        if isinstance(error, TerminalError):
            print(str(error), file=sys.stderr)
        elif isinstance(error, ImportError):
            print("리더 패키지가 없습니다. hardware/nfc/README.md에서 선택한 리더의 설치 방법과 가상환경을 확인해 주세요.", file=sys.stderr)
        elif isinstance(error, PermissionError):
            print("SPI/GPIO 권한이 없습니다. spi·gpio 그룹 추가 후 로그아웃하고 다시 접속해 주세요.", file=sys.stderr)
        else:
            print("연결 파일·Python 패키지·SPI 배선을 확인해 주세요. 승인 처리를 중단했습니다.", file=sys.stderr)
        sys.exit(1)
