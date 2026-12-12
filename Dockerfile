FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# Install dependency Python
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Salin source code backend, frontend (termasuk LogoBPBDSolo.png), dan skrip SQL
COPY backend ./backend
COPY frontend ./frontend
COPY db ./db
COPY LogoBPBDSolo.png ./LogoBPBDSolo.png

EXPOSE 8000

CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
