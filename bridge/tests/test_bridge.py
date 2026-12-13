"""Bridge unit tests (no server, no hardware).   Run:  python -m unittest discover -s bridge\\tests -v"""
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bridge import PendingAcks  # noqa: E402
from camera import MockCamera, QrDecoder, ScanDebouncer, SnapshotSaver, preview_frame, write_image  # noqa: E402
from protocol import booking_id_of, format_command, is_valid_command, parse_ack, parse_event  # noqa: E402
from serial_link import MockEsp32  # noqa: E402

TOKEN = "6b1e6f233569f68acf5c90aa.Zm9vYmFy.c2lnbmF0dXJlLXZhbHVl"


def qr_image(text, scale=8):
    enc = cv2.QRCodeEncoder.create()
    img = enc.encode(text)
    img = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_NEAREST)
    img = cv2.copyMakeBorder(img, 40, 40, 40, 40, cv2.BORDER_CONSTANT, value=255)
    return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)


class ProtocolTests(unittest.TestCase):
    def test_slot_event(self):
        self.assertEqual(parse_event("EVT:SLOT:2:OCCUPIED:6.5"),
                         {"type": "SLOT", "slot": 2, "state": "OCCUPIED", "dist": 6.5, "raw": "EVT:SLOT:2:OCCUPIED:6.5"})

    def test_gate_ir_hb_boot_err(self):
        self.assertEqual(parse_event("EVT:GATE:ENTRY_DONE")["state"], "ENTRY_DONE")
        self.assertEqual(parse_event("EVT:IR:OUTER:1"), {"type": "IR", "sensor": "OUTER", "state": 1, "raw": "EVT:IR:OUTER:1"})
        self.assertEqual(parse_event("EVT:HB:4000"), {"type": "HB", "uptimeMs": 4000})
        self.assertEqual(parse_event("EVT:BOOT:bench-0.1")["version"], "bench-0.1")
        self.assertEqual(parse_event("EVT:ERR:SENSOR_TIMEOUT:1")["code"], "SENSOR_TIMEOUT:1")

    def test_bad_lines_never_raise(self):
        for line in ["EVT:SLOT:3:OCCUPIED:5", "EVT:SLOT:1:MAYBE", "EVT:GATE:FLY", "EVT:IR:SIDE:1", "EVT:SLOT", "EVT:"]:
            self.assertEqual(parse_event(line)["type"], "MALFORMED", line)
        for line in ["", "ets Jul 29 2019", "INFO:chip=ESP32", "\x00\xff garbage", "ACK:PING"]:
            self.assertIsNone(parse_event(line), line)

    def test_ack(self):
        self.assertEqual(parse_ack("ACK:GATE:OPEN"), "GATE:OPEN")
        self.assertEqual(parse_ack("ACK:CMD:BUZZ:ON"), "BUZZ:ON")
        self.assertIsNone(parse_ack("EVT:HB:1"))

    def test_commands_are_whitelisted(self):
        self.assertEqual(format_command("GATE:OPEN"), "CMD:GATE:OPEN\n")
        for ok in ["GATE:CLOSE", "BUZZ:ON", "BUZZ:OFF", "BUZZ:BEEP:200", "PING", "TEST:ALL"]:
            self.assertTrue(is_valid_command(ok), ok)
        for bad in ["GATE:OPEN\nCMD:BUZZ:ON", "REBOOT", "", None, "BUZZ:BEEP:99999", "gate:open"]:
            self.assertFalse(is_valid_command(bad), bad)
            with self.assertRaises(ValueError):
                format_command(bad)

    def test_booking_id_of(self):
        self.assertEqual(booking_id_of(TOKEN), "6b1e6f233569f68acf5c90aa")


class CameraTests(unittest.TestCase):
    def test_decoder_reads_generated_qr(self):
        self.assertEqual(QrDecoder().decode(qr_image(TOKEN)), [TOKEN])

    def test_decoder_handles_empty_and_bad_frames(self):
        dec = QrDecoder()
        self.assertEqual(dec.decode(None), [])
        self.assertEqual(dec.decode(np.zeros((480, 640, 3), np.uint8)), [])

    def test_detect_gives_outline_and_preview_scales_it(self):
        img = qr_image(TOKEN)
        dets = QrDecoder().detect(img)
        self.assertEqual(len(dets), 1)
        self.assertEqual(dets[0][0], TOKEN)
        big = cv2.resize(img, (1280, 960))
        p = preview_frame(big, QrDecoder().detect(big), width=480)
        self.assertEqual((p["w"], p["h"]), (480, 360))
        self.assertTrue(p["jpg"].startswith(b"\xff\xd8"))
        box = p["boxes"][0]
        self.assertTrue(box["read"])
        self.assertTrue(all(0 <= v <= 1 for pt in box["pts"] for v in pt))

    def test_debounce(self):
        d = ScanDebouncer(4.0)
        self.assertTrue(d.should_send("a", now=100.0))
        self.assertFalse(d.should_send("a", now=103.9))
        self.assertTrue(d.should_send("b", now=103.9))
        self.assertTrue(d.should_send("a", now=104.1))

    def test_snapshots_saved_and_pruned(self):
        with tempfile.TemporaryDirectory() as tmp:
            saver = SnapshotSaver(tmp, keep=2)
            frame = np.zeros((20, 20, 3), np.uint8)
            for i in range(3):
                self.assertIsNotNone(saver.save(frame, f"id{i}"))
                time.sleep(0.02)
            self.assertLessEqual(len(list(Path(tmp).glob("*.jpg"))), 2)

    def test_mock_camera_shows_qr_then_blank(self):
        with tempfile.TemporaryDirectory() as tmp:
            write_image(Path(tmp) / "pass.png", qr_image(TOKEN))
            cam = MockCamera(tmp, every_sec=2.0, show_sec=0.5, first_after=0)
            self.assertEqual(QrDecoder().decode(cam.read()), [TOKEN])
            cam.start -= 1.0  # jump to the blank part of the cycle
            self.assertEqual(QrDecoder().decode(cam.read()), [])


