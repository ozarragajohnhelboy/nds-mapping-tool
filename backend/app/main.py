from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import APP_VERSION, get_settings
from .database import run_migrations
from .jwt_auth import JwtAuthMiddleware
from .ntlm_sso import NtlmSsoMiddleware
from .proxy_auth import ProxyAuthMiddleware
from .routes import router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    run_migrations()
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    auth_method = (settings.auth_method or "jwt").strip().lower()
    if auth_method not in {"jwt", "ntlm", "proxy"}:
        raise ValueError("AUTH_METHOD must be 'jwt', 'ntlm' or 'proxy'.")
    if auth_method == "jwt" and not (settings.jwt_secret or "").strip():
        raise ValueError("AUTH_METHOD=jwt requires JWT_SECRET (shared with auth-server).")

    app = FastAPI(
        title="NDS Mapping Tool API",
        version=APP_VERSION,
        description=(
            "Backend for the KMZ Mapping Tool — parses KMZ/KML/CSV uploads and "
            "generates Google Earth KMZ files with TMC/ATR/DWY/OTHER pins."
        ),
        lifespan=lifespan,
    )
    # Added before CORS so CORS runs outermost and decorates auth responses.
    if auth_method == "jwt":
        app.add_middleware(JwtAuthMiddleware)
    elif auth_method == "proxy":
        app.add_middleware(ProxyAuthMiddleware)
    else:
        app.add_middleware(NtlmSsoMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID", "X-Created-By"],
    )
    app.include_router(router)
    return app


app = create_app()
