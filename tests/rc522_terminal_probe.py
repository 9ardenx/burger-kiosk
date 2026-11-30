"""Isolated integration probe: scripted SPI -> actual Python client -> localhost API."""
import json
from pathlib import Path
import sys
import tempfile

from test_rc522_reader import FakeClock, ScriptedSPI, absent, tag_frames, rc522, terminal


def main():
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as tmp:
        config_path = Path(tmp) / 'device.private.json'
        config_path.write_text(json.dumps(request['config']), encoding='utf8')
        config = terminal.read_config(config_path, allow_local=True)
        frames = [absent() for _ in range(3)] + tag_frames(request['uid']) * 6
        clock, spi = FakeClock(), ScriptedSPI(frames)
        driver = rc522.RC522(spi, clock, clock.sleep)
        messages = []
        reader = terminal.RC522Reader(driver, sleep=lambda _: None, emit=messages.append)
        agent = terminal.Terminal(terminal.Client(config), terminal.Journal(Path(tmp) / 'pending.private.json', config), messages.append)
        events = 0
        try:
            for _ in range(9):
                agent.poll()
                uid = reader.read()
                if uid: events += 1
                agent.tag(uid)
        finally:
            reader.close()
        print(json.dumps({'events': events, 'messages': messages, 'closed': spi.closed,
                          'pending': agent.pending is not None, 'framesLeft': len(spi.frames)}))


if __name__ == '__main__': main()
