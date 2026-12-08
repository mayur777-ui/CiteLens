"""Domain errors that map cleanly onto HTTP responses."""

from __future__ import annotations


class AppError(Exception):
    """Base class for errors we deliberately surface to the client."""

    status_code = 400
    code = "app_error"

    def __init__(self, message: str, *, code: str | None = None) -> None:
        super().__init__(message)
        self.message = message
        if code:
            self.code = code


class NotFoundError(AppError):
    status_code = 404
    code = "not_found"


class ValidationError(AppError):
    status_code = 422
    code = "validation_error"


class UnsupportedFileError(AppError):
    status_code = 415
    code = "unsupported_file"


class PayloadTooLargeError(AppError):
    status_code = 413
    code = "payload_too_large"


class NoExtractableTextError(AppError):
    """PDF parsed fine but contains no selectable text (likely a scan)."""

    status_code = 422
    code = "no_extractable_text"


class ConfigurationError(AppError):
    status_code = 503
    code = "configuration_error"


class UpstreamError(AppError):
    """The Groq API rejected or failed the request."""

    status_code = 502
    code = "upstream_error"
