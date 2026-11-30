"""Length-prefixed JSON communication protocol for client-server architecture.

Framing format:
    [4-byte big-endian unsigned integer (payload length)] + [UTF-8 JSON payload]
"""

from __future__ import annotations

import json
import socket
import struct
from typing import Any

HEADER_FORMAT = ">I"
HEADER_SIZE = struct.calcsize(HEADER_FORMAT)  # 4 bytes

__all__ = ["HEADER_FORMAT", "HEADER_SIZE", "send_msg", "recv_msg"]


def _send_all(sock: socket.socket, data: bytes) -> bool:
    """Send all bytes over a socket in a loop handling partial writes.

    Args:
        sock: Connected stream socket.
        data: Raw bytes to send.

    Returns:
        bool: True if all bytes were sent successfully, False if connection failed.
    """
    view = memoryview(data)
    total_bytes = len(data)
    bytes_sent = 0

    while bytes_sent < total_bytes:
        try:
            sent = sock.send(view[bytes_sent:])
            if sent == 0:
                return False
            bytes_sent += sent
        except (ConnectionResetError, BrokenPipeError, TimeoutError, OSError):
            return False

    return True


def send_msg(sock: socket.socket, data_dict: dict[str, Any]) -> bool:
    """Serialize a dictionary to JSON, prepend 4-byte big-endian length, and send all.

    Handles partial writes using a loop and handles socket errors gracefully.

    Args:
        sock: Connected stream socket.
        data_dict: Dictionary payload to serialize and transmit.

    Returns:
        bool: True if transmitted successfully, False if connection error occurred.

    Raises:
        TypeError: If data_dict is not JSON serializable.
    """
    try:
        payload = json.dumps(data_dict).encode("utf-8")
        header = struct.pack(HEADER_FORMAT, len(payload))
        return _send_all(sock, header + payload)
    except (ConnectionResetError, BrokenPipeError, TimeoutError, OSError):
        return False


def _recv_exact(sock: socket.socket, num_bytes: int) -> bytes | None:
    """Read exact number of bytes from socket in a loop handling partial reads.

    Args:
        sock: Connected stream socket.
        num_bytes: Expected number of bytes.

    Returns:
        bytes | None: Exact received bytes, or None on disconnect/socket error.
    """
    buf = bytearray()
    while len(buf) < num_bytes:
        try:
            chunk = sock.recv(num_bytes - len(buf))
        except (ConnectionResetError, BrokenPipeError, TimeoutError, OSError):
            return None

        if not chunk:
            # Socket closed by peer (EOF)
            return None

        buf.extend(chunk)

    return bytes(buf)


def recv_msg(sock: socket.socket) -> dict[str, Any] | None:
    """Read a length-prefixed JSON message from a socket.

    Reads 4-byte big-endian length prefix, then reads exactly that many bytes,
    and deserializes JSON. Handles partial reads with a loop and handles
    connection errors gracefully.

    Args:
        sock: Connected stream socket.

    Returns:
        dict[str, Any] | None: Deserialized dictionary, or None if connection
                               was closed or invalid data received.
    """
    header = _recv_exact(sock, HEADER_SIZE)
    if header is None:
        return None

    (msg_length,) = struct.unpack(HEADER_FORMAT, header)
    if msg_length == 0:
        return {}

    payload = _recv_exact(sock, msg_length)
    if payload is None:
        return None

    try:
        data = json.loads(payload.decode("utf-8"))
        if isinstance(data, dict):
            return data
        return data  # type: ignore[return-value]
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None