class AckTests(unittest.TestCase):
    def test_fifo_match_and_expiry(self):
        acks = PendingAcks()
        acks.add("GATE:OPEN", "r1")
        acks.add("BUZZ:ON", "r2")
        acks.add("GATE:OPEN", "r3")
        self.assertEqual(acks.match("GATE:OPEN"), "r1")
        self.assertEqual(acks.match("GATE:OPEN"), "r3")
        self.assertIsNone(acks.match("GATE:CLOSE"))
        self.assertEqual([x[1] for x in acks.expired(timeout=-1)], ["r2"])


class MockEsp32Tests(unittest.TestCase):
    def run_mock(self, script, seconds):
        lines, lock = [], threading.Lock()

        def on_line(line):
            with lock:
                lines.append(line)

        esp = MockEsp32(on_line, time_scale=0.05)
        esp.start()
        try:
            script(esp)
            time.sleep(seconds)
        finally:
            esp.stop()
        with lock:
            return [l for l in lines if not l.startswith("EVT:HB")]

    def test_entry_story(self):
        def script(esp):
            esp.write("CMD:GATE:OPEN\n")
            time.sleep(0.02)  # the server answers the scan just after sending GATE:OPEN
            esp.expect_car("ENTRY", 2)

        out = self.run_mock(script, 0.6)
        self.assertIn("EVT:BOOT:mock-1.0", out)
        self.assertEqual([l for l in out if not l.startswith("EVT:BOOT")], [
            "ACK:GATE:OPEN", "EVT:GATE:OPENED",
            "EVT:IR:OUTER:1", "EVT:IR:INNER:1", "EVT:IR:OUTER:0", "EVT:IR:INNER:0",
            "EVT:GATE:ENTRY_DONE", "EVT:GATE:CLOSED", "EVT:SLOT:2:OCCUPIED:6.5",
        ])

    def test_exit_frees_slot_and_reverses_ir_order(self):
        def script(esp):
            esp.slots[1] = True
            esp.expect_car("EXIT", 1)
            esp.write("CMD:GATE:OPEN\n")

        out = self.run_mock(script, 0.5)
        self.assertIn("EVT:SLOT:1:FREE:80.0", out)
        irs = [l for l in out if l.startswith("EVT:IR")]
        self.assertEqual(irs[:2], ["EVT:IR:INNER:1", "EVT:IR:OUTER:1"])
        self.assertIn("EVT:GATE:EXIT_DONE", out)

    def test_wrong_slot_and_no_car(self):
        def script(esp):
            esp.handle_console("wrong 1")
            esp.expect_car("ENTRY", 2)
            esp.write("CMD:GATE:OPEN\n")

        self.assertIn("EVT:SLOT:1:OCCUPIED:6.5", self.run_mock(script, 0.6))

        def script2(esp):
            esp.handle_console("nocar")
            esp.write("CMD:GATE:OPEN\n")

        out = self.run_mock(script2, 0.7)
        self.assertIn("EVT:GATE:TIMEOUT", out)
        self.assertNotIn("EVT:IR:OUTER:1", out)

    def test_exit_after_wrong_slot_frees_the_slot_the_car_was_in(self):
        def script(esp):
            esp.handle_console("wrong 1")
            esp.expect_car("ENTRY", 2)  # booked slot 2, parks in slot 1
            esp.write("CMD:GATE:OPEN\n")
            time.sleep(0.45)  # parked (scaled time)
            esp.expect_car("EXIT", 2)
            esp.write("CMD:GATE:OPEN\n")

        out = self.run_mock(script, 0.6)
        self.assertIn("EVT:SLOT:1:OCCUPIED:6.5", out)
        self.assertIn("EVT:SLOT:1:FREE:80.0", out)
        self.assertNotIn("EVT:SLOT:2:OCCUPIED:6.5", out)

    def test_watchdog_blocks_open_until_ping(self):
        def script(esp):
            time.sleep(0.85)  # > 15 s simulated without any command
            esp.write("CMD:GATE:OPEN\n")
            time.sleep(0.05)
            esp.write("CMD:PING\n")

        out = self.run_mock(script, 0.1)
        self.assertIn("EVT:ERR:HOST_TIMEOUT", out)
        self.assertIn("EVT:ERR:HOST_OFFLINE", out)
        self.assertNotIn("EVT:GATE:OPENED", out)


if __name__ == "__main__":
    unittest.main()
