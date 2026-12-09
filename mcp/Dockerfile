# Build context is the repository root:
#   docker build -t digest-law-mcp -f mcp/Dockerfile .
#   docker run -i --rm digest-law-mcp
FROM python:3.13-slim
WORKDIR /srv
COPY mcp/digest_mcp.py mcp/digest_mcp.py
USER nobody
ENTRYPOINT ["python3", "mcp/digest_mcp.py"]
