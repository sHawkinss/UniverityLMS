import sys
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI

if "pytest" not in sys.modules:
    load_dotenv(
        Path(__file__).resolve().parent.parent / ".env",
        override=False,
    )

from app.api.ingestion import router as ingestion_router
from app.api.rag import router as rag_router
from app.api.quiz import router as quiz_router
app = FastAPI(title="University LMS AI Service")

app.include_router(ingestion_router)
app.include_router(rag_router)
app.include_router(quiz_router)

@app.get("/")
@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "university-lms-ai"
    }