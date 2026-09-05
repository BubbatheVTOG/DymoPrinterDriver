#!/usr/bin/env python3
"""DYMO LabelWriter 550 / 550 Turbo / 5XL driver (LW5 raster protocol).

Implements the 5-series wire protocol per the official "LabelWriter 550 Series
Printers Technical Reference Manual" and the LW5 Raster Protocol notes from the
thermal-label/labelwriter project.

Usage is normally through the small CLI tools in this directory:
    python status.py      - query engine, lock and media (NFC) status
    python print_text.py  - print text on a label
"""
from __future__ import annotations

import struct
import time

import usb

VID = 0x0922
PID_LW550 = 0x0028
PID_LW550_TURBO = 0x0029
PID_LW5XL = 0x002A

PIXELS_PER_MM = 300 / 25.4

# LW5 opcodes
ESC = 0x1B
CMD_JOB_START = ord("s")      # 1B 73 <job id u32 LE>
CMD_MAX_LENGTH = ord("L")     # 1B 4C ...
CMD_TEXT_MODE = ord("h")      # 1B 68
CMD_GRAPHICS_MODE = ord("i")  # 1B 69
CMD_SPEED = ord("T")          # 1B 74 <0x10 normal | 0x20 high>
CMD_DENSITY = ord("C")        # 1B 43 <duty 0..200>
CMD_LABEL_INDEX = ord("n")    # 1B 6E <index u16 LE>
CMD_LABEL_DATA = ord("D")     # 1B 44 <bpp> <align> <w u32 LE> <h u32 LE> <data>
CMD_FEED_PRINTHEAD = ord("G") # 1B 47 short form feed
CMD_FEED_TEAR = ord("E")      # 1B 45 long form feed
CMD_JOB_END = ord("Q")        # 1B 51
CMD_STATUS = ord("A")         # 1B 41 <lock: 0 heartbeat | 1 acquire | 2 between labels>
CMD_RESET_DENSITY = ord("e")  # 1B 65
CMD_SKU = ord("U")            # 1B 55 -> 63 byte NFC dump
CMD_VERSION = ord("V")        # 1B 56 -> 34 byte HW/FW block
CMD_RESTART = ord("@")        # 1B 40 reboot engine
CMD_FACTORY = ord("$")        # 1B 24 restore factory settings

STATUS_LEN = 32
SKU_LEN = 63
VERSION_LEN = 34

DOTS_LW550 = 672
DOTS_LW5XL = 1248
BYTES_PER_LINE_LW550 = DOTS_LW550 // 8  # 84
BYTES_PER_LINE_LW5XL = DOTS_LW5XL // 8  # 156


class LW5Error(RuntimeError):
    pass


def find_device(bus: int | None = None, address: int | None = None):
    devices = list(
        usb.core.find(
            idVendor=VID,
            find_all=True,
            custom_match=lambda d: d.idProduct in
            (PID_LW550, PID_LW550_TURBO, PID_LW5XL),
        )
    )
    if not devices:
        raise LW5Error("No DYMO LabelWriter 5-series device found")
    for dev in devices:
        if bus is not None and dev.bus != bus:
            continue
        if address is not None and dev.address != address:
            continue
        return dev
    raise LW5Error("No matching DYMO 5-series device found")


