"""API routes. All endpoints live under /api (nginx proxies that prefix)."""
import base64
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import Response
from sqlalchemy.exc import SQLAlchemyError

from .config import APP_VERSION, get_settings
from .ad_client import lookup_ad_user
from .constants import (
    DEFAULT_EXPORT_FORMAT,
    DEFAULT_FILENAME_TEMPLATE,
    DEFAULT_ICON_COLOR,
    DEFAULT_ICON_SHAPE,
    DEFAULT_OTHER_KEY,
    DEFAULT_REGION,
    EXPORT_MEDIA_TYPES,
    ICON_SHAPES,
    OTHER_PIN_PRESETS,
    REGIONS,
    STUDY_AREA_SIDE_M,
)
from .database import (
    clear_my_places,
    load_my_places,
    record_file_activity,
    save_my_places,
)
from .csv_export import build_csv
from .kml_io import ParseError, parse_location_file, parse_route_file, parse_upload
from .kmz_builder import build_kml, build_kmz
from .naming import export_filename
from .models import (
    GenerateRequest,
    MyPlacesDocument,
    MyPlacesResponse,
    ParseCsvResponse,
    ParseResponse,
    ParseRouteResponse,
    UsageEvent,
)
from .reference_layer import ReferenceLayerError, get_layer

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # generous; typical KMZs are a few KB


@router.get("/health")
def health() -> dict:
    return {"status": "ok", "version": APP_VERSION}


@router.get("/me")
def me(request: Request) -> dict:
    """The signed-in Windows user, resolved through the BT-compatible AD path.

    Default mode: JwtAuthMiddleware has already verified the auth-server's JWT,
    so reaching this line at all means the caller is authenticated. The legacy
    ntlm/proxy modes fill the same request.state fields.
    """
    remote_user = getattr(request.state, "remote_user", None)
    sam = getattr(request.state, "sam_account_name", None)
    created_by = getattr(request.state, "created_by", None)
    ad_info = lookup_ad_user(sam) if sam else None
    return {
        "authenticated": bool(remote_user),
        "displayName": created_by,
        "createdBy": created_by,
        "samAccountName": sam,
        "remoteUser": remote_user,
        "source": getattr(request.state, "identity_source", None),
        "email": (ad_info or {}).get("email", ""),
        "distinguishedName": (ad_info or {}).get("distinguished_name"),
        "memberOf": (ad_info or {}).get("member_of", []),
    }


@router.get("/config")
def config() -> dict:
    """Everything the frontend needs at boot — keys AND domain constants,
    so region/subtype/color lists live in exactly one place (constants.py)."""
    settings = get_settings()
    return {
        "version": APP_VERSION,
        "googleMapsApiKey": settings.google_maps_api_key,
        "defaultRegion": DEFAULT_REGION,
        # One template, served once, for every region — a region has no
        # filename convention of its own to send (DEV-354).
        "defaultFilenameTemplate": DEFAULT_FILENAME_TEMPLATE,
        "defaultOtherKey": DEFAULT_OTHER_KEY,
        "otherPinPresets": OTHER_PIN_PRESETS,
        # How big the study-area square round a TMC or DWY pin is, in metres a
        # side — one size for both.
        # The browser draws the square, so it needs the number, and it takes it
        # from here rather than carrying one of its own: a size that lived in
        # two places would be two sizes the day one of them was edited.
        "studyAreaSideMeters": STUDY_AREA_SIDE_M,
        # What an export may be written as, and which one the picker opens on.
        # Served for the reason the lists above are: the browser offers the
        # choice and the backend acts on it, so a format either side knew about
        # alone would be an option that exports nothing.
        "exportFormats": list(EXPORT_MEDIA_TYPES),
        "defaultExportFormat": DEFAULT_EXPORT_FORMAT,
        # The icon picker's catalogue. Served rather than typed out again in the
        # frontend because both sides need it and they must agree: the browser
        # draws the icon, the export writes the href, and a shape key that meant
        # two different pictures would be a file that opens wrong.
        "iconShapes": ICON_SHAPES,
        "defaultIconShape": DEFAULT_ICON_SHAPE,
        "defaultIconColor": DEFAULT_ICON_COLOR,
        "regions": [{"key": r["key"], "label": r["label"]} for r in REGIONS],
    }


@router.get("/reference-layer")
def reference_layer() -> Response:
    """The national pricing map, as geometry the browser can draw.

    Reference data only: it is never part of the user's map, so nothing here is
    editable and nothing here reaches /api/generate. The response is deliberately
    a plain Response — the payload is a few hundred KB of coordinates and
    round-tripping it through a Pydantic model would cost more than it checks.

    204 when the folder holds no file: the toggle then reports the layer as
    unavailable instead of failing, which is the honest reading of "nobody has
    put a pricing map in yet".
    """
    try:
        payload = get_layer()
    except ReferenceLayerError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if payload is None:
        return Response(status_code=204)
    return Response(
        content=json.dumps(payload, separators=(",", ":")),
        media_type="application/json",
        # The file changes a few times a year, so let the browser keep it for a
        # session and revalidate rather than re-download it on every reload.
        headers={"Cache-Control": "private, max-age=3600"},
    )


