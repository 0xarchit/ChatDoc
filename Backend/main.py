"""Entrypoint shim: ``uvicorn main:app --reload`` continues to work."""
from app.main import app  # noqa: F401
