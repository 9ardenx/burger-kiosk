# NFC 모의결제 단말기 — v1.19.1

라즈베리파이에서 태그 식별값을 읽고 매장 서버에 전달한다. 등록한 승인용 카드면 테스트 승인 후 고객 주문번호, 점주 주문 현황·알림, 전광판에 연결된다. 실제 출금과 카드사·토스 승인은 발생하지 않는다. 카드번호·유효기간·CVC·EMV 결제 애플리케이션은 읽지 않는다. UID는 결제 자격을 증명하는 보안 수단이 아니므로 이 기능은 시연용이다.

## 학교에서 빌릴 것

| 장비 | 용도 |
| --- | --- |
| **라즈베리파이 4**, 해당 모델용 전원 어댑터 | 이 안내의 RC522·RPi.GPIO 실행 환경 |
| Raspberry Pi OS가 설치된 microSD와 카드 리더 | 부팅·초기 설치 |
| **납땜 완료 RC522-S 리더** 또는 기존 PN532 SPI 리더 | RC522는 아래 전용 배선·설치 사용 |
| **실습용 NFC 카드/태그 2장** | 구매한 RC522 상품은 RFID 카드 2개 포함. 승인용·거절용 등록 |
| **암–암 점퍼선 7개** | 라즈베리파이와 RC522의 핀을 직접 연결. 빵판 없이 구성 |
| Wi-Fi 또는 유선 LAN | 매장 API 통신 |
| 초기 설정용 화면·케이블·키보드 또는 SSH 접속 PC | 설정과 로그 확인 |

