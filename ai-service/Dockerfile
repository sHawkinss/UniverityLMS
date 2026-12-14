FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOME=/home/user \
    HF_HOME=/home/user/.cache/huggingface \
    PATH="/home/user/.local/bin:$PATH"

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1000 user

WORKDIR /app

COPY requirements.txt .

# Install CPU-only PyTorch first to avoid pulling multi-GB CUDA wheels on free CPU Spaces,
# then install the remaining dependencies without overwriting torch.
RUN pip install --no-cache-dir --upgrade pip && \
    (pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.15.0+cpu || \
     pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.15.0 || \
     pip install --no-cache-dir torch==2.15.0) && \
    grep -v '^torch==' requirements.txt > /tmp/requirements-no-torch.txt && \
    pip install --no-cache-dir -r /tmp/requirements-no-torch.txt && \
    rm -f /tmp/requirements-no-torch.txt

COPY --chown=user:user app ./app

RUN mkdir -p /home/user/.cache/huggingface && chown -R user:user /home/user /app

USER user

EXPOSE 7860

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7860"]