async def _read_limited(file: UploadFile) -> bytes:
    data = await file.read()
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File is too large (25 MB max).")
    return data


def _plain_filename(value: str | None, fallback: str) -> str:
    """Keep only the browser-supplied base filename for the audit record."""
    filename = (value or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    return filename or fallback


def _file_type(filename: str, fallback: str = "UNKNOWN") -> str:
    suffix = Path(filename).suffix.lstrip(".").upper()
    return suffix or fallback


def _created_by(request: Request) -> str:
    return (
        getattr(request.state, "created_by", None)
        or getattr(request.state, "sam_account_name", None)
        or getattr(request.state, "remote_user", None)
        or "Anonymous"
    )


def _record_file_activity(
    request: Request, *, filename: str, file_type: str, action: str, content: bytes
) -> None:
    store_content = get_settings().store_file_base64
    try:
        record_file_activity(
            filename=filename,
            file_type=file_type,
            file_base64=(
                base64.b64encode(content).decode("ascii") if store_content else None
            ),
            action=action,
            created_by=_created_by(request),
        )
    except (OSError, SQLAlchemyError, ValueError) as exc:
        logger.exception("Could not record %s activity for %s", action, filename)
        raise HTTPException(
            status_code=503,
            detail="The file was processed but its activity could not be recorded.",
        ) from exc


@router.post("/parse", response_model=ParseResponse)
async def parse(request: Request, file: UploadFile = File(...)) -> ParseResponse:
    """Parse KMZ/KML pins, restoring editor state from app-generated files."""
    data = await _read_limited(file)
    filename = _plain_filename(file.filename, "unnamed-upload")
    try:
        parsed = parse_upload(filename, data)
    except ParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _record_file_activity(
        request,
        filename=filename,
        file_type=_file_type(filename),
        action="upload",
        content=data,
    )
    return ParseResponse(
        pins=parsed.pins,
        polygons=parsed.polygons,
        paths=parsed.paths,
        cameras=parsed.cameras,
        icons=parsed.icons,
        file_name=filename,
        skipped=parsed.skipped,
    )


@router.post("/parse-csv", response_model=ParseCsvResponse)
async def parse_csv(request: Request, file: UploadFile = File(...)) -> ParseCsvResponse:
    """Parse a CSV/XLSX location list into rows to drop pins on.

    A (Street, City, State) row is geocoded in the browser with the Maps JS SDK
    — same API key and quota behavior as the original macro. A prepped
    (Location, Coordinates) row arrives with its lat/lon already on it and skips
    that entirely.

    A file in the standard import template also sends back its header block as
    `metadata`, with the region it names — which the browser turns into the
    Region and output filename in Configure & Export, for the analyst to check.
    """
    data = await _read_limited(file)
    filename = _plain_filename(file.filename, "unnamed.csv")
    try:
        parsed = parse_location_file(filename, data)
        response = ParseCsvResponse(rows=parsed.rows, metadata=parsed.metadata)
    except ParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _record_file_activity(
        request,
        filename=filename,
        file_type=_file_type(filename, "CSV"),
        action="upload",
        content=data,
    )
    return response


@router.post("/parse-route-file", response_model=ParseRouteResponse)
async def parse_route_list(request: Request, file: UploadFile = File(...)) -> ParseRouteResponse:
    """Parse a CSV/XLSX route list into the beginning/ending pairs to drive.

    One row is one route: the road the count runs along, the cross street it
    begins at, the cross street it ends at, and the Custom ID, City and State
    both of those ends share. Each end comes back as an ordinary location row,
    which is what the browser geocodes with the Maps JS SDK before asking the
    routing service to drive between the two.

    A file in the standard import template is read past its header block, which
    comes back as `metadata` exactly as it does from /parse-csv: its rows with
    a Beginning and an End are the routes.
    """
    data = await _read_limited(file)
    filename = _plain_filename(file.filename, "unnamed-route-file")
    try:
        parsed = parse_route_file(filename, data)
        response = ParseRouteResponse(pairs=parsed.pairs, metadata=parsed.metadata)
    except ParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _record_file_activity(
        request,
        filename=filename,
        file_type=_file_type(filename),
        action="upload",
        content=data,
    )
    return response


@router.post("/generate")
def generate(payload: GenerateRequest, request: Request) -> Response:
    """Build the KMZ, KML or CSV and return it as a download."""
    # Pins are the usual content, but a map carrying only cameras, icons, paths
    # or study areas is still a map worth a file — only an empty one has nothing
    # to say.
    if not (
        payload.pins
        or payload.cameras
        or payload.icons
        or payload.polygons
        or payload.paths
    ):
        raise HTTPException(status_code=422, detail="Nothing to export.")
    export_format = payload.export_format
    # A CSV is a row per pin and nothing else, so a map without one would be a
    # file of headings — said here instead of handed over as a download.
    if export_format == "csv" and not payload.pins:
        raise HTTPException(status_code=422, detail="There are no pins to export as CSV.")
    args = (
        payload.pins,
        payload.polygons,
        payload.cameras,
        payload.paths,
        payload.icons,
        payload.nodes,
        payload.study_folders,
    )
    # The same document as a KMZ or a KML — build_kmz is build_kml zipped — so
    # between those two the choice is only how it is packaged. A CSV is the pins
    # of that document as a table, in the order the document lists them.
    if export_format == "kmz":
        content = build_kmz(*args)
    elif export_format == "csv":
        content = build_csv(*args)
    else:
        content = build_kml(*args).encode("utf-8")
    # The name the analyst typed, made safe to save under and given the chosen
    # extension once — see naming.export_filename. The browser names the
    # download by the same rule, so the attachment and the file on their disk
    # are the same name.
    filename = export_filename(payload.file_name, export_format)
    _record_file_activity(
        request,
        filename=filename,
        file_type=export_format.upper(),
        action="download",
        content=content,
    )
    return Response(
        content=content,
        media_type=EXPORT_MEDIA_TYPES[export_format],
        headers={
            # RFC 5987 encoding — filenames contain spaces/brackets/commas
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"
        },
    )


def _places_owner(request: Request) -> str:
    """Whose My Places this request is about.

    The Windows login, never the display name. `created_by` is an AD
    displayName — two people called Alex Morgan share one, and it changes when
    somebody marries — so it labels activity but must never key storage. The
    sAMAccountName is what the JWT carries, what `app_users` is keyed by, and
    what stays put for the life of the account.

    401 rather than a fallback: every other route can degrade to "Anonymous"
    because it is only writing a label, whereas this one would be handing one
    person's map to whoever asked next.
    """
    login = (
        getattr(request.state, "sam_account_name", None)
        or getattr(request.state, "remote_user", None)
        or ""
    ).strip()
    if not login:
        raise HTTPException(status_code=401, detail="Sign in to use My Places.")
    return login


@router.get("/my-places", response_model=MyPlacesResponse)
def get_my_places(request: Request) -> MyPlacesResponse:
    """This person's saved work, restored at sign-in."""
    try:
        document = load_my_places(username=_places_owner(request))
    except (SQLAlchemyError, ValueError) as exc:
        logger.exception("Could not read My Places")
        raise HTTPException(
            status_code=503, detail="Your saved places could not be read."
        ) from exc
    if document is None:
        return MyPlacesResponse(saved=False, document=None)
    # A row written by an older build may not satisfy today's models. Answering
    # "nothing saved" beats a 500 that leaves the app unable to start: the map
    # opens empty and the next save writes a row this build can read.
    try:
        return MyPlacesResponse(saved=True, document=MyPlacesDocument(**document))
    except ValueError:
        logger.warning("Discarding an unreadable My Places row")
        return MyPlacesResponse(saved=False, document=None)


@router.put("/my-places", response_model=MyPlacesResponse)
def put_my_places(document: MyPlacesDocument, request: Request) -> MyPlacesResponse:
    """Replace this person's saved work with what the browser is holding."""
    try:
        save_my_places(
            username=_places_owner(request),
            # by_alias so the stored JSON is the camelCase the browser reads
            # back. The column is the wire format, not a second schema to keep
            # in step with it.
            document=document.model_dump(by_alias=True),
        )
    except (SQLAlchemyError, ValueError) as exc:
        logger.exception("Could not save My Places")
        raise HTTPException(
            status_code=503, detail="Your places could not be saved."
        ) from exc
    return MyPlacesResponse(saved=True, document=document)


@router.delete("/my-places", response_model=MyPlacesResponse)
def delete_my_places(request: Request) -> MyPlacesResponse:
    """Forget this person's saved work entirely."""
    try:
        clear_my_places(username=_places_owner(request))
    except (SQLAlchemyError, ValueError) as exc:
        logger.exception("Could not clear My Places")
        raise HTTPException(
            status_code=503, detail="Your places could not be cleared."
        ) from exc
    return MyPlacesResponse(saved=False, document=None)


@router.post("/usage")
def usage(event: UsageEvent, request: Request) -> dict:
    """Anonymous usage ping (replaces the macro's Firebase logging).

    Appends the legacy first-visit event to JSONL. File activity is stored
    separately in PostgreSQL by the parse and generate endpoints.
    """
    settings = get_settings()
    try:
        path = Path(settings.usage_log_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        record = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "name": (event.name or "Anonymous").strip()[:40] or "Anonymous",
        }
        # When the NTLM/LDAP middleware knows who this is, stamp the record.
        detected = getattr(request.state, "created_by", None) or getattr(
            request.state, "sam_account_name", None
        )
        if detected:
            record["user"] = detected
            # Keep stable Windows keys in the legacy usage diagnostics too.
            sam = getattr(request.state, "sam_account_name", None)
            remote_user = getattr(request.state, "remote_user", None)
            if sam:
                record["samAccountName"] = sam
            if remote_user:
                record["remoteUser"] = remote_user
        with path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(record) + "\n")
        return {"ok": True}
    except OSError:
        return {"ok": False}
