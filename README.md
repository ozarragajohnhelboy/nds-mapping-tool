# mapping_tool

- **`app/`** — the current tool: React + FastAPI + Docker rebuild (v4.0). See [app/README.md](app/README.md).
  - Run it: `cd app && docker compose up -d --build` → http://localhost:8080
- **`OLD Macro/`** — the original single-file HTML macros (v2.0dev, v3.0) the rebuild was ported from.
- **`Sample v2/`, `Sample v3/`** — sample input KMZ and the expected no-changes output, used by the backend's golden tests.
