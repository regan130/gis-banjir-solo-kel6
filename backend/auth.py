import base64
import hashlib
import hmac
import json
import os
import time
from typing import Dict

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

BPBD_ADMIN_USER = os.getenv("BPBD_ADMIN_USER", "admin")
BPBD_ADMIN_PASS = os.getenv("BPBD_ADMIN_PASS", "bpbdsolo2026")
BPBD_SECRET_KEY = os.getenv(
    "BPBD_SECRET_KEY", "bpbd-surakarta-command-center-secret-2026"
)
TOKEN_TTL_SECONDS = 60 * 60 * 12  # 12 jam

bearer_scheme = HTTPBearer(auto_error=False)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    padding = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(encoded + padding)


def verify_credentials(username: str, password: str) -> bool:
    return hmac.compare_digest(username.strip(), BPBD_ADMIN_USER) and hmac.compare_digest(
        password, BPBD_ADMIN_PASS
    )


def create_access_token(username: str) -> str:
    payload = {
        "sub": username,
        "role": "BPBD_ADMIN",
        "nama": "Petugas Pusdalops BPBD Kota Surakarta",
        "iat": int(time.time()),
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    payload_bytes = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    payload_b64 = _b64url_encode(payload_bytes)
    sig = hmac.new(
        BPBD_SECRET_KEY.encode("utf-8"),
        payload_b64.encode("ascii"),
        hashlib.sha256,
    ).digest()
    sig_b64 = _b64url_encode(sig)
    return f"{payload_b64}.{sig_b64}"


def decode_access_token(token: str) -> Dict:
    try:
        parts = token.split(".")
        if len(parts) != 2:
            raise ValueError("Format token tidak valid.")
        payload_b64, sig_b64 = parts
        expected_sig = hmac.new(
            BPBD_SECRET_KEY.encode("utf-8"),
            payload_b64.encode("ascii"),
            hashlib.sha256,
        ).digest()
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            raise ValueError("Tanda tangan token tidak valid.")
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            raise ValueError("Sesi login telah berakhir.")
        return payload
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Autentikasi BPBD tidak valid: {exc}",
        ) from exc


def require_bpbd_admin(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
) -> Dict:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Akses terbatas untuk Petugas BPBD Kota Surakarta. Silakan login terlebih dahulu.",
        )
    return decode_access_token(credentials.credentials)