class LabelWriter5:
    def __init__(self, dev: usb.core.Device):
        self.dev = dev
        self.intf = None
        self.devin = None
        self.devout = None
        self.product = dev.product or ""
        dots = DOTS_LW5XL if dev.idProduct == PID_LW5XL else DOTS_LW550
        self.head_dots = dots
        self.bytes_per_line = dots // 8

    def setup(self) -> None:
        try:
            self.dev.get_active_configuration()
        except usb.core.USBError:
            self.dev.set_configuration()
        intf = usb.util.find_descriptor(
            self.dev.get_active_configuration(),
            bInterfaceClass=0x07,
        )
        if intf is None:
            raise LW5Error("Could not find printer interface")
        try:
            if self.dev.is_kernel_driver_active(intf.bInterfaceNumber):
                self.dev.detach_kernel_driver(intf.bInterfaceNumber)
        except NotImplementedError:
            pass
        self.intf = intf
        self.devin = usb.util.find_descriptor(
            intf,
            custom_match=lambda e: usb.util.endpoint_direction(
                e.bEndpointAddress
            ) == usb.util.ENDPOINT_IN,
        )
        self.devout = usb.util.find_descriptor(
            intf,
            custom_match=lambda e: usb.util.endpoint_direction(
                e.bEndpointAddress
            ) == usb.util.ENDPOINT_OUT,
        )
        if not self.devin or not self.devout:
            raise LW5Error("Could not find bulk endpoints")

    def write(self, data: bytes) -> None:
        self.devout.write(data, timeout=5000)

    def command(self, op: int, payload: bytes = b"") -> None:
        self.write(bytes([ESC, op]) + payload)

    def read_response(self, n: int, timeout: float = 12.0) -> bytes:
        buf = bytearray()
        end = time.monotonic() + timeout
        while len(buf) < n and time.monotonic() < end:
            try:
                chunk = self.devin.read(4096, timeout=1000)
            except usb.core.USBTimeoutError:
                continue
            except usb.core.USBError as e:
                if e.errno in (5, 32, 84):
                    self.clear_stall()
                    continue
                raise
            buf.extend(chunk)
        if len(buf) < n:
            raise LW5Error(
                f"Timed out waiting for {n}-byte printer response "
                f"(got {len(buf)})"
            )
        return bytes(buf[:n])

    def clear_stall(self) -> None:
        try:
            self.dev.clear_halt(self.devin)
        except usb.core.USBError:
            pass
        try:
            if self.devout is not None:
                self.dev.clear_halt(self.devout)
        except usb.core.USBError:
            pass

    # ---- status / identity -------------------------------------------
    def get_status(self, lock: int = 0, timeout: float = 5.0) -> bytes:
        self.command(CMD_STATUS, bytes([lock]))
        resp = self.read_response(STATUS_LEN, timeout=timeout)
        if len(resp) != STATUS_LEN:
            raise LW5Error("Unexpected status reply length")
        return resp

    def parse_status(self, resp: bytes) -> dict:
        status, = struct.unpack_from("<B", resp, 0)
        job_id, = struct.unpack_from("<I", resp, 1)
        label_index, = struct.unpack_from("<H", resp, 5)
        head_state, = struct.unpack_from("<B", resp, 8)
        density, = struct.unpack_from("<B", resp, 9)
        bay, = struct.unpack_from("<B", resp, 10)
        sku = resp[11:23].decode("ascii", "replace").rstrip("\x00").strip()
        err_id, = struct.unpack_from("<I", resp, 23)
        label_count, = struct.unpack_from("<H", resp, 27)
        eps, = struct.unpack_from("<B", resp, 29)
        volts, = struct.unpack_from("<B", resp, 30)
        return {
            "print_status": status,
            "job_id": job_id,
            "label_index": label_index,
            "head_state": head_state,
            "density": density,
            "bay_status": bay,
            "sku": sku,
            "error_id": err_id,
            "label_count": label_count,
            "eps_present": bool(eps & 0x01),
            "head_voltage": volts,
        }

    STATUS_TEXT = {
        0: "idle (lock held by us)",
        1: "printing",
        2: "error",
        3: "cancel",
        4: "just woke from standby",
        5: "lock NOT granted (other host)",
    }

    def acquire_lock(self) -> dict:
        # The printer sleeps up to 30 s after inactivity; a plain heart-beat
        # wakes it (reply status 4), then an explicit lock request is needed.
        for _ in range(3):
            try:
                info = self.parse_status(self.get_status(lock=0))
            except LW5Error:
                time.sleep(0.5)
                continue
            if info["print_status"] in (4, 5):
                time.sleep(0.3)
                continue
            break
        for _ in range(3):
            try:
                info = self.parse_status(self.get_status(lock=1))
            except LW5Error:
                time.sleep(0.5)
                continue
            if info["print_status"] == 5:
                raise LW5Error(
                    "Could not acquire printer lock - another host holds it"
                )
            if info["print_status"] <= 3:
                return info
            time.sleep(0.3)
        raise LW5Error("Could not acquire printer lock")

    def get_version(self) -> bytes:
        self.command(CMD_VERSION)
        return self.read_response(VERSION_LEN)

    def get_sku(self) -> bytes:
        self.command(CMD_SKU)
        return self.read_response(SKU_LEN)

    @staticmethod
    def parse_sku(resp: bytes) -> dict:
        magic, version, length, crc = struct.unpack_from("<HBHB", resp, 0)
        sku = resp[8:20].decode("ascii", "replace").rstrip("\x00").strip()
        brand, region, material = struct.unpack_from("<BBB", resp, 20)
        label_type, color, content = struct.unpack_from("<BBB", resp, 23)
        marker = struct.unpack_from("<B", resp, 26)[0]
        pitch, = struct.unpack_from("<H", resp, 28)
        label_len, = struct.unpack_from("<H", resp, 40)
        label_width, = struct.unpack_from("<H", resp, 42)
        count, = struct.unpack_from("<H", resp, 50)
        return {
            "magic": magic,
            "version": version,
            "length": length,
            "sku": sku,
            "brand": brand,
            "region": region,
            "material": material,
            "label_type": label_type,
            "color": color,
            "content_color": content,
            "marker_type": marker,
            "marker_pitch_mm": pitch / 10,
            "label_len_mm": label_len / 10,
            "label_width_mm": label_width / 10,
            "total_count": count,
        }

    # ---- printing ----------------------------------------------------
    def print_label(self, print_data: bytes, width_lines: int,
                    job_id: int = 0x776C, feed_tear: bool = True) -> None:
        # Best-effort lock: if the printer is in standby it will not answer a
        # status ping - only print data wakes it, so proceed to the job anyway.
        try:
            self.acquire_lock()
        except LW5Error:
            print("printer not answering lock request (likely in standby); "
                  "sending print job to wake it")
        head = bytearray()
        head += bytes([ESC, CMD_JOB_START]) + struct.pack("<I", job_id)
        head += bytes([ESC, CMD_GRAPHICS_MODE])
        head += bytes([ESC, CMD_DENSITY, 100])
        head += bytes([ESC, CMD_LABEL_INDEX]) + struct.pack("<H", 0)
        head += bytes([ESC, CMD_LABEL_DATA, 1, 2])
        head += struct.pack("<II", width_lines, self.head_dots)
        head += print_data
        head += bytes([ESC, CMD_FEED_PRINTHEAD])
        self.write(bytes(head))
        # Mandatory inter-label handshake; wait generously for a standby wake.
        info = self._await_status(lock=0, attempts=8, delay=1.2)
        if info["print_status"] not in (0, 1, 2, 3):
            raise LW5Error(f"Printer did not accept job: {info}")
        footer = bytearray()
        if feed_tear:
            footer += bytes([ESC, CMD_FEED_TEAR])
        footer += bytes([ESC, CMD_JOB_END])
        self.write(bytes(footer))

    def _await_status(self, lock: int, attempts: int, delay: float) -> dict:
        last = None
        for _ in range(attempts):
            try:
                info = self.parse_status(self.get_status(lock=lock, timeout=3))
            except LW5Error as e:
                last = e
                time.sleep(delay)
                continue
            if info["print_status"] in (4, 5):  # woke/other host
                last = info
                time.sleep(delay)
                continue
            return info
        if isinstance(last, LW5Error):
            raise last
        raise LW5Error(f"Printer stuck in status {last}")