학교에서는 라즈베리파이 4, 전원·microSD·화면 연결 케이블·키보드와 암–암 점퍼선을 빌린다. [구매한 RC522-S](https://kit128.com/goods/view?no=780)는 판매자가 납땜·테스트 후 출고하며 RFID 카드 2개를 포함한다. 이 안내는 해당 모듈의 SPI 배선을 기준으로 한다. 프린터와 별도 LCD는 필요하지 않다.

본인 카드로 시연하려면 이 리더에서 ISO14443A 식별값이 반복해서 동일하게 읽히는지 먼저 확인한다. 카드마다 규격과 식별값 정책이 달라 동작을 보장하지 않는다. 인식되지 않거나 식별값이 바뀌면 실습용 태그로 진행한다. 카드번호 읽기나 인증 우회로 보완하지 않는다.

## RC522와 라즈베리파이 4 배선

라즈베리파이를 종료하고 **전원 케이블을 뽑은 뒤** 연결한다. 아래 물리 핀은 라즈베리파이의 40핀 GPIO 커넥터 번호다. 보드의 핀 1 표시와 [공식 핀 배치](https://www.raspberrypi.com/documentation/computers/raspberry-pi.html#gpio)를 확인한다.

| RC522에 적힌 이름 | 라즈베리파이 기능·BCM 번호 | 물리 핀 번호 |
| --- | --- | --- |
| **3.3V** | **3.3V 전원** | **1** |
| GND | GND | 6 |
| SDA 또는 SS | SPI0 CE0 / GPIO8 | 24 |
| SCK | SPI0 SCLK / GPIO11 | 23 |
| MOSI | SPI0 MOSI / GPIO10 | 19 |
| MISO | SPI0 MISO / GPIO9 | 21 |
| RST 또는 RESET | GPIO25 | 22 |
| IRQ | 연결하지 않음 | — |

**RC522의 SDA 표시는 이 배선에서 SPI 선택선이다. 라즈베리파이의 I²C SDA에 연결하지 않는다.** RC522 3.3V에는 5V를 연결하지 않는다. 판매 페이지의 예제는 Arduino UNO용이므로 그 숫자를 라즈베리파이 핀 번호로 사용하지 않는다.

## RC522 설치

Raspberry Pi OS와 Python 3.10 이상을 사용한다. 아래 명령은 **라즈베리파이의 터미널 또는 SSH 접속 창**에서 실행한다. 빌린 microSD의 기존 OS와 파일은 유지한다.

```bash
sudo apt update
sudo apt install -y git python3-venv python3-spidev python3-rpi.gpio
sudo raspi-config
```

설정 도구에서 **Interface Options → SPI → Enable**을 선택한다. 설정 종료 후 확인한다.

```bash
ls -l /dev/spidev0.0 /dev/gpiomem
id -nG
```

`/dev/spidev0.0`이 없으면 `sudo reboot` 후 다시 접속한다. `spi`, `gpio` 그룹이 없거나 접근 권한 오류가 나면 다음을 실행하고 SSH에서 로그아웃한 뒤 다시 접속한다.

```bash
sudo usermod -aG spi,gpio "$USER"
```

프로그램은 일반 사용자로 실행한다. OS에서 설치한 GPIO 패키지를 읽도록 `--system-site-packages`를 지정한다.

```bash
git clone --branch v1.19.1 --depth 1 https://github.com/9ardenx/burger-kiosk.git burger-kiosk-rc522
cd burger-kiosk-rc522
python3 -m venv --system-site-packages .venv
. .venv/bin/activate
python -c "import spidev, RPi.GPIO; print('RC522 패키지 준비 완료')"
```

이미 같은 이름의 폴더가 있으면 다른 새 폴더명으로 받는다. 기존 연결 파일을 덮어쓰지 않는다. 별도 가상환경에서 pip로 설치할 때는 `python -m pip install -r hardware/nfc/requirements-rc522.txt`를 사용한다. RC522에는 PN532용 `requirements.txt` 설치가 필요하지 않다.

## 먼저 배선과 태그만 검사

```bash
python -u hardware/nfc/nfc_terminal.py --reader rc522-spi --check-reader
```

이 명령은 연결 파일과 인터넷 없이 실행하며 매장 API를 호출하지 않는다. `RC522 SPI0 CE0 · RST BCM25 · VersionReg 0x92`처럼 리더 응답이 표시된다. 값은 모듈에 따라 다를 수 있다. 카드를 **1초 이상 떼었다가 한 장만** 가까이 대면 다음과 같이 표시되고 종료된다.

```text
TAG DETECTED · UID 4바이트 · 태그 인식 성공 · 결제 요청 없음
```

7·10바이트 식별값은 해당 길이로 표시한다. 카드 식별값 원문은 출력하지 않는다. 기본 대기 시간은 20초이며, 더 기다리려면 `--check-timeout 60`을 붙인다. 리더 무응답·통신 시간 초과는 오류로 종료한다. 충돌이나 불완전한 응답은 카드를 모두 떼고 다시 태그하도록 안내한다.

## RC522를 매장에 연결

1. 휴대폰의 점주 관리자에서 본인 매장 운영 → **NFC 모의결제**를 연다.
2. 단말기 이름(예: `시연 RC522`)을 입력하고 **연결 파일 만들기**를 누른다. 파일에는 매장과 단말기 연결 정보가 자동으로 들어간다.
3. 라즈베리파이에 개인 폴더를 만들고 다운로드한 파일을 복사한다. 단말기마다 별도 폴더를 사용한다.

라즈베리파이에서:

```bash
mkdir -p ~/kiosk-terminal
chmod 700 ~/kiosk-terminal
```

Windows 노트북에서 복사하는 예시다. `piuser`와 IP는 빌린 라즈베리파이의 **OS 계정과 주소**로 바꾼다. 파일명이 달라졌다면 실제 다운로드 이름을 사용한다.

```powershell
scp "$env:USERPROFILE\Downloads\nfc-device.private.json" piuser@192.168.0.50:~/kiosk-terminal/nfc-device.private.json
```

다시 라즈베리파이에서 실행한다.

```bash
cd ~/burger-kiosk-rc522
. .venv/bin/activate
chmod 600 ~/kiosk-terminal/nfc-device.private.json
python -u hardware/nfc/nfc_terminal.py --reader rc522-spi --config ~/kiosk-terminal/nfc-device.private.json
```

`연결됨 · 고객 결제를 기다립니다.`가 나오면 서버 연결까지 완료다. 프로그램은 켜 둔다. SSH 창을 닫으면 프로그램이 종료될 수 있으므로 시연 중에는 유지한다. 종료는 **Ctrl+C**다. 같은 RC522를 사용하는 진단·결제 프로그램은 동시에 실행할 수 없다.

4. 관리자에서 카드 이름과 **테스트 승인**을 선택하고 **다음 태그를 카드로 등록**을 누른다. 카드를 1초 이상 뗀 뒤 2분 안에 태그한다. `ENROLLED`를 확인한다.
5. 두 번째 카드는 **테스트 거절**로 등록한다. 카드 등록 후 리더에서 완전히 뗀다.
6. 관리자에서 **이 매장에서 NFC 모의결제 사용**을 켠다. 고객 화면을 다시 열고 메뉴를 담는다.
7. 태블릿에서 **NFC 모의카드 → 시연 RC522 → 결제하기**를 선택한다. 단말기의 `태그 대기` 안내 후 90초 안에 승인용 카드를 태그한다.
8. `APPROVED · 테스트 승인 · 주문번호 001 · 실제 출금 없음`과 고객 주문번호를 확인한다. 번호는 해당 매장의 실제 시연 순서에 따라 달라진다.

카드를 계속 대고 있으면 다음 주문을 승인하지 않는다. 다음 주문은 **카드를 완전히 떼었다가 다시 태그**한다. 프로그램을 재시작했을 때에도 먼저 카드를 뗀다. 기존 PN532 실행 명령과의 호환을 위해 기본 리더는 `pn532-spi`로 유지하므로, RC522에서는 항상 `--reader rc522-spi`를 붙인다.

## 시연과 촬영 순서

| 기기 | 연결할 용도 |
| --- | --- |
| 휴대폰 | 같은 매장의 점주 관리자·주문 알림 |
| 노트북 | 같은 매장 전광판 |
| 태블릿 | 같은 매장 고객 키오스크 |
| 라즈베리파이 4 + RC522 | 관리자에서 발급한 같은 매장의 단말기 연결 파일 |

태블릿 주문 → RC522 태그 → 고객 주문번호 → 점주 주문 접수·알림 → **조리 시작 → 준비 완료** → 전광판 **가져가세요** 순서로 촬영한다. 점주 휴대폰의 알림 허용·수신 등록을 먼저 끝낸다. 영상에는 테스트 결제·실제 출금 없음 표시를 담고 연결 파일과 계정 암호는 노출하지 않는다.

아래 실물 검사는 새 시연 주문으로 진행하고, 기존 주문의 상태나 취소를 변경하지 않는다.

| 검사 | 예상 결과 | 현장 결과 기록 |
| --- | --- | --- |
| 승인용 카드 등록·주문 | 주문번호, 해당 매장 주문·알림·전광판 준비 중 | 미실행 |
| 거절용 카드 | 거절 안내, 주문번호·재고 차감·새 주문 알림 없음 | 미실행 |
| 승인 후 카드를 대고 다음 주문 시작 | 태그를 뗐다가 다시 대기 전까지 추가 승인 없음 | 미실행 |
| 프로그램 시작 때 카드가 이미 놓임 | 먼저 카드를 떼도록 요구 | 미실행 |
| 준비 완료 처리 | 같은 번호가 가져가세요로 이동 | 미실행 |

## RC522 문제 해결

| 표시·현상 | 확인 순서 |
| --- | --- |
| RC522 응답 없음 / 0x00·0xFF | 전원 제거 → 3.3V·GND·SDA/CE0·SCK·MOSI·MISO·RST 대조 → 다시 부팅 |
| spidev·RPi.GPIO 패키지 없음 | 위 apt 설치, `.venv`의 `--system-site-packages`, 활성화된 Python 확인 |
| SPI/GPIO 권한 없음 | `spi`, `gpio` 그룹 추가 후 완전히 로그아웃·재접속 |
| 이미 실행 중 | 이전 진단·단말기 프로그램을 Ctrl+C로 종료. 프로세스가 끝나면 잠금 자동 해제 |
| 연결되지만 태그 인식 없음 | 동봉 카드 한 장만 사용, 안테나 중앙에 가까이 대기, 1초 이상 떼기, 금속면 피하기 |
| 태그 오류 반복 | 겹친 카드 제거, 짧은 연결선과 단단한 접촉 확인 후 다시 태그 |
| 서버 연결 확인 중 | 인터넷·연결 파일의 매장·관리자의 단말기 해제 여부 확인 |
| 태그는 읽히는데 결제 대기 없음 | NFC 사용 켜기 → 태블릿 결제수단·단말기 선택 → `태그 대기` 확인 |

리더 드라이버는 UID 선택과 CRC/BCC 검사만 수행한다. 카드 메모리 읽기·쓰기와 결제 카드 인증 명령은 사용하지 않는다. 실물 배선·RF 인식 결과는 장비 연결 후 [v1.19.1 테스트 기록](../../tests/v1.19.1-validation.md)에 추가한다. 소프트웨어 시험에는 SPI 응답 대역을 사용했다.

참고: [NXP MFRC522 데이터시트](https://www.nxp.com/docs/en/data-sheet/MFRC522.pdf), [NXP UID 처리 안내](https://www.nxp.com/docs/en/application-note/AN10927.pdf), [라즈베리파이 공식 GPIO·SPI 안내](https://www.raspberrypi.com/documentation/computers/raspberry-pi.html), [구매 모듈 설명](https://kit128.com/goods/view?no=780).

## 기존 PN532 배선과 설치

전원을 끄고 연결한다. 아래는 Adafruit PN532 SPI 예제에 맞춘 배선이다. 빌린 모듈의 전원 전압·논리 전압·SPI 선택 스위치는 제조사 설명을 먼저 확인한다. 라즈베리파이 GPIO에는 5V 신호를 넣지 않는다.

| PN532 | 라즈베리파이 BCM 이름 | 물리 핀 |
| --- | --- | --- |
| 3.3V/VIN(3.3V 입력 지원 모듈) | 3.3V | 1 |
| GND | GND | 6 |
| SCK/SCLK | GPIO11 | 23 |
| MOSI | GPIO10 | 19 |
| MISO | GPIO9 | 21 |
| SSEL/SS/CS | **GPIO5** | **29** |

CS는 기본 CE0가 아니라 이 프로그램의 GPIO5다. SPI 모드로 전환하고 Raspberry Pi 설정 도구에서 SPI 인터페이스를 켠다. Python 3.10 이상을 사용한다.

```bash
sudo raspi-config
# Interface Options → SPI → Enable
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r hardware/nfc/requirements.txt
```

패키지 설치·GPIO 권한 등은 [Adafruit의 공식 Raspberry Pi PN532 안내](https://learn.adafruit.com/adafruit-pn532-rfid-nfc/python-circuitpython)를 따른다. 실물 장비 연결 검사는 아직 수행하지 않았다.

## 매장에 연결하고 카드 등록하기

1. 점주 계정으로 **관리자 → NFC 모의결제**를 연다. 본사 계정이면 먼저 직영점 운영 화면으로 전환한다.
2. 단말기 이름을 입력하고 **연결 파일 만들기**를 누른다. 받은 `nfc-device.private.json`을 라즈베리파이에 복사한다. 매장번호는 자동으로 포함된다.
3. 파일을 Git 밖 개인 폴더에 두고 실행한다. 단말기마다 별도 파일과 프로그램 하나를 사용한다.

```bash
chmod 600 ~/nfc-device.private.json
. .venv/bin/activate
python hardware/nfc/nfc_terminal.py --config ~/nfc-device.private.json
```

4. 관리자에서 **연결·카드 상태 새로고침**을 누른다. 연결됨을 확인한다.
5. 카드 이름과 ‘테스트 승인’을 선택해 **다음 태그를 카드로 등록**을 누른 뒤, 2분 안에 카드를 태그한다. 터미널 `ENROLLED`를 확인하고 카드를 뗀다. 두 번째 카드는 ‘테스트 거절’로 등록한다.
6. **이 매장에서 NFC 모의결제 사용**을 켠다. 고객 화면을 새로 열고 메뉴·장바구니·결제로 이동한다.
7. 결제수단에서 **NFC 모의카드**와 단말기를 선택하고 결제하기를 누른다. 90초 안에 카드를 태그한다.
8. 고객 주문번호, 관리자 새 주문, 해당 매장 알림을 확인한다. 관리자에서 준비 완료 처리하면 전광판의 ‘가져가세요’로 이동한다. 휴대폰 알림은 해당 점주 기기에서 기존 알림 허용·등록이 완료되어 있어야 한다.

NFC 기능은 모든 기존 매장에서 기본 꺼짐이다. 토스 테스트 결제는 계속 사용할 수 있다. 한 단말기는 한 주문만 대기한다. 여러 키오스크에서 동시에 태그 결제를 시연하려면 단말기를 각각 연결한다. 승인 후에도 카드를 계속 대고 있으면 다음 주문을 승인하지 않으며, 카드를 완전히 떼었다가 다시 태그해야 한다.

## 장비 없이 흐름 확인

키보드 모드에는 추가 Python 패키지가 필요하지 않다. 같은 연결 파일로 아래를 실행하고 태그 대신 `01020304` 같은 임시 8자리 16진 식별값을 입력한다. 먼저 관리자에서 등록 대기를 켜야 한다. **카드번호를 입력하지 않는다.**

```bash
python hardware/nfc/nfc_terminal.py --config nfc-device.private.json --reader keyboard
```

이 모드는 서버·화면 연동 확인용이며 실제 NFC 인식 검사를 대신하지 않는다.

## 장애·취소

- 서버 응답이 없으면 APPROVED를 표시하지 않는다. 같은 거래 결과를 재조회한다. 재시작해도 `nfc-pending.private.json`에 남은 거래부터 확인한다. 확인 중에는 이 파일을 지우거나 다른 매장으로 옮기지 않는다.
- 승인용 카드라도 품절·가격·재고가 바뀌면 승인하지 않는다. 고객이 결제 중단을 누르거나 90초가 지나면 종료된다.
- 단말기 연결 해제, 점주 권한 해제, NFC 사용 중지 시 승인하지 않는다. 기존 주문은 삭제하지 않는다.
- 승인된 NFC 주문은 관리자에서 취소할 수 있고 매출·메뉴 재고 복원에 반영된다. 실제 토스 결제 취소 요청은 보내지 않는다.
- 연결 파일은 관리자 암호를 포함하지 않지만 그 단말기의 모의 승인 권한이 있다. 공유하거나 Git에 올리지 않는다. 서버에는 연결 토큰과 태그 식별값의 해시만 보관한다.

## 시연 설명

“NFC 태그 인식을 입력으로 사용한 모의 승인 시스템이며, 승인 이후 주문·재고·점주 알림·전광판을 연동했습니다.”라고 설명한다. 금융기관의 실제 신용카드 승인이나 인증된 결제 단말기라고 표현하지 않는다.

신용카드가맹점의 등록 단말기 이용 의무는 [여신전문금융업법 제19조·제27조의4](https://www.law.go.kr/LSW/lsInfoP.do?ancYnChk=0&chrClsCd=010202&efYd=20251001&lsiSeq=277267)에 규정되어 있다. 이 조문만으로 모든 NFC 태그 실험을 일률적으로 불법이라고 단정하지 않는다. 실제 카드 결제 장비로 확장할 때는 등록·계약 절차를 별도로 확인해야 한다. 카드 식별값의 종류·한계는 [NXP UID 안내](https://www.nxp.com/docs/en/application-note/AN10927.pdf)를 참고한다.